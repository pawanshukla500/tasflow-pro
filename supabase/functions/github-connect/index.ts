// Connect GitHub API accounts, link repositories to TaskFlow projects, and manually link PRs.
import { corsHeaders, encryptToken, json, requireUser } from "../_shared/google-oauth.ts";
import {
  normalizeGitHubPrState,
  parseGitHubPrUrl,
  parseGitHubRepoInput,
} from "../_shared/github-pr-matcher.ts";
import {
  createGitHubRepoWebhook,
  fetchGitHubPullRequest,
  fetchGitHubRepo,
  fetchGitHubUser,
  listGitHubAccountRepos,
  listGitHubPullRequests,
  loadOrgTasksAndProjectKeys,
  resolveRepoToken,
  syncPullRequestToDb,
} from "../_shared/github-api.ts";

const APP_URL = (Deno.env.get("APP_URL") || "https://task.youthnic.shop").replace(/\/$/, "");
const WEBHOOK_URL = `${APP_URL}/api/github/webhook`;

function randomSecretHex(bytes = 24): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, "0")).join("");
}

const SAFE_REPO_COLUMNS =
  "id, organization_id, project_id, github_account_id, repo_owner, repo_name, repo_full_name, default_branch, webhook_id, sync_enabled, last_synced_at, last_sync_status, last_sync_error, created_by, created_at, updated_at";

function isSameOrg(callerOrgId: string | null, rowOrgId: unknown): boolean {
  const target = typeof rowOrgId === "string" ? rowOrgId : null;
  return callerOrgId ? target === callerOrgId : target === null;
}

