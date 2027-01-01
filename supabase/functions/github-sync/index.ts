// Synchronize existing & updated GitHub Pull Requests into TaskFlow tasks and mirror
// task-to-PR mappings to Firebase Firestore when provisioned.
//
// Accepts:
//  - Authenticated user call: `{ project_id }`, `{ repo_id }`, or `{ task_id }`
//  - Background cron call (`isInternalServiceRequest`): `{ sync_all: true }`

import { adminClient, corsHeaders, json, requireUser } from "../_shared/google-oauth.ts";
import { isInternalServiceRequest } from "../_shared/internal-auth.ts";
import {
  fetchGitHubPullRequest,
  listGitHubPullRequests,
  loadOrgTasksAndProjectKeys,
  resolveRepoToken,
  syncPullRequestToDb,
} from "../_shared/github-api.ts";
import { normalizeGitHubPrState } from "../_shared/github-pr-matcher.ts";
import {
  loadFirebaseAdminContext,
  mirrorCollectionToFirestore,
} from "../_shared/firebase-storage-firestore.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const isInternal = await isInternalServiceRequest(req, serviceRoleKey);

    let admin = adminClient();
    let callerOrgId: string | null = null;
    if (!isInternal) {
      const authed = await requireUser(req);
      admin = authed.admin;
      const { data: profile } = await admin
        .from("profiles")
        .select("organization_id")
        .eq("id", authed.user.id)
        .maybeSingle();
      callerOrgId = (profile?.organization_id as string | null) ?? null;
      // Fail-closed: non-internal callers MUST belong to an organization so cross-tenant sync is impossible.
      if (!callerOrgId) {
        return json({ error: "Organization membership required to synchronize GitHub PRs" }, 403);
      }
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const projectId = body.project_id ? String(body.project_id).trim() : null;
    const repoId = body.repo_id ? String(body.repo_id).trim() : null;
    const taskId = body.task_id ? String(body.task_id).trim() : null;

    // 1. Refresh status of manually / previously linked PRs for a single task when task_id is specified.
    if (taskId) {
      let q = admin.from("task_github_prs").select("*").eq("task_id", taskId);
      if (!isInternal) q = q.eq("organization_id", callerOrgId as string);
      const { data: links, error } = await q;
      if (error) throw new Error(error.message);

      let refreshed = 0;
      for (const link of links || []) {
        const [owner, repo] = String(link.repo_full_name || "").split("/");
        if (!owner || !repo) continue;
        const token = await resolveRepoToken(admin, link.organization_id ?? callerOrgId, null);
        try {
          const pr = await fetchGitHubPullRequest(owner, repo, link.pr_number, token);
          await admin
            .from("task_github_prs")
            .update({
              pr_title: String(pr.title || link.pr_title),
              pr_state: normalizeGitHubPrState(pr),
              head_branch: pr.head?.ref ?? link.head_branch,
              base_branch: pr.base?.ref ?? link.base_branch,
              merged_at: pr.merged_at ?? null,
              closed_at: pr.closed_at ?? null,
              github_updated_at: pr.updated_at ?? new Date().toISOString(),
            })
            .eq("id", link.id);
          refreshed += 1;
        } catch {
          // Continue refreshing remaining links
        }
      }
      return json({ ok: true, task_id: taskId, refreshed_links: refreshed });
    }

    // 2. Sync connected project repositories.
    let repoQuery = admin
      .from("project_github_repos")
      .select("*")
      .eq("sync_enabled", true);
    if (repoId) repoQuery = repoQuery.eq("id", repoId);
    if (projectId) repoQuery = repoQuery.eq("project_id", projectId);
    if (!isInternal) repoQuery = repoQuery.eq("organization_id", callerOrgId as string);

    const { data: repos, error: repoErr } = await repoQuery;
    if (repoErr) throw new Error(repoErr.message);

    const results: Array<{
      repo: string;
      scanned_prs: number;
      linked_tasks: number;
      updated_existing: number;
      error?: string;
    }> = [];

    // Cache tasks & project keys per organization during batch sync
    const orgCache = new Map<
      string,
      Awaited<ReturnType<typeof loadOrgTasksAndProjectKeys>>
    >();

    for (const r of repos || []) {
      const orgKey = `${r.organization_id || "none"}:${r.project_id || "none"}`;
      try {
        const token = await resolveRepoToken(admin, r.organization_id, r.github_account_id);
        const prs = await listGitHubPullRequests(r.repo_owner, r.repo_name, token, 3);

        let orgData = orgCache.get(orgKey);
        if (!orgData) {
          orgData = await loadOrgTasksAndProjectKeys(admin, r.organization_id, r.project_id);
          orgCache.set(orgKey, orgData);
        }

        let linkedTasks = 0;
        let updatedExisting = 0;
        for (const pr of prs) {
          const res = await syncPullRequestToDb(admin, {
            organizationId: r.organization_id,
            projectId: r.project_id,
            repoId: r.id,
            repoFullName: r.repo_full_name,
            pr,
            tasks: orgData.tasks,
            projectKeyById: orgData.projectKeyById,
          });
          linkedTasks += res.linkedCount;
          updatedExisting += res.updatedExistingCount;
        }

        await admin
          .from("project_github_repos")
          .update({
            last_synced_at: new Date().toISOString(),
            last_sync_status: "ok",
            last_sync_error: null,
          })
          .eq("id", r.id);

        results.push({
          repo: r.repo_full_name,
          scanned_prs: prs.length,
          linked_tasks: linkedTasks,
          updated_existing: updatedExisting,
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        await admin
          .from("project_github_repos")
          .update({
            last_synced_at: new Date().toISOString(),
            last_sync_status: "error",
            last_sync_error: errMsg.slice(0, 500),
          })
          .eq("id", r.id);
        results.push({
          repo: r.repo_full_name,
          scanned_prs: 0,
          linked_tasks: 0,
          updated_existing: 0,
          error: errMsg,
        });
      }
    }

    // Best-effort mirror of updated task_github_prs mappings into Firebase Firestore
    let firestoreMirrorStatus = "skipped";
    if ((repos || []).length > 0) {
      try {
        const fb = await loadFirebaseAdminContext();
        let prQ = admin.from("task_github_prs").select("*").order("updated_at", { ascending: false }).limit(500);
        if (projectId) prQ = prQ.eq("project_id", projectId);
        if (!isInternal) prQ = prQ.eq("organization_id", callerOrgId as string);
        const { data: prRows } = await prQ;
        const mirrorRes = await mirrorCollectionToFirestore(
          fb.accessToken,
          fb.projectId,
          "task_github_prs",
          ((prRows || []) as Array<Record<string, unknown> & { id: string }>),
        );
        firestoreMirrorStatus = mirrorRes.status;
      } catch {
        firestoreMirrorStatus = "skipped";
      }
    }

    return json({
      ok: true,
      synced_repos: results.length,
      firestore_mirror_status: firestoreMirrorStatus,
      results,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = /Not authenticated|Missing auth/i.test(msg) ? 401 : 500;
    return json({ error: msg }, status);
  }
});
