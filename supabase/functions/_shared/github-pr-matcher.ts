// Pure GitHub Pull Request <-> TaskFlow Task matching & parsing engine.
// Shared between Edge Functions (`github-sync`, `github-webhook`, `github-connect`)
// and Vitest unit tests (zero Deno-only runtime APIs at module scope).

export type GitHubPrState = "open" | "draft" | "merged" | "closed";
export type PrMatchSource = "title" | "branch" | "description" | "manual";

export interface GitHubPrPayload {
  number: number;
  title: string;
  body?: string | null;
  html_url: string;
  state: string;
  draft?: boolean;
  merged?: boolean;
  merged_at?: string | null;
  closed_at?: string | null;
  updated_at?: string | null;
  head?: { ref?: string | null } | null;
  base?: { ref?: string | null } | null;
  user?: { login?: string | null; avatar_url?: string | null } | null;
  additions?: number | null;
  deletions?: number | null;
  changed_files?: number | null;
}

export interface TaskMatchCandidate {
  id: string;
  project_id?: string | null;
  issue_number?: number | null;
}

export interface ExtractedReference {
  token: string;
  normalized: string;
  kind: "uuid" | "issue_key";
  source: Exclude<PrMatchSource, "manual">;
}

export interface MatchedTaskLink {
  taskId: string;
  projectId: string | null;
  matchedBy: Exclude<PrMatchSource, "manual">;
  matchedToken: string;
}

/** Exact same derivation as `src/lib/hulyTracker.ts` `deriveProjectIdentifier`. */
export function deriveProjectKey(name: string, explicit?: string | null): string {
  const cleanedExplicit = String(explicit || "")
    .replace(/[^A-Za-z0-9]/g, "")
    .toUpperCase()
    .slice(0, 5);
  if (cleanedExplicit.length >= 2) return cleanedExplicit;

  const words = String(name || "")
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "TFP";
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  const initials = words.map((w) => w[0]).join("").toUpperCase();
  if (initials.length >= 3) return initials.slice(0, 4);
  return (words[0].slice(0, 2) + words[1].slice(0, 1)).toUpperCase();
}

