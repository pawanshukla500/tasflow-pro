import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { decryptToken } from "./google-oauth.ts";
import {
  deriveProjectKey,
  matchPrToTasks,
  normalizeGitHubPrState,
  type GitHubPrPayload,
  type TaskMatchCandidate,
} from "./github-pr-matcher.ts";

const GITHUB_API = "https://api.github.com";

export function githubHeaders(token?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "TaskFlow-Pro/1.0",
  };
  const resolved = token?.trim() || Deno.env.get("GITHUB_TOKEN")?.trim() || "";
  if (resolved) {
    headers.Authorization = `Bearer ${resolved}`;
  }
  return headers;
}

export async function fetchGitHubUser(token: string): Promise<{
  login: string;
  name: string | null;
  avatar_url: string | null;
  scopes: string;
}> {
  const res = await fetch(`${GITHUB_API}/user`, { headers: githubHeaders(token) });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GitHub authentication failed (${res.status}): ${body.slice(0, 180)}`);
  }
  const data = await res.json();
  return {
    login: String(data.login),
    name: data.name ? String(data.name) : null,
    avatar_url: data.avatar_url ? String(data.avatar_url) : null,
    scopes: res.headers.get("x-oauth-scopes") || "",
  };
}

export async function listGitHubAccountRepos(token: string): Promise<
  Array<{
    id: number;
    full_name: string;
    owner: string;
    name: string;
    private: boolean;
    default_branch: string;
    html_url: string;
    updated_at: string;
  }>
> {
  const res = await fetch(
    `${GITHUB_API}/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member`,
    { headers: githubHeaders(token) },
  );
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Could not list GitHub repositories (${res.status}): ${body.slice(0, 180)}`);
  }
  const rows = (await res.json()) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const ownerObj = (r.owner || {}) as Record<string, unknown>;
    return {
      id: Number(r.id),
      full_name: String(r.full_name),
      owner: String(ownerObj.login || ""),
      name: String(r.name || ""),
      private: Boolean(r.private),
      default_branch: String(r.default_branch || "main"),
      html_url: String(r.html_url || ""),
      updated_at: String(r.updated_at || ""),
    };
  });
}

export async function fetchGitHubRepo(
  owner: string,
  repo: string,
  token?: string | null,
): Promise<{
  owner: string;
  name: string;
  full_name: string;
  default_branch: string;
  private: boolean;
  html_url: string;
}> {
  const res = await fetch(
    `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { headers: githubHeaders(token) },
  );
  if (res.status === 404) {
    throw new Error(
      `GitHub repository "${owner}/${repo}" not found. If it is private, connect a GitHub account token first.`,
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GitHub repo lookup failed (${res.status}): ${body.slice(0, 180)}`);
  }
  const data = await res.json();
  return {
    owner: String(data.owner?.login || owner),
    name: String(data.name || repo),
    full_name: String(data.full_name || `${owner}/${repo}`),
    default_branch: String(data.default_branch || "main"),
    private: Boolean(data.private),
    html_url: String(data.html_url || `https://github.com/${owner}/${repo}`),
  };
}

