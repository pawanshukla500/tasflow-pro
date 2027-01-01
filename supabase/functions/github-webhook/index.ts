// Real-time GitHub Webhook Receiver (`pull_request` events).
// Proxied at `https://task.youthnic.shop/api/github/webhook` (and direct Supabase function URL).
// Verifies HMAC-SHA256 `X-Hub-Signature-256` against each connected repo's `webhook_secret`.

import { adminClient, corsHeaders, json } from "../_shared/google-oauth.ts";
import {
  verifyGitHubWebhookSignature,
  type GitHubPrPayload,
} from "../_shared/github-pr-matcher.ts";
import {
  loadOrgTasksAndProjectKeys,
  syncPullRequestToDb,
} from "../_shared/github-api.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const event = (req.headers.get("x-github-event") || "").toLowerCase();
  const signature = req.headers.get("x-hub-signature-256");
  const rawBytes = new Uint8Array(await req.arrayBuffer());

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(new TextDecoder().decode(rawBytes)) as Record<string, unknown>;
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }

  const repoObj = (payload.repository || {}) as Record<string, unknown>;
  const ownerObj = (repoObj.owner || {}) as Record<string, unknown>;
  const repoOwner = String(ownerObj.login || "").trim();
  const repoName = String(repoObj.name || "").trim();
  const repoFullName = String(repoObj.full_name || (repoOwner && repoName ? `${repoOwner}/${repoName}` : "")).trim();

  if (!repoOwner || !repoName) {
    return json({ error: "Missing repository metadata in webhook payload" }, 400);
  }

  const admin = adminClient();
  const { data: connectedRepos, error: repoErr } = await admin
    .from("project_github_repos")
    .select("*")
    .ilike("repo_owner", repoOwner)
    .ilike("repo_name", repoName)
    .eq("sync_enabled", true);

  if (repoErr) return json({ error: repoErr.message }, 500);
  if (!connectedRepos || connectedRepos.length === 0) {
    return json({ error: "Repository is not connected to TaskFlow" }, 404);
  }

  // Verify HMAC-SHA256 signature against every connected repo record; only process repos whose secret matches.
  const verifiedRepos = [];
  for (const r of connectedRepos) {
    if (await verifyGitHubWebhookSignature(String(r.webhook_secret || ""), rawBytes, signature)) {
      verifiedRepos.push(r);
    }
  }
  if (verifiedRepos.length === 0) {
    return json({ error: "Invalid webhook signature" }, 401);
  }

  if (event === "ping") {
    return json({ ok: true, event: "ping", repo: repoFullName });
  }

  if (event !== "pull_request") {
    return json({ ok: true, ignored: true, event });
  }

  const pr = payload.pull_request as GitHubPrPayload | undefined;
  if (!pr || typeof pr.number !== "number") {
    return json({ error: "Missing pull_request payload" }, 400);
  }

  let totalLinked = 0;
  let totalUpdated = 0;

  for (const r of verifiedRepos) {
    const { tasks, projectKeyById } = await loadOrgTasksAndProjectKeys(
      admin,
      r.organization_id,
      r.project_id,
    );
    const res = await syncPullRequestToDb(admin, {
      organizationId: r.organization_id,
      projectId: r.project_id,
      repoId: r.id,
      repoFullName: r.repo_full_name || repoFullName,
      pr,
      tasks,
      projectKeyById,
    });
    totalLinked += res.linkedCount;
    totalUpdated += res.updatedExistingCount;

    await admin
      .from("project_github_repos")
      .update({
        last_synced_at: new Date().toISOString(),
        last_sync_status: "ok",
        last_sync_error: null,
      })
      .eq("id", r.id);
  }

  return json({
    ok: true,
    event: "pull_request",
    repo: repoFullName,
    pr_number: pr.number,
    linked_tasks: totalLinked,
    updated_existing_links: totalUpdated,
  });
});