/** Exact same FNV-1a 32-bit fallback as `src/lib/hulyTracker.ts` `stableIssueNumber`. */
export function stableIssueNumber(taskId: string, explicitNumber?: number | null): number {
  if (typeof explicitNumber === "number" && Number.isFinite(explicitNumber) && explicitNumber > 0) {
    return Math.floor(explicitNumber);
  }
  let hash = 0x811c9dc5;
  for (let i = 0; i < taskId.length; i++) {
    hash ^= taskId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return (hash % 900_000) + 100_000;
}

export function formatTaskIssueKey(
  projectKey: string | null | undefined,
  taskId: string,
  issueNumber?: number | null,
): string {
  const prefix =
    String(projectKey || "TSK")
      .replace(/[^A-Za-z0-9]/g, "")
      .toUpperCase()
      .slice(0, 5) || "TSK";
  return `${prefix}-${stableIssueNumber(taskId, issueNumber)}`;
}

export function normalizeGitHubPrState(pr: Pick<GitHubPrPayload, "state" | "draft" | "merged" | "merged_at">): GitHubPrState {
  if (pr.merged === true || Boolean(pr.merged_at)) return "merged";
  if (String(pr.state || "").toLowerCase() === "closed") return "closed";
  if (pr.draft === true) return "draft";
  return "open";
}

const UUID_RE = /\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b/gi;
// Matches Huly/TaskFlow issue keys like TFP-613871, OPS-14, COP-683250, TSK-337007
// in titles, descriptions, or branch names (separated by non-alphanumeric boundaries).
const ISSUE_KEY_RE = /(?:^|[^A-Za-z0-9])([A-Za-z][A-Za-z0-9]{1,4}-\d{1,7})(?=$|[^A-Za-z0-9])/g;

function extractFromText(
  text: string | null | undefined,
  source: Exclude<PrMatchSource, "manual">,
  out: ExtractedReference[],
): void {
  if (!text) return;

  let m: RegExpExecArray | null;
  UUID_RE.lastIndex = 0;
  while ((m = UUID_RE.exec(text))) {
    const raw = m[1];
    out.push({ token: raw, normalized: raw.toLowerCase(), kind: "uuid", source });
  }

  ISSUE_KEY_RE.lastIndex = 0;
  while ((m = ISSUE_KEY_RE.exec(text))) {
    const raw = m[1];
    out.push({ token: raw.toUpperCase(), normalized: raw.toUpperCase(), kind: "issue_key", source });
  }
}

/**
 * Extract all TaskFlow ID candidates from PR title, head branch name, and PR description,
 * preserving highest-priority match source (`title` > `branch` > `description`).
 */
export function extractTaskFlowReferences(pr: {
  title?: string | null;
  headBranch?: string | null;
  body?: string | null;
}): ExtractedReference[] {
  const all: ExtractedReference[] = [];
  extractFromText(pr.title, "title", all);
  extractFromText(pr.headBranch, "branch", all);
  extractFromText(pr.body, "description", all);

  const seen = new Set<string>();
  const deduped: ExtractedReference[] = [];
  for (const ref of all) {
    const key = `${ref.kind}:${ref.normalized}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(ref);
  }
  return deduped;
}

/**
 * Match a PR's extracted TaskFlow IDs against candidate tasks.
 * Supports:
 *  - Full task UUID (`task.id`)
 *  - Project key + stable/explicit issue number (`OPS-640566`, `OPS-14`)
 *  - Default workspace `TSK-<stableIssueNumber>` fallback
 * Returns one deduplicated link per matched task.
 */
export function matchPrToTasks(
  pr: { title?: string | null; headBranch?: string | null; body?: string | null },
  tasks: TaskMatchCandidate[],
  projectKeyById: Map<string, string>,
): MatchedTaskLink[] {
  const refs = extractTaskFlowReferences(pr);
  if (refs.length === 0 || tasks.length === 0) return [];

  const byUuid = new Map<string, TaskMatchCandidate>();
  const byIssueKey = new Map<string, TaskMatchCandidate>();

  for (const task of tasks) {
    byUuid.set(task.id.toLowerCase(), task);

    const projKey = task.project_id ? projectKeyById.get(task.project_id) : null;
    if (projKey) {
      // Index both hash-derived key and explicit issue_number key without overwriting earlier preferred-project tasks.
      const derivedKey = formatTaskIssueKey(projKey, task.id, null);
      if (!byIssueKey.has(derivedKey)) {
        byIssueKey.set(derivedKey, task);
      }
      if (typeof task.issue_number === "number" && task.issue_number > 0) {
        const explicitKey = formatTaskIssueKey(projKey, task.id, task.issue_number);
        if (!byIssueKey.has(explicitKey)) {
          byIssueKey.set(explicitKey, task);
        }
      }
    }
    // Always index workspace default TSK-<hash> fallback; only index explicit TSK-<issue_number> for project-less tasks.
    const tskKey = formatTaskIssueKey("TSK", task.id, null);
    if (!byIssueKey.has(tskKey)) {
      byIssueKey.set(tskKey, task);
    }
    if (!projKey && typeof task.issue_number === "number" && task.issue_number > 0) {
      const explicitTskKey = formatTaskIssueKey("TSK", task.id, task.issue_number);
      if (!byIssueKey.has(explicitTskKey)) {
        byIssueKey.set(explicitTskKey, task);
      }
    }
  }

  const matchedTaskIds = new Set<string>();
  const links: MatchedTaskLink[] = [];

  for (const ref of refs) {
    const task =
      ref.kind === "uuid" ? byUuid.get(ref.normalized) : byIssueKey.get(ref.normalized);
    if (!task || matchedTaskIds.has(task.id)) continue;
    matchedTaskIds.add(task.id);
    links.push({
      taskId: task.id,
      projectId: task.project_id ?? null,
      matchedBy: ref.source,
      matchedToken: ref.token,
    });
  }

  return links;
}

/** Parse `owner/repo` or `https://github.com/owner/repo(.git)` safely. */
export function parseGitHubRepoInput(raw: string): { owner: string; repo: string; fullName: string } {
  const trimmed = String(raw || "").trim().replace(/\.git$/i, "").replace(/\/+$/, "");
  let pathPart = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error("Invalid GitHub repository URL");
    }
    if (parsed.hostname.toLowerCase() !== "github.com") {
      throw new Error("Repository URL must be on github.com");
    }
    pathPart = parsed.pathname.replace(/^\/+|\/+$/g, "");
  }

  const segments = pathPart.split("/").filter(Boolean);
  if (segments.length < 2) {
    throw new Error("Provide repository as owner/repo or https://github.com/owner/repo");
  }
  const [owner, repo] = segments;
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)) {
    throw new Error("Invalid GitHub owner or repository name");
  }
  return { owner, repo, fullName: `${owner}/${repo}` };
}

/** Parse `https://github.com/owner/repo/pull/128` safely. */
export function parseGitHubPrUrl(raw: string): { owner: string; repo: string; fullName: string; prNumber: number } {
  let parsed: URL;
  try {
    parsed = new URL(String(raw || "").trim());
  } catch {
    throw new Error("Provide a valid GitHub Pull Request URL (e.g. https://github.com/owner/repo/pull/123)");
  }
  if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== "github.com") {
    throw new Error("Pull request URL must be an https://github.com URL");
  }
  const match = parsed.pathname.match(/^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/);
  if (!match) {
    throw new Error("URL must point to a GitHub pull request (/owner/repo/pull/123)");
  }
  const prNumber = Number(match[3]);
  if (!Number.isInteger(prNumber) || prNumber <= 0) {
    throw new Error("Invalid pull request number");
  }
  return {
    owner: match[1],
    repo: match[2],
    fullName: `${match[1]}/${match[2]}`,
    prNumber,
  };
}

/** Constant-time HMAC-SHA256 verification for GitHub `X-Hub-Signature-256` header. */
export async function verifyGitHubWebhookSignature(
  secret: string,
  rawBody: Uint8Array,
  signatureHeader: string | null | undefined,
): Promise<boolean> {
  if (!secret || !signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const expectedHex = signatureHeader.slice("sha256=".length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expectedHex)) return false;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, rawBody));
  const computedHex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");

  let diff = 0;
  for (let i = 0; i < 64; i++) {
    diff |= computedHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}