async function loadCallerRoles(
  admin: Awaited<ReturnType<typeof requireUser>>["admin"],
  userId: string,
): Promise<{ isAdminOrMd: boolean; isManagerOrAbove: boolean }> {
  const { data: roleRows } = await admin
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  const roles = new Set((roleRows || []).map((r) => String(r.role)));
  const isAdminOrMd = roles.has("system_admin") || roles.has("managing_director");
  const isManagerOrAbove = isAdminOrMd || roles.has("department_manager");
  return { isAdminOrMd, isManagerOrAbove };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const { admin, user } = await requireUser(req);
    const { data: profile } = await admin
      .from("profiles")
      .select("organization_id")
      .eq("id", user.id)
      .maybeSingle();
    const orgId = (profile?.organization_id as string | null) ?? null;
    const { isAdminOrMd, isManagerOrAbove } = await loadCallerRoles(admin, user.id);

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const action = String(body.action || "").trim();

    if (action === "connect_account") {
      if (!isManagerOrAbove) {
        return json({ error: "Manager or Admin role required to connect a GitHub account" }, 403);
      }
      const token = String(body.access_token || "").trim();
      if (!token) return json({ error: "GitHub Personal Access Token is required" }, 400);
      const ghUser = await fetchGitHubUser(token);
      const encrypted = await encryptToken(token);
      if (!encrypted) throw new Error("Could not encrypt GitHub token");

      const { data: account, error } = await admin
        .from("github_account_connections")
        .upsert(
          {
            organization_id: orgId,
            user_id: user.id,
            github_login: ghUser.login.trim().toLowerCase(),
            github_name: ghUser.name,
            avatar_url: ghUser.avatar_url,
            access_token_encrypted: encrypted,
            scopes: ghUser.scopes,
          },
          { onConflict: "organization_id,github_login" },
        )
        .select("id, github_login, github_name, avatar_url, scopes, created_at, updated_at")
        .single();
      if (error) throw new Error(error.message);

      const repos = await listGitHubAccountRepos(token).catch(() => []);
      return json({ ok: true, account, repos });
    }

    if (action === "list_accounts") {
      let q = admin
        .from("github_account_connections")
        .select("id, github_login, github_name, avatar_url, scopes, created_at, updated_at")
        .order("updated_at", { ascending: false });
      if (orgId) q = q.eq("organization_id", orgId);
      else q = q.eq("user_id", user.id);
      const { data, error } = await q;
      if (error) throw new Error(error.message);
      return json({ ok: true, accounts: data || [], webhook_url: WEBHOOK_URL });
    }

    if (action === "disconnect_account") {
      const accountId = String(body.account_id || "").trim();
      if (!accountId) return json({ error: "account_id is required" }, 400);
      const { data: acct } = await admin
        .from("github_account_connections")
        .select("id, organization_id, user_id")
        .eq("id", accountId)
        .maybeSingle();
      if (!acct) return json({ error: "GitHub account not found" }, 404);
      if (!isSameOrg(orgId, acct.organization_id)) {
        return json({ error: "Account is not in your organization" }, 403);
      }
      if (!isAdminOrMd && acct.user_id !== user.id) {
        return json({ error: "Only the account owner or an Admin can disconnect this GitHub account" }, 403);
      }
      const { error } = await admin.from("github_account_connections").delete().eq("id", accountId);
      if (error) throw new Error(error.message);
      return json({ ok: true, disconnected: accountId });
    }

    if (action === "list_remote_repos") {
      const accountId = body.account_id ? String(body.account_id).trim() : null;
      if (accountId) {
        const { data: acct } = await admin
          .from("github_account_connections")
          .select("id, organization_id, user_id")
          .eq("id", accountId)
          .maybeSingle();
        if (!acct) return json({ error: "GitHub account not found" }, 404);
        if (orgId ? acct.organization_id !== orgId : acct.user_id !== user.id) {
          return json({ error: "Account is not accessible in your organization" }, 403);
        }
      }
      const token = await resolveRepoToken(admin, orgId, accountId);
      if (!token) {
        return json({ error: "Connect a GitHub account token first to browse repositories" }, 400);
      }
      const repos = await listGitHubAccountRepos(token);
      return json({ ok: true, repos });
    }

    if (action === "connect_repo") {
      const projectId = String(body.project_id || "").trim();
      const repoInput = String(body.repo || "").trim();
      const accountId = body.github_account_id ? String(body.github_account_id).trim() : null;
      if (!projectId) return json({ error: "project_id is required" }, 400);
      if (!repoInput) return json({ error: "repo (owner/repo or GitHub URL) is required" }, 400);

      // Verify project belongs to caller's organization and caller has permission
      const { data: project, error: projErr } = await admin
        .from("projects")
        .select("id, organization_id, name, created_by")
        .eq("id", projectId)
        .maybeSingle();
      if (projErr || !project) return json({ error: "Project not found" }, 404);
      if (!isSameOrg(orgId, project.organization_id)) {
        return json({ error: "Project is not in your organization" }, 403);
      }
      if (!isManagerOrAbove && project.created_by !== user.id) {
        return json({ error: "Manager, Admin, or project creator role required to connect repositories" }, 403);
      }

      if (accountId) {
        const { data: acct } = await admin
          .from("github_account_connections")
          .select("id, organization_id, user_id")
          .eq("id", accountId)
          .maybeSingle();
        if (!acct) return json({ error: "GitHub account not found" }, 404);
        if (orgId ? acct.organization_id !== orgId : acct.user_id !== user.id) {
          return json({ error: "GitHub account is not in your organization" }, 403);
        }
      }

      const parsed = parseGitHubRepoInput(repoInput);
      const token = await resolveRepoToken(admin, project.organization_id ?? orgId, accountId);
      const ghRepo = await fetchGitHubRepo(parsed.owner, parsed.repo, token);
      const canonicalOwner = ghRepo.owner.trim().toLowerCase();
      const canonicalName = ghRepo.name.trim().toLowerCase();
      const canonicalFullName = `${canonicalOwner}/${canonicalName}`;

      // Preserve existing webhook secret & webhook ID on reconnect so active GitHub hooks never break.
      const { data: existingRepoRow } = await admin
        .from("project_github_repos")
        .select("id, webhook_secret, webhook_id")
        .eq("project_id", projectId)
        .eq("repo_owner", canonicalOwner)
        .eq("repo_name", canonicalName)
        .maybeSingle();

      const webhookSecret =
        existingRepoRow?.webhook_secret
          ? String(existingRepoRow.webhook_secret)
          : randomSecretHex(24);
      let webhookId: number | null =
        typeof existingRepoRow?.webhook_id === "number" ? existingRepoRow.webhook_id : null;

      // Persist row + webhook_secret BEFORE registering the GitHub webhook so immediate `ping`
      // deliveries from GitHub always find the row and pass HMAC-SHA256 verification.
      const { data: savedRepo, error: saveErr } = await admin
        .from("project_github_repos")
        .upsert(
          {
            organization_id: project.organization_id ?? orgId,
            project_id: projectId,
            github_account_id: accountId,
            repo_owner: canonicalOwner,
            repo_name: canonicalName,
            default_branch: ghRepo.default_branch,
            webhook_secret: webhookSecret,
            webhook_id: webhookId,
            sync_enabled: true,
            created_by: user.id,
          },
          { onConflict: "project_id,repo_owner,repo_name" },
        )
        .select(SAFE_REPO_COLUMNS)
        .single();
      if (saveErr) throw new Error(saveErr.message);

      let finalRepo = savedRepo;
      if (token && body.auto_register_webhook !== false && webhookId === null) {
        const createdHookId = await createGitHubRepoWebhook(
          ghRepo.owner,
          ghRepo.name,
          WEBHOOK_URL,
          webhookSecret,
          token,
        );
        if (createdHookId !== null) {
          webhookId = createdHookId;
          const { data: updatedRepo } = await admin
            .from("project_github_repos")
            .update({ webhook_id: webhookId })
            .eq("id", savedRepo.id)
            .select(SAFE_REPO_COLUMNS)
            .maybeSingle();
          if (updatedRepo) finalRepo = updatedRepo;
        }
      }

      // Immediately backfill existing PRs from GitHub and link matching TaskFlow tasks
      let syncedPrs = 0;
      let matchedLinks = 0;
      try {
        const prs = await listGitHubPullRequests(ghRepo.owner, ghRepo.name, token, 2);
        syncedPrs = prs.length;
        const { tasks, projectKeyById } = await loadOrgTasksAndProjectKeys(
          admin,
          project.organization_id ?? orgId,
          projectId,
        );
        for (const pr of prs) {
          const res = await syncPullRequestToDb(admin, {
            organizationId: project.organization_id ?? orgId,
            projectId,
            repoId: finalRepo.id,
            repoFullName: canonicalFullName,
            pr,
            tasks,
            projectKeyById,
          });
          matchedLinks += res.linkedCount;
        }
        await admin
          .from("project_github_repos")
          .update({
            last_synced_at: new Date().toISOString(),
            last_sync_status: "ok",
            last_sync_error: null,
          })
          .eq("id", finalRepo.id);
      } catch (syncErr) {
        await admin
          .from("project_github_repos")
          .update({
            last_synced_at: new Date().toISOString(),
            last_sync_status: "error",
            last_sync_error: syncErr instanceof Error ? syncErr.message : String(syncErr),
          })
          .eq("id", finalRepo.id);
      }

      return json({
        ok: true,
        repo: finalRepo,
        webhook_url: WEBHOOK_URL,
        webhook_secret: webhookSecret,
        webhook_registered: webhookId !== null,
        initial_sync: { scanned_prs: syncedPrs, linked_tasks: matchedLinks },
      });
    }

    if (action === "get_repo_webhook_secret") {
      const repoId = String(body.repo_id || "").trim();
      if (!repoId) return json({ error: "repo_id is required" }, 400);
      const { data: repoRow } = await admin
        .from("project_github_repos")
        .select("id, organization_id, created_by, webhook_secret, repo_full_name")
        .eq("id", repoId)
        .maybeSingle();
      if (!repoRow) return json({ error: "Repository connection not found" }, 404);
      if (!isSameOrg(orgId, repoRow.organization_id)) {
        return json({ error: "Repository connection is not in your organization" }, 403);
      }
      if (!isManagerOrAbove && repoRow.created_by !== user.id) {
        return json({ error: "Manager, Admin, or connector role required to view webhook secret" }, 403);
      }
      return json({
        ok: true,
        webhook_url: WEBHOOK_URL,
        webhook_secret: repoRow.webhook_secret,
        repo_full_name: repoRow.repo_full_name,
      });
    }

    if (action === "disconnect_repo") {
      const repoId = String(body.repo_id || "").trim();
      if (!repoId) return json({ error: "repo_id is required" }, 400);
      const { data: repoRow } = await admin
        .from("project_github_repos")
        .select("id, organization_id, created_by")
        .eq("id", repoId)
        .maybeSingle();
      if (!repoRow) return json({ error: "Repository connection not found" }, 404);
      if (!isSameOrg(orgId, repoRow.organization_id)) {
        return json({ error: "Repository connection is not in your organization" }, 403);
      }
      if (!isManagerOrAbove && repoRow.created_by !== user.id) {
        return json({ error: "Manager, Admin, or connector role required to disconnect repositories" }, 403);
      }
      const { error } = await admin.from("project_github_repos").delete().eq("id", repoId);
      if (error) throw new Error(error.message);
      return json({ ok: true, disconnected: repoId });
    }

    if (action === "link_pr_manual") {
      const taskId = String(body.task_id || "").trim();
      const prUrl = String(body.pr_url || "").trim();
      if (!taskId || !prUrl) return json({ error: "task_id and pr_url are required" }, 400);

      const { data: task, error: taskErr } = await admin
        .from("tasks")
        .select("id, project_id, organization_id, created_by")
        .eq("id", taskId)
        .maybeSingle();
      if (taskErr || !task) return json({ error: "Task not found" }, 404);
      if (orgId ? task.organization_id !== orgId : task.organization_id !== null) {
        return json({ error: "Task is not in your organization" }, 403);
      }
      if (!isManagerOrAbove && task.created_by !== user.id) {
        const { data: assigneeRow } = await admin
          .from("task_assignees")
          .select("task_id")
          .eq("task_id", task.id)
          .eq("user_id", user.id)
          .maybeSingle();
        if (!assigneeRow) {
          return json({ error: "Only a task assignee, creator, Manager, or Admin can link PRs to this task" }, 403);
        }
      }

      const parsed = parseGitHubPrUrl(prUrl);
      const canonicalOwner = parsed.owner.trim().toLowerCase();
      const canonicalRepo = parsed.repo.trim().toLowerCase();
      const canonicalFullName = `${canonicalOwner}/${canonicalRepo}`;
      const targetOrgId = task.organization_id ?? orgId;
      const token = await resolveRepoToken(admin, targetOrgId, null);
      const pr = await fetchGitHubPullRequest(parsed.owner, parsed.repo, parsed.prNumber, token);
      const prState = normalizeGitHubPrState(pr);

      let matchedRepoId: string | null = null;
      if (task.project_id) {
        let matchedRepoQ = admin
          .from("project_github_repos")
          .select("id")
          .eq("project_id", task.project_id)
          .eq("repo_owner", canonicalOwner)
          .eq("repo_name", canonicalRepo);
        if (targetOrgId) matchedRepoQ = matchedRepoQ.eq("organization_id", targetOrgId);
        else matchedRepoQ = matchedRepoQ.is("organization_id", null);
        const { data: matchedRepo } = await matchedRepoQ.maybeSingle();
        matchedRepoId = matchedRepo?.id ? String(matchedRepo.id) : null;
      }

      const { data: link, error: upErr } = await admin
        .from("task_github_prs")
        .upsert(
          {
            organization_id: targetOrgId,
            project_id: task.project_id ?? null,
            task_id: task.id,
            repo_id: matchedRepoId,
            repo_full_name: canonicalFullName,
            pr_number: pr.number,
            pr_title: String(pr.title || `PR #${pr.number}`),
            pr_url: String(pr.html_url || prUrl),
            pr_state: prState,
            head_branch: pr.head?.ref ?? null,
            base_branch: pr.base?.ref ?? null,
            author_login: pr.user?.login ?? null,
            author_avatar_url: pr.user?.avatar_url ?? null,
            matched_by: "manual",
            matched_token: `#${pr.number}`,
            additions: typeof pr.additions === "number" ? pr.additions : null,
            deletions: typeof pr.deletions === "number" ? pr.deletions : null,
            changed_files: typeof pr.changed_files === "number" ? pr.changed_files : null,
            merged_at: pr.merged_at ?? null,
            closed_at: pr.closed_at ?? null,
            github_updated_at: pr.updated_at ?? new Date().toISOString(),
          },
          { onConflict: "task_id,repo_full_name,pr_number" },
        )
        .select("*")
        .single();
      if (upErr) throw new Error(upErr.message);

      return json({ ok: true, link });
    }

    if (action === "unlink_pr") {
      const linkId = String(body.link_id || "").trim();
      if (!linkId) return json({ error: "link_id is required" }, 400);
      const { data: existingLink } = await admin
        .from("task_github_prs")
        .select("id, organization_id, task_id")
        .eq("id", linkId)
        .maybeSingle();
      if (!existingLink) return json({ error: "PR link not found" }, 404);
      if (orgId ? existingLink.organization_id !== orgId : existingLink.organization_id !== null) {
        return json({ error: "PR link is not in your organization" }, 403);
      }
      if (!isManagerOrAbove) {
        const [{ data: taskRow }, { data: assigneeRow }] = await Promise.all([
          admin.from("tasks").select("created_by").eq("id", existingLink.task_id).maybeSingle(),
          admin
            .from("task_assignees")
            .select("task_id")
            .eq("task_id", existingLink.task_id)
            .eq("user_id", user.id)
            .maybeSingle(),
        ]);
        if (taskRow?.created_by !== user.id && !assigneeRow) {
          return json(
            { error: "Only a task assignee, creator, Manager, or Admin can unlink this PR" },
            403,
          );
        }
      }
      const { error } = await admin.from("task_github_prs").delete().eq("id", linkId);
      if (error) throw new Error(error.message);
      return json({ ok: true, unlinked: linkId });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const status = /Not authenticated|Missing auth/i.test(msg) ? 401 : 400;
    return json({ error: msg }, status);
  }
});
