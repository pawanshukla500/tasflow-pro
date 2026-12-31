// Daily digest: consolidated pending / due / overdue tasks (+ workflow stages) per active user.
// Schedule via pg_cron Mon–Sat at 09:30 IST (04:00 UTC). Skips users with nothing pending.
import { createClient } from "npm:@supabase/supabase-js@2";
import { istToday, istAddDays } from "../_shared/ist.ts";
import { dispatchTransactionalEmail } from "../_shared/dispatch-transactional-email.ts";
import { isInternalServiceRequest } from "../_shared/internal-auth.ts";
import {
  buildDigestHighlights,
  buildKapsoDailyDigestPayload,
  loadKapsoConfig,
  sendKapsoTemplate,
  toWhatsAppDigits,
} from "../_shared/kapso.ts";

const corsHeaders = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" };

interface TaskRow {
  id: string;
  title: string;
  due_date: string | null;
  status: string;
  priority?: string;
}

async function deliverKapsoDigest(
  supabase: ReturnType<typeof createClient>,
  kapso: NonNullable<Awaited<ReturnType<typeof loadKapsoConfig>>>,
  opts: {
    userId: string;
    phone: string;
    email: string;
    name: string;
    digestKey: string;
    dateLabel: string;
    overdue: number;
    dueSoon: number;
    pending: number;
    workflows: number;
    highlights: string;
  },
): Promise<string> {
  const waKey = `${opts.digestKey}-wa-${opts.userId}`;
  const { error: claimErr } = await supabase.from("whatsapp_outbound").insert({
    task_id: null,
    user_id: opts.userId,
    phone: opts.phone,
    message_id: null,
    provider: "kapso",
    purpose: "daily_digest",
    idempotency_key: waKey,
  });
  if (claimErr && /duplicate|unique|23505/i.test(claimErr.message)) return "deduped";
  if (claimErr) {
    console.warn("kapso digest claim failed", opts.email, claimErr.message);
    return "log_failed";
  }
  const wa = await sendKapsoTemplate({
    apiKey: kapso.apiKey,
    phoneNumberId: kapso.phoneNumberId,
    payload: buildKapsoDailyDigestPayload({
      to: opts.phone,
      templateName: kapso.templateDailyDigest,
      language: kapso.templateLanguage,
      name: opts.name || "there",
      dateLabel: opts.dateLabel,
      overdue: opts.overdue,
      dueSoon: opts.dueSoon,
      pending: opts.pending,
      workflows: opts.workflows,
      highlights: opts.highlights,
    }),
  });
  if (wa.ok) {
    const { error: updErr } = await supabase
      .from("whatsapp_outbound")
      .update({ message_id: wa.messageId || null })
      .eq("idempotency_key", waKey);
    if (updErr) console.warn("kapso digest outbound update failed", updErr.message);
    return "sent";
  }
  console.warn("kapso daily digest failed", opts.email, wa.error);
  await supabase.from("whatsapp_outbound").delete().eq("idempotency_key", waKey);
  return wa.error || "failed";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  if (!await isInternalServiceRequest(req, serviceRoleKey)) {
    console.warn("send-daily-digest: unauthorized cron/internal request");
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const supabase = createClient(supabaseUrl, serviceRoleKey);
  let smokeAdmins = false;
  try {
    const body = await req.json() as { smoke_admins?: unknown };
    smokeAdmins = body?.smoke_admins === true;
  } catch {
    smokeAdmins = false;
  }
  const appUrl = (Deno.env.get("APP_URL") || "https://task.youthnic.shop").replace(/\/$/, "");
  const today = istToday();
  const dueSoonEnd = istAddDays(today, 3);
  const digestKey = `daily-digest-${today}`;
  const dateLabel = new Date().toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric", month: "short", year: "numeric",
  });

  const kapso = await loadKapsoConfig(supabaseUrl, serviceRoleKey);

  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, name, email, mobile_no, active, organization_id")
    .eq("active", true);

  const orgDigestCache = new Map<string, boolean>();
  const results: { email: string; status: string; whatsapp?: string; reason?: string }[] = [];

  for (const profile of profiles || []) {
    if (!profile.email) continue;

    let orgEmailEnabled = true;
    if (profile.organization_id) {
      let orgEnabled = orgDigestCache.get(profile.organization_id);
      if (orgEnabled === undefined) {
        const { data: org } = await supabase
          .from("organizations")
          .select("settings")
          .eq("id", profile.organization_id)
          .maybeSingle();
        const settings = (org?.settings || {}) as { email?: { daily_digest_enabled?: boolean } };
        orgEnabled = settings.email?.daily_digest_enabled !== false;
        orgDigestCache.set(profile.organization_id, orgEnabled);
      }
      orgEmailEnabled = orgEnabled;
    }

    const { data: prefs } = await supabase
      .from("notification_preferences")
      .select("daily_digest, whatsapp_alerts")
      .eq("user_id", profile.id)
      .maybeSingle();
    const emailWanted = orgEmailEnabled && !(prefs && prefs.daily_digest === false);
    const waWanted = !(prefs && prefs.whatsapp_alerts === false);

    const { data: assigned } = await supabase
      .from("task_assignees")
      .select("task_id")
      .eq("user_id", profile.id);
    const taskIds = (assigned || []).map((a) => a.task_id);

    let assignedTasks: TaskRow[] = [];
    if (taskIds.length) {
      let taskQuery = supabase
        .from("tasks")
        .select("id, title, due_date, status, priority, organization_id")
        .in("id", taskIds)
        .neq("status", "done");
      if (profile.organization_id) {
        taskQuery = taskQuery.or(`organization_id.eq.${profile.organization_id},organization_id.is.null`);
      }
      const { data: tasks } = await taskQuery;
      assignedTasks = tasks || [];
    }

    let createdQuery = supabase
      .from("tasks")
      .select("id, title, due_date, status, priority, organization_id")
      .eq("created_by", profile.id)
      .neq("status", "done");
    if (profile.organization_id) {
      createdQuery = createdQuery.or(`organization_id.eq.${profile.organization_id},organization_id.is.null`);
    }
    const { data: createdTasks } = await createdQuery;

    const merged = new Map<string, TaskRow>();
    for (const t of [...assignedTasks, ...(createdTasks || [])]) merged.set(t.id, t);
    const allTasks = Array.from(merged.values());

    const delayed = allTasks.filter((t) => t.due_date && t.due_date < today);
    const dueSoon = allTasks.filter((t) => t.due_date && t.due_date >= today && t.due_date <= dueSoonEnd);
    const pending = allTasks.filter((t) => !t.due_date || (t.due_date > dueSoonEnd));

    const criticalCount = allTasks.filter((t) => t.priority === "critical").length;
    const highCount = allTasks.filter((t) => t.priority === "high").length;
    const mediumCount = allTasks.filter((t) => t.priority === "medium").length;
    const lowCount = allTasks.filter((t) => t.priority === "low").length;

    const { data: myStages } = await supabase
      .from("workflow_stages")
      .select("id, workflow_id, name, status, started_at, tat_hours")
      .eq("assignee_user_id", profile.id)
      .in("status", ["pending", "in_progress"]);

    const workflowIds = Array.from(new Set((myStages || []).map((s) => s.workflow_id)));
    const { data: myWorkflows } = workflowIds.length
      ? await supabase.from("workflows").select("id, title, tracking_number, priority").in("id", workflowIds)
      : { data: [] as { id: string; title: string; tracking_number: string | null; priority: string }[] };

    const wfMap = new Map((myWorkflows || []).map((w) => [w.id, w]));
    const nowMs = Date.now();

    const workflowItems = (myStages || []).map((s) => {
      const wf = wfMap.get(s.workflow_id);
      const dueMs = s.started_at && s.tat_hours
        ? new Date(s.started_at).getTime() + s.tat_hours * 3600 * 1000
        : null;
      return {
        id: s.workflow_id,
        title: wf?.title || "Workflow",
        trackingNumber: wf?.tracking_number || undefined,
        stageName: s.name,
        status: s.status,
        dueDate: dueMs ? new Date(dueMs).toISOString().slice(0, 16).replace("T", " ") : undefined,
        url: `${appUrl}/workflows?wf=${s.workflow_id}&stage=${s.id}`,
        overdue: dueMs ? nowMs > dueMs : false,
      };
    });

    const overdueWorkflows = workflowItems.filter((w) => w.overdue);
    const activeWorkflows = workflowItems.filter((w) => !w.overdue);

    // No email when the user has nothing due / pending (tasks or workflow stages).
    if (allTasks.length === 0 && workflowItems.length === 0) {
      results.push({ email: profile.email, status: "skipped_empty" });
      continue;
    }

    const fmt = (t: TaskRow) => ({
      id: t.id,
      title: t.title,
      dueDate: t.due_date,
      status: t.status,
      priority: t.priority,
      url: `${appUrl}/my-tasks?task=${t.id}`,
    });

    const next7Days = Array.from({ length: 7 }, (_, idx) => istAddDays(today, idx));
    const dueByDate = next7Days.map((ymd) => ({
      dateLabel: new Date(`${ymd}T12:00:00+05:30`).toLocaleDateString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
      }),
      primary: allTasks.filter((t) => t.due_date === ymd).length,
    }));

    const dispatch = emailWanted
      ? await dispatchTransactionalEmail({
          supabaseUrl,
          serviceRoleKey,
          templateName: "daily-digest",
          recipientEmail: profile.email,
          idempotencyKey: `${digestKey}-${profile.id}`,
          templateData: {
            title: `Your daily summary: ${allTasks.length} task${allTasks.length === 1 ? "" : "s"}, ${workflowItems.length} workflow${workflowItems.length === 1 ? "" : "s"}`,
            recipientName: profile.name,
            dateLabel,
            delayed: delayed.map(fmt),
            dueSoon: dueSoon.map(fmt),
            pending: pending.map(fmt),
            criticalCount,
            highCount,
            mediumCount,
            lowCount,
            dueByDate,
            workflowItems: activeWorkflows.map(({ overdue: _, ...w }) => w),
            overdueWorkflows: overdueWorkflows.map(({ overdue: _, ...w }) => w),
          },
        })
      : { status: orgEmailEnabled ? "skipped_pref" : "skipped_org_disabled", reason: undefined as string | undefined };

    let whatsapp = "skipped";
    const phone = toWhatsAppDigits(profile.mobile_no);
    if (!waWanted) {
      whatsapp = "skipped_pref";
    } else if (!phone) {
      whatsapp = "skipped_no_phone";
    } else if (!kapso) {
      whatsapp = "skipped_no_kapso_key";
    } else {
      whatsapp = await deliverKapsoDigest(supabase, kapso, {
        userId: profile.id,
        phone,
        email: profile.email,
        name: profile.name || "there",
        digestKey,
        dateLabel,
        overdue: delayed.length,
        dueSoon: dueSoon.length,
        pending: pending.length,
        workflows: workflowItems.length,
        highlights: buildDigestHighlights({
          delayed,
          dueSoon,
          pending,
          workflows: workflowItems,
        }),
      });
    }

    results.push({
      email: profile.email,
      status: dispatch.status,
      whatsapp,
      reason: dispatch.reason,
    });
  }

  if (smokeAdmins && kapso) {
    const { data: adminRoles } = await supabase
      .from("user_roles")
      .select("user_id, role")
      .eq("role", "system_admin");
    const adminIds = [...new Set((adminRoles || []).map((r) => r.user_id))];
    const already = new Set(
      results
        .filter((r) => r.whatsapp === "sent" || r.whatsapp === "deduped")
        .map((r) => r.email),
    );
    if (adminIds.length) {
      const { data: adminProfiles } = await supabase
        .from("profiles")
        .select("id, name, email, mobile_no, active")
        .in("id", adminIds)
        .eq("active", true);
      for (const admin of adminProfiles || []) {
        if (!admin.email || already.has(admin.email)) continue;
        const { data: prefs } = await supabase
          .from("notification_preferences")
          .select("whatsapp_alerts")
          .eq("user_id", admin.id)
          .maybeSingle();
        if (prefs && prefs.whatsapp_alerts === false) {
          results.push({ email: admin.email, status: "skipped_empty", whatsapp: "skipped_pref", reason: "admin_smoke" });
          continue;
        }
        const phone = toWhatsAppDigits(admin.mobile_no);
        if (!phone) {
          results.push({ email: admin.email, status: "skipped_empty", whatsapp: "skipped_no_phone", reason: "admin_smoke" });
          continue;
        }
        const whatsapp = await deliverKapsoDigest(supabase, kapso, {
          userId: admin.id,
          phone,
          email: admin.email,
          name: admin.name || "there",
          digestKey,
          dateLabel,
          overdue: 0,
          dueSoon: 0,
          pending: 0,
          workflows: 0,
          highlights: "Post-merge admin WhatsApp digest test.",
        });
        already.add(admin.email);
        results.push({
          email: admin.email,
          status: "skipped_empty",
          whatsapp,
          reason: "admin_smoke",
        });
      }
    }
  }

  // Admin / MD department overlook is Friday-only via send-weekly-pending-report.
  const sent = results.filter((r) => r.status === "sent").length;
  const waSent = results.filter((r) => r.whatsapp === "sent").length;
  const skipped = results.length - sent;
  console.log(
    `send-daily-digest ${today} IST: ${sent} email sent, ${waSent} whatsapp sent, ${skipped} email skipped, ${results.length} users`,
  );
  return new Response(JSON.stringify({ ok: true, date: today, results }), {
    status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
});
