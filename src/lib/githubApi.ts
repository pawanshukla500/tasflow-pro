import { supabase } from "@/integrations/supabase/client";
import { invokeEdgeFunction } from "@/lib/edgeFunctions";

export type GitHubPrState = "open" | "draft" | "merged" | "closed";

export const PR_STATE_META: Record<
  GitHubPrState,
  {
    label: string;
    iconClass: string;
    badgeClass: string;
    dotClass: string;
  }
> = {
  open: {
    label: "Open",
    iconClass: "text-emerald-600 dark:text-emerald-400",
    badgeClass:
      "border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
    dotClass: "bg-emerald-500",
  },
  draft: {
    label: "Draft",
    iconClass: "text-muted-foreground",
    badgeClass: "border-border bg-muted/70 text-muted-foreground",
    dotClass: "bg-muted-foreground",
  },
  merged: {
    label: "Merged",
    iconClass: "text-violet-600 dark:text-violet-400",
    badgeClass:
      "border-violet-500/35 bg-violet-500/12 text-violet-700 dark:text-violet-300",
    dotClass: "bg-violet-500",
  },
  closed: {
    label: "Closed",
    iconClass: "text-destructive",
    badgeClass: "border-destructive/35 bg-destructive/10 text-destructive",
    dotClass: "bg-destructive",
  },
};

export function safeExternalGitHubUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface GitHubAccountConnection {
  id: string;
  github_login: string;
  github_name: string | null;
  avatar_url: string | null;
  scopes: string | null;
  created_at: string;
  updated_at: string;
}

export interface RemoteGitHubRepo {
  id: number;
  full_name: string;
  owner: string;
  name: string;
  private: boolean;
  default_branch: string;
  html_url: string;
  updated_at: string;
}