export async function fetchGitHubPullRequest(
  owner: string,
  repo: string,
  prNumber: number,
  token?: string | null,
): Promise<GitHubPrPayload> {
  const res = await fetch(
    `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${prNumber}`,
    { headers: githubHeaders(token) },
  );
  if (res.status === 404) {
    throw new Error(
      `Pull request #${prNumber} not found in ${owner}/${repo}. If the repo is private, connect a GitHub account token first.`,
    );
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GitHub PR lookup failed (${res.status}): ${body.slice(0, 180)}`);
  }
  return (await res.json()) as GitHubPrPayload;
}

export async function listGitHubPullRequests(
  owner: string,
  repo: string,
  token?: string | null,
  maxPages = 3,
): Promise<GitHubPrPayload[]> {
  const out: GitHubPrPayload[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const url = `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?state=all&sort=updated&direction=desc&per_page=100&page=${page}`;
    const res = await fetch(url, { headers: githubHeaders(token) });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`GitHub PR list failed (${res.status}): ${body.slice(0, 180)}`);
    }
    const batch = (await res.json()) as GitHubPrPayload[];
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

export async function createGitHubRepoWebhook(
  owner: string,
  repo: string,
  webhookUrl: string,
  webhookSecret: string,
  token: string,
): Promise<number | null> {
  try {
    const res = await fetch(
      `${GITHUB_API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/hooks`,
      {
        method: "POST",
        headers: { ...githubHeaders(token), "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "web",
          active: true,
          events: ["pull_request"],
          config: {
            url: webhookUrl,
            content_type: "json",
            secret: webhookSecret,
            insecure_ssl: "0",
          },
        }),
      },
    );
    if (!res.ok) return null;
    const data = await res.json();
    return typeof data?.id === "number" ? data.id : null;
  } catch {
    return null;
  }
}

export async function resolveRepoToken(
  admin: SupabaseClient,
  organizationId: string | null,
  githubAccountId?: string | null,
): Promise<string | null> {
  if (githubAccountId) {
    const { data } = await admin
      .from("github_account_connections")
      .select("access_token_encrypted")
      .eq("id", githubAccountId)
      .maybeSingle();
    if (data?.access_token_encrypted) {
      return await decryptToken(data.access_token_encrypted);
    }
  }
  if (organizationId) {
    const { data } = await admin
      .from("github_account_connections")
      .select("access_token_encrypted")
      .eq("organization_id", organizationId)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data?.access_token_encrypted) {
      return await decryptToken(data.access_token_encrypted);
    }
  }
  return Deno.env.get("GITHUB_TOKEN")?.trim() || null;
}

export async function loadOrgTasksAndProjectKeys(
  admin: SupabaseClient,
  organizationId: string | null,
  preferredProjectId?: string | null,
): Promise<{ tasks: TaskMatchCandidate[]; projectKeyById: Map<string, string> }> {
  let projQ = admin.from("projects").select("id, name, identifier");
  if (organizationId) projQ = projQ.eq("organization_id", organizationId);
  else projQ = projQ.is("organization_id", null);
  const { data: projects, error: projErr } = await projQ;
  if (projErr) throw new Error(projErr.message);

  const projectKeyById = new Map<string, string>();
  for (const p of projects || []) {
    projectKeyById.set(p.id, deriveProjectKey(p.name, p.identifier));
  }

  const tasks: TaskMatchCandidate[] = [];
  const PAGE = 1000;
  for (let offset = 0; ; offset += PAGE) {
    let q = admin
      .from("tasks")
      .select("id, project_id, issue_number")
      .order("id", { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (organizationId) q = q.eq("organization_id", organizationId);
    else q = q.is("organization_id", null);
    const { data, error } = await q;
    if (error && /issue_number|42703/i.test(error.message)) {
      let fb = admin
        .from("tasks")
        .select("id, project_id")
        .order("id", { ascending: true })
        .range(offset, offset + PAGE - 1);
      if (organizationId) fb = fb.eq("organization_id", organizationId);
      else fb = fb.is("organization_id", null);
      const fbRes = await fb;
      if (fbRes.error) throw new Error(fbRes.error.message);
      const batch = (fbRes.data || []) as TaskMatchCandidate[];
      tasks.push(...batch);
      if (batch.length < PAGE) break;
      continue;
    }
    if (error) throw new Error(error.message);
    const batch = (data || []) as TaskMatchCandidate[];
    tasks.push(...batch);
    if (batch.length < PAGE) break;
  }

  // Sort preferred project tasks first so project-local keys always win on any tie.
  if (preferredProjectId) {
    tasks.sort((a, b) => {
      const aMatch = a.project_id === preferredProjectId ? 0 : 1;
      const bMatch = b.project_id === preferredProjectId ? 0 : 1;
      return aMatch - bMatch;
    });
  }

  return { tasks, projectKeyById };
}

export async function syncPullRequestToDb(
  admin: SupabaseClient,
  opts: {
    organizationId: string | null;
    projectId: string | null;
    repoId: string | null;
    repoFullName: string;
    pr: GitHubPrPayload;
    tasks: TaskMatchCandidate[];
    projectKeyById: Map<string, string>;
  },
): Promise<{ linkedCount: number; updatedExistingCount: number }> {
  const canonicalRepoFullName = opts.repoFullName.trim().toLowerCase();
  const state = normalizeGitHubPrState(opts.pr);
  const headBranch = opts.pr.head?.ref ?? null;
  const baseBranch = opts.pr.base?.ref ?? null;
  const authorLogin = opts.pr.user?.login ?? null;
  const authorAvatar = opts.pr.user?.avatar_url ?? null;

  const baseFields: Record<string, unknown> = {
    pr_title: String(opts.pr.title || `PR #${opts.pr.number}`),
    pr_url: String(opts.pr.html_url || `https://github.com/${canonicalRepoFullName}/pull/${opts.pr.number}`),
    pr_state: state,
    head_branch: headBranch,
    base_branch: baseBranch,
    author_login: authorLogin,
    author_avatar_url: authorAvatar,
    merged_at: opts.pr.merged_at ?? null,
    closed_at: opts.pr.closed_at ?? null,
    github_updated_at: opts.pr.updated_at ?? new Date().toISOString(),
  };
  // Preserve previously stored single-PR diff statistics when GitHub's list endpoint omits them.
  if (typeof opts.pr.additions === "number") baseFields.additions = opts.pr.additions;
  if (typeof opts.pr.deletions === "number") baseFields.deletions = opts.pr.deletions;
  if (typeof opts.pr.changed_files === "number") baseFields.changed_files = opts.pr.changed_files;

  // 1. Keep any existing links for this (organization, canonical repo_full_name, pr_number) in sync.
  // Exact `.eq` on canonical lowercase avoids SQL LIKE wildcard (`_` / `%`) overmatching.
  let existingQ = admin
    .from("task_github_prs")
    .update(baseFields)
    .eq("repo_full_name", canonicalRepoFullName)
    .eq("pr_number", opts.pr.number);
  if (opts.organizationId) {
    existingQ = existingQ.eq("organization_id", opts.organizationId);
  } else {
    existingQ = existingQ.is("organization_id", null);
  }
  const { data: existingUpdated, error: existingErr } = await existingQ.select("id, task_id, matched_by");
  if (existingErr) {
    throw new Error(`Failed to update existing PR link (${canonicalRepoFullName}#${opts.pr.number}): ${existingErr.message}`);
  }

  // 2. Match TaskFlow IDs in title, branch name, and description.
  const matches = matchPrToTasks(
    {
      title: opts.pr.title,
      headBranch,
      body: opts.pr.body,
    },
    opts.tasks,
    opts.projectKeyById,
  );
  const matchedTaskIds = new Set(matches.map((m) => m.taskId));

  // 3. Remove obsolete auto-matched links if a PR edit removed a previously referenced TaskFlow ID
  //    (never touch explicit manual links).
  const staleAutoLinkIds = (existingUpdated || [])
    .filter((row) => row.matched_by !== "manual" && !matchedTaskIds.has(String(row.task_id)))
    .map((row) => String(row.id));
  if (staleAutoLinkIds.length > 0) {
    const { error: staleDelErr } = await admin
      .from("task_github_prs")
      .delete()
      .in("id", staleAutoLinkIds);
    if (staleDelErr) {
      throw new Error(`Failed to prune stale auto-matched PR links: ${staleDelErr.message}`);
    }
  }

  let linkedCount = 0;
  for (const m of matches) {
    const row = {
      organization_id: opts.organizationId,
      project_id: m.projectId ?? opts.projectId,
      task_id: m.taskId,
      repo_id: opts.repoId,
      repo_full_name: canonicalRepoFullName,
      pr_number: opts.pr.number,
      matched_by: m.matchedBy,
      matched_token: m.matchedToken,
      ...baseFields,
    };

    const { error: upsertErr } = await admin
      .from("task_github_prs")
      .upsert(row, { onConflict: "task_id,repo_full_name,pr_number" });
    if (upsertErr) {
      throw new Error(`Failed to link PR ${canonicalRepoFullName}#${opts.pr.number} to task ${m.taskId}: ${upsertErr.message}`);
    }
    linkedCount += 1;
  }

  return {
    linkedCount,
    updatedExistingCount: (existingUpdated || []).length,
  };
}