export interface ProjectGitHubRepo {
  id: string;
  organization_id: string | null;
  project_id: string;
  github_account_id: string | null;
  repo_owner: string;
  repo_name: string;
  repo_full_name: string;
  default_branch: string;
  webhook_id: number | null;
  sync_enabled: boolean;
  last_synced_at: string | null;
  last_sync_status: "never" | "ok" | "error";
  last_sync_error: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface TaskGitHubPr {
  id: string;
  organization_id: string | null;
  project_id: string | null;
  task_id: string;
  repo_id: string | null;
  repo_full_name: string;
  pr_number: number;
  pr_title: string;
  pr_url: string;
  pr_state: GitHubPrState;
  head_branch: string | null;
  base_branch: string | null;
  author_login: string | null;
  author_avatar_url: string | null;
  matched_by: "title" | "description" | "branch" | "manual";
  matched_token: string | null;
  additions: number | null;
  deletions: number | null;
  changed_files: number | null;
  merged_at: string | null;
  closed_at: string | null;
  github_updated_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectPrStats {
  open: number;
  draft: number;
  merged: number;
  closed: number;
  total: number;
}

export interface BackupManifestSummary {
  schema_version: string;
  run_id: string;
  ist_date: string;
  created_at: string;
  verified_at: string;
  storage_bucket: string;
  object_path: string;
  sha256_checksum: string;
  byte_size: number;
  postgres_table_counts: Record<string, number>;
  firestore_status: string;
  firestore_collection_counts: Record<string, number>;
  previous_verified_object_path: string | null;
}

export interface BackupRunRecord {
  id: string;
  started_at: string;
  finished_at: string | null;
  status: "running" | "verifying" | "verified" | "failed";
  trigger_source: string;
  ist_date: string;
  storage_bucket: string | null;
  staging_object_path: string | null;
  verified_object_path: string | null;
  previous_verified_object_path: string | null;
  sha256_checksum: string | null;
  byte_size: number | null;
  postgres_table_counts: Record<string, number>;
  firestore_collection_counts: Record<string, number>;
  firestore_status: string;
  restore_verified_at: string | null;
  restore_verification_summary: RestoreVerificationReport | null;
  alert_sent: boolean;
  error_message: string | null;
}

export interface RestoreVerificationReport {
  ok: boolean;
  restored_run_id: string;
  ist_date: string;
  sha256_verified: boolean;
  restored_postgres_tables: Record<string, number>;
  restored_firestore_collections: Record<string, number>;
  task_to_pr_mappings_restored: number;
  sample_restored_pr_links: Array<{
    task_id: string;
    repo_full_name: string;
    pr_number: number;
    pr_state: string;
  }>;
  referential_integrity_ok: boolean;
  errors: string[];
}

export interface BackupStatusResponse {
  ok: boolean;
  schedule_cron_utc: string;
  schedule_ist: string;
  latest_verified: BackupManifestSummary | null;
  runs: BackupRunRecord[];
}

function isMissingTableError(message: string): boolean {
  return /does not exist|42P01|PGRST205|schema cache|42703/i.test(message);
}

const SAFE_REPO_SELECT =
  "id, organization_id, project_id, github_account_id, repo_owner, repo_name, repo_full_name, default_branch, webhook_id, sync_enabled, last_synced_at, last_sync_status, last_sync_error, created_by, created_at, updated_at";

export async function listProjectGitHubRepos(projectId?: string): Promise<ProjectGitHubRepo[]> {
  let q = supabase
    .from("project_github_repos" as never)
    .select(SAFE_REPO_SELECT)
    .order("created_at", { ascending: false });
  if (projectId) q = q.eq("project_id", projectId);
  const { data, error } = await q;
  if (error) {
    if (isMissingTableError(error.message)) return [];
    throw new Error(error.message);
  }
  return (data || []) as unknown as ProjectGitHubRepo[];
}

export async function listTaskGitHubPrs(filter?: {
  projectId?: string;
  taskId?: string;
}): Promise<TaskGitHubPr[]> {
  let q = supabase
    .from("task_github_prs" as never)
    .select("*")
    .order("github_updated_at", { ascending: false, nullsFirst: false });
  if (filter?.projectId) q = q.eq("project_id", filter.projectId);
  if (filter?.taskId) q = q.eq("task_id", filter.taskId);
  const { data, error } = await q;
  if (error) {
    if (isMissingTableError(error.message)) return [];
    throw new Error(error.message);
  }
  return (data || []) as unknown as TaskGitHubPr[];
}

export async function listGitHubAccounts(): Promise<{
  accounts: GitHubAccountConnection[];
  webhook_url: string;
}> {
  const res = await invokeEdgeFunction<{
    ok: boolean;
    accounts: GitHubAccountConnection[];
    webhook_url: string;
  }>("github-connect", {
    body: { action: "list_accounts" },
  });
  return {
    accounts: res.accounts || [],
    webhook_url: res.webhook_url || `${window.location.origin}/api/github/webhook`,
  };
}

export async function connectGitHubAccount(accessToken: string): Promise<{
  account: GitHubAccountConnection;
  repos: RemoteGitHubRepo[];
}> {
  return await invokeEdgeFunction("github-connect", {
    body: { action: "connect_account", access_token: accessToken },
  });
}

export async function disconnectGitHubAccount(accountId: string): Promise<void> {
  await invokeEdgeFunction("github-connect", {
    body: { action: "disconnect_account", account_id: accountId },
  });
}

export async function listRemoteGitHubRepos(accountId?: string): Promise<RemoteGitHubRepo[]> {
  const res = await invokeEdgeFunction<{ ok: boolean; repos: RemoteGitHubRepo[] }>("github-connect", {
    body: { action: "list_remote_repos", ...(accountId ? { account_id: accountId } : {}) },
  });
  return res.repos || [];
}

export async function connectProjectGitHubRepo(params: {
  projectId: string;
  repo: string;
  githubAccountId?: string | null;
  autoRegisterWebhook?: boolean;
}): Promise<{
  ok: boolean;
  repo: ProjectGitHubRepo;
  webhook_url: string;
  webhook_secret: string;
  webhook_registered: boolean;
  initial_sync: { scanned_prs: number; linked_tasks: number };
}> {
  return await invokeEdgeFunction("github-connect", {
    body: {
      action: "connect_repo",
      project_id: params.projectId,
      repo: params.repo,
      github_account_id: params.githubAccountId || null,
      auto_register_webhook: params.autoRegisterWebhook !== false,
    },
  });
}

export async function getRepoWebhookSecret(repoId: string): Promise<{
  webhook_url: string;
  webhook_secret: string;
  repo_full_name: string;
}> {
  return await invokeEdgeFunction("github-connect", {
    body: { action: "get_repo_webhook_secret", repo_id: repoId },
  });
}

export async function disconnectProjectGitHubRepo(repoId: string): Promise<void> {
  await invokeEdgeFunction("github-connect", {
    body: { action: "disconnect_repo", repo_id: repoId },
  });
}

export async function linkGitHubPrManually(params: {
  taskId: string;
  prUrl: string;
}): Promise<{ ok: boolean; link: TaskGitHubPr }> {
  return await invokeEdgeFunction("github-connect", {
    body: {
      action: "link_pr_manual",
      task_id: params.taskId,
      pr_url: params.prUrl,
    },
  });
}

export async function unlinkGitHubPr(linkId: string): Promise<void> {
  await invokeEdgeFunction("github-connect", {
    body: { action: "unlink_pr", link_id: linkId },
  });
}

export async function syncProjectGitHubPrs(params?: {
  projectId?: string;
  repoId?: string;
  taskId?: string;
}): Promise<{
  ok: boolean;
  synced_repos?: number;
  refreshed_links?: number;
  results?: Array<{
    repo: string;
    scanned_prs: number;
    linked_tasks: number;
    updated_existing: number;
    error?: string;
  }>;
}> {
  return await invokeEdgeFunction("github-sync", {
    body: {
      ...(params?.projectId ? { project_id: params.projectId } : {}),
      ...(params?.repoId ? { repo_id: params.repoId } : {}),
      ...(params?.taskId ? { task_id: params.taskId } : {}),
    },
  });
}

export async function getBackupStatus(): Promise<BackupStatusResponse> {
  return await invokeEdgeFunction("run-daily-backup", {
    body: { action: "status" },
  });
}

export async function triggerVerifiedBackup(): Promise<{
  ok: boolean;
  run_id: string;
  status: string;
  ist_date: string;
  bucket: string;
  verified_object_path: string;
  sha256_checksum: string;
  byte_size: number;
  postgres_total_rows: number;
  firestore_status: string;
  firestore_total_docs: number;
  task_pr_mappings_backed_up: number;
}> {
  return await invokeEdgeFunction("run-daily-backup", {
    body: { action: "backup", trigger_source: "manual_admin" },
  });
}

export async function runBackupRestoreVerification(objectPath?: string): Promise<{
  ok: boolean;
  bucket: string;
  object_path: string;
  restore_report: RestoreVerificationReport;
}> {
  return await invokeEdgeFunction("run-daily-backup", {
    body: {
      action: "verify_restore",
      ...(objectPath ? { object_path: objectPath } : {}),
    },
  });
}
