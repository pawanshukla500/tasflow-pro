import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Webhook,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  connectGitHubAccount,
  connectProjectGitHubRepo,
  disconnectGitHubAccount,
  disconnectProjectGitHubRepo,
  getRepoWebhookSecret,
  listGitHubAccounts,
  listRemoteGitHubRepos,
  syncProjectGitHubPrs,
  type GitHubAccountConnection,
  type ProjectGitHubRepo,
  type ProjectPrStats,
  type RemoteGitHubRepo,
} from "@/lib/githubApi";
import { GitHubMarkIcon } from "@/components/github/GitHubIcons";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface ProjectGitHubDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  projectName: string;
  projectIdentifier: string;
  connectedRepos: ProjectGitHubRepo[];
  prStats?: ProjectPrStats;
  onChanged: () => void;
  readOnly?: boolean;
}

/**
 * Project-level GitHub repository & account connection manager.
 * Lets teams connect a GitHub API account (for private repos + 1-click repo browse),
 * attach 1+ repositories to a project, inspect/copy the real-time HMAC webhook setup,
 * and trigger on-demand PR backfill & status synchronization.
 */
export function ProjectGitHubDialog({
  open,
  onOpenChange,
  projectId,
  projectName,
  projectIdentifier,
  connectedRepos,
  prStats,
  onChanged,
  readOnly = false,
}: ProjectGitHubDialogProps) {
  const [accounts, setAccounts] = useState<GitHubAccountConnection[]>([]);
  const [webhookUrl, setWebhookUrl] = useState(`${window.location.origin}/api/github/webhook`);
  const [loadingAccounts, setLoadingAccounts] = useState(false);

  const [showTokenForm, setShowTokenForm] = useState(false);
  const [patInput, setPatInput] = useState("");
  const [connectingAccount, setConnectingAccount] = useState(false);

  const [remoteRepos, setRemoteRepos] = useState<RemoteGitHubRepo[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [repoInput, setRepoInput] = useState("");
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");
  const [connectingRepo, setConnectingRepo] = useState(false);
  const [syncingRepoId, setSyncingRepoId] = useState<string | null>(null);

  const [revealedWebhook, setRevealedWebhook] = useState<{
    repoFullName: string;
    webhookUrl: string;
    webhookSecret: string;
  } | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);

  const loadAccounts = useCallback(async () => {
    if (readOnly) return;
    setLoadingAccounts(true);
    try {
      const res = await listGitHubAccounts();
      setAccounts(res.accounts);
      setWebhookUrl(res.webhook_url);
      if (res.accounts.length > 0 && !selectedAccountId) {
        setSelectedAccountId(res.accounts[0].id);
      }
    } catch {
      // Allow public repo connection even if no account token is linked yet
    } finally {
      setLoadingAccounts(false);
    }
  }, [readOnly, selectedAccountId]);

  useEffect(() => {
    if (open) {
      void loadAccounts();
    }
  }, [open, loadAccounts]);

  const handleCopy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      toast.success(`Copied ${label}`);
      setTimeout(() => setCopiedField(null), 1500);
    } catch {
      toast.error(`Could not copy ${label}`);
    }
  };

  const handleConnectAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!patInput.trim() || readOnly) return;
    setConnectingAccount(true);
    try {
      const res = await connectGitHubAccount(patInput.trim());
      setAccounts((prev) => [
        res.account,
        ...prev.filter((a) => a.id !== res.account.id),
      ]);
      setSelectedAccountId(res.account.id);
      setRemoteRepos(res.repos || []);
      setPatInput("");
      setShowTokenForm(false);
      toast.success(`Connected GitHub account @${res.account.github_login}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "GitHub authentication failed");
    } finally {
      setConnectingAccount(false);
    }
  };

  const handleBrowseRemoteRepos = async (accountId?: string) => {
    if (readOnly) return;
    setLoadingRemote(true);
    try {
      const repos = await listRemoteGitHubRepos(accountId || selectedAccountId || undefined);
      setRemoteRepos(repos);
      if (repos.length === 0) toast.info("No accessible repositories found for this token");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load GitHub repositories");
    } finally {
      setLoadingRemote(false);
    }
  };

  const handleConnectRepo = async (repoSpec: string) => {
    if (!repoSpec.trim() || readOnly) return;
    setConnectingRepo(true);
    try {
      const res = await connectProjectGitHubRepo({
        projectId,
        repo: repoSpec.trim(),
        githubAccountId: selectedAccountId || null,
      });
      setRepoInput("");
      setRevealedWebhook({
        repoFullName: res.repo.repo_full_name,
        webhookUrl: res.webhook_url,
        webhookSecret: res.webhook_secret,
      });
      toast.success(
        `Connected ${res.repo.repo_full_name} · scanned ${res.initial_sync.scanned_prs} PRs, linked ${res.initial_sync.linked_tasks} task${res.initial_sync.linked_tasks === 1 ? "" : "s"}`,
      );
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not connect repository");
    } finally {
      setConnectingRepo(false);
    }
  };

  const handleSyncRepo = async (repoId?: string) => {
    if (readOnly) return;
    setSyncingRepoId(repoId || "all");
    try {
      const res = await syncProjectGitHubPrs(repoId ? { repoId } : { projectId });
      const totalLinked = (res.results || []).reduce((sum, r) => sum + r.linked_tasks, 0);
      const totalScanned = (res.results || []).reduce((sum, r) => sum + r.scanned_prs, 0);
      toast.success(
        `Synced ${totalScanned} PRs (${totalLinked} task link${totalLinked === 1 ? "" : "s"} updated)`,
      );
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "GitHub PR sync failed");
    } finally {
      setSyncingRepoId(null);
    }
  };

  const handleRevealWebhook = async (repo: ProjectGitHubRepo) => {
    if (readOnly) return;
    try {
      const res = await getRepoWebhookSecret(repo.id);
      setRevealedWebhook({
        repoFullName: res.repo_full_name,
        webhookUrl: res.webhook_url,
        webhookSecret: res.webhook_secret,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load webhook settings");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <GitHubMarkIcon className="h-4 w-4 text-foreground" />
            <span>GitHub Integration · {projectName}</span>
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            Connect one or more GitHub repositories to auto-link existing and future PRs using
            TaskFlow IDs like{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground">
              {projectIdentifier}-123456
            </code>{" "}
            in PR titles, branch names, or descriptions.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5 pt-1">
          {/* Live PR Summary Strip */}
          {prStats && prStats.total > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {[
                { label: "Open PRs", value: prStats.open, cls: "text-success" },
                { label: "Draft PRs", value: prStats.draft, cls: "text-muted-foreground" },
                { label: "Merged PRs", value: prStats.merged, cls: "text-primary" },
                { label: "Closed PRs", value: prStats.closed, cls: "text-destructive" },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-lg border border-border/70 bg-muted/25 px-3 py-2"
                >
                  <p className="text-[10.5px] text-muted-foreground">{stat.label}</p>
                  <p className={cn("text-lg font-semibold font-mono-num", stat.cls)}>
                    {stat.value}
                  </p>
                </div>
              ))}
            </div>
          )}

          {/* Connected Repositories */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="section-label m-0">Connected Repositories ({connectedRepos.length})</p>
              {connectedRepos.length > 0 && !readOnly && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs cursor-pointer"
                  disabled={syncingRepoId !== null}
                  onClick={() => void handleSyncRepo()}
                >
                  <RefreshCw
                    className={cn("h-3 w-3 mr-1.5", syncingRepoId === "all" && "animate-spin")}
                  />
                  Sync all PRs
                </Button>
              )}
            </div>

            {connectedRepos.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border/75 bg-muted/20 px-3 py-3 text-xs text-muted-foreground">
                No GitHub repositories connected to this project yet. Add a public repository below
                or connect a GitHub account token for private repositories and automatic webhook
                registration.
              </p>
            ) : (
              <div className="space-y-2">
                {connectedRepos.map((repo) => (
                  <div
                    key={repo.id}
                    className="rounded-lg border border-border/75 bg-card/70 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <GitHubMarkIcon className="h-3.5 w-3.5 text-foreground" />
                        <a
                          href={`https://github.com/${repo.repo_full_name}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-mono font-semibold text-foreground hover:text-primary hover:underline inline-flex items-center gap-1"
                        >
                          <span>{repo.repo_full_name}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        {repo.webhook_id ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-success/35 bg-success/10 px-2 py-0.5 text-[10px] font-medium text-success">
                            <ShieldCheck className="h-2.5 w-2.5" />
                            Live webhook
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                            15m sync + manual webhook
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Default branch: <code className="font-mono">{repo.default_branch}</code>
                        {repo.last_synced_at && (
                          <>
                            {" "}
                            · Last synced{" "}
                            <span className="font-mono-num">
                              {new Date(repo.last_synced_at).toLocaleString("en-IN", {
                                timeZone: "Asia/Kolkata",
                                dateStyle: "short",
                                timeStyle: "short",
                              })}{" "}
                              IST
                            </span>
                          </>
                        )}
                        {repo.last_sync_status === "error" && repo.last_sync_error && (
                          <span className="text-destructive"> · {repo.last_sync_error}</span>
                        )}
                      </p>
                    </div>

                    {!readOnly && (
                      <div className="flex items-center gap-1 shrink-0">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs cursor-pointer"
                          onClick={() => void handleRevealWebhook(repo)}
                        >
                          <Webhook className="h-3 w-3 mr-1" />
                          Webhook
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-7 px-2 text-xs cursor-pointer"
                          disabled={syncingRepoId !== null}
                          onClick={() => void handleSyncRepo(repo.id)}
                        >
                          <RefreshCw
                            className={cn(
                              "h-3 w-3 mr-1",
                              syncingRepoId === repo.id && "animate-spin",
                            )}
                          />
                          Sync
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 text-muted-foreground hover:text-destructive cursor-pointer"
                          aria-label={`Disconnect ${repo.repo_full_name}`}
                          onClick={async () => {
                            try {
                              await disconnectProjectGitHubRepo(repo.id);
                              toast.success(`Disconnected ${repo.repo_full_name}`);
                              onChanged();
                            } catch (err) {
                              toast.error(
                                err instanceof Error ? err.message : "Could not disconnect repo",
                              );
                            }
                          }}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Webhook Secret Card (shown on repo connect or when revealed by Manager/Admin) */}
          {revealedWebhook && (
            <div className="rounded-lg border border-primary/35 bg-primary/5 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-foreground inline-flex items-center gap-1.5">
                  <Webhook className="h-3.5 w-3.5 text-primary" />
                  Real-time GitHub Webhook · {revealedWebhook.repoFullName}
                </p>
                <button
                  type="button"
                  onClick={() => setRevealedWebhook(null)}
                  className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  Hide
                </button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                In GitHub → Repository Settings → Webhooks, set Content type to{" "}
                <code>application/json</code> and subscribe to <strong>Pull requests</strong>.
              </p>
              <div className="grid gap-1.5">
                <div className="flex items-center gap-1.5">
                  <code className="flex-1 truncate rounded border border-border bg-background px-2 py-1 font-mono text-[11px]">
                    {revealedWebhook.webhookUrl}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label="Copy webhook URL"
                    className="h-7 px-2 text-[11px] shrink-0"
                    onClick={() => void handleCopy("Webhook URL", revealedWebhook.webhookUrl)}
                  >
                    {copiedField === "Webhook URL" ? (
                      <Check className="h-3 w-3 text-success" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </Button>
                </div>
                <div className="flex items-center gap-1.5">
                  <code className="flex-1 truncate rounded border border-border bg-background px-2 py-1 font-mono text-[11px]">
                    {revealedWebhook.webhookSecret}
                  </code>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-label="Copy webhook secret"
                    className="h-7 px-2 text-[11px] shrink-0"
                    onClick={() => void handleCopy("Webhook Secret", revealedWebhook.webhookSecret)}
                  >
                    {copiedField === "Webhook Secret" ? (
                      <Check className="h-3 w-3 text-success" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* Connect a New Repository */}
          {!readOnly && (
            <div className="space-y-2.5 border-t border-border/60 pt-4">
              <Label htmlFor="github-repo-input" className="text-xs font-semibold">
                Connect Repository
              </Label>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleConnectRepo(repoInput);
                }}
                className="flex items-center gap-2"
              >
                <Input
                  id="github-repo-input"
                  value={repoInput}
                  onChange={(e) => setRepoInput(e.target.value)}
                  placeholder="owner/repo or https://github.com/owner/repo"
                  className="h-8 text-xs font-mono"
                  disabled={connectingRepo}
                />
                <Button
                  type="submit"
                  size="sm"
                  className="h-8 px-3 text-xs shrink-0"
                  disabled={connectingRepo || !repoInput.trim()}
                >
                  {connectingRepo ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin mr-1" />
                  ) : (
                    <Plus className="h-3.5 w-3.5 mr-1" />
                  )}
                  Connect
                </Button>
              </form>

              {remoteRepos.length > 0 && (
                <div className="rounded-lg border border-border/70 bg-muted/20 p-2 max-h-40 overflow-y-auto space-y-1">
                  <p className="text-[10.5px] font-medium text-muted-foreground px-1">
                    Quick-pick from connected GitHub account:
                  </p>
                  {remoteRepos.slice(0, 20).map((r) => {
                    const already = connectedRepos.some(
                      (c) => c.repo_full_name.toLowerCase() === r.full_name.toLowerCase(),
                    );
                    return (
                      <div
                        key={r.id}
                        className="flex items-center justify-between gap-2 rounded px-2 py-1 hover:bg-muted/60 text-xs"
                      >
                        <span className="font-mono truncate">
                          {r.full_name}
                          {r.private && (
                            <span className="ml-1.5 rounded bg-muted px-1 py-0.5 text-[9.5px] text-muted-foreground">
                              private
                            </span>
                          )}
                        </span>
                        <Button
                          type="button"
                          variant={already ? "ghost" : "outline"}
                          size="sm"
                          disabled={already || connectingRepo}
                          className="h-6 px-2 text-[11px]"
                          onClick={() => void handleConnectRepo(r.full_name)}
                        >
                          {already ? "Connected" : "Connect"}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* GitHub API Account Connection (for Private Repos & Auto-Webhooks) */}
          {!readOnly && (
            <div className="space-y-2.5 border-t border-border/60 pt-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-foreground inline-flex items-center gap-1.5">
                    <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
                    GitHub API Account (Private Repos & Auto-Webhooks)
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Tokens are AES-GCM encrypted server-side and never exposed to browsers.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2.5 text-xs shrink-0"
                  onClick={() => setShowTokenForm((v) => !v)}
                >
                  {showTokenForm ? "Cancel" : "Connect GitHub token"}
                </Button>
              </div>

              {showTokenForm && (
                <form onSubmit={(e) => void handleConnectAccount(e)} className="flex items-center gap-2">
                  <Label htmlFor="github-pat-input" className="sr-only">
                    GitHub Personal Access Token
                  </Label>
                  <Input
                    id="github-pat-input"
                    type="password"
                    value={patInput}
                    onChange={(e) => setPatInput(e.target.value)}
                    placeholder="ghp_... or github_pat_... (repo + pull_requests read)"
                    aria-label="GitHub Personal Access Token"
                    className="h-8 text-xs font-mono"
                    disabled={connectingAccount}
                    autoComplete="off"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    className="h-8 px-3 text-xs shrink-0"
                    disabled={connectingAccount || !patInput.trim()}
                  >
                    {connectingAccount ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Save token"}
                  </Button>
                </form>
              )}

              {loadingAccounts ? (
                <p className="text-xs text-muted-foreground">Loading connected GitHub accounts…</p>
              ) : accounts.length > 0 ? (
                <div className="space-y-1.5">
                  {accounts.map((acct) => (
                    <div
                      key={acct.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/25 px-3 py-2 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <GitHubMarkIcon className="h-3.5 w-3.5 text-foreground" />
                        <span className="font-mono font-medium truncate">@{acct.github_login}</span>
                        {acct.github_name && (
                          <span className="text-muted-foreground truncate">({acct.github_name})</span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-6 px-2 text-[11px]"
                          disabled={loadingRemote}
                          onClick={() => {
                            setSelectedAccountId(acct.id);
                            void handleBrowseRemoteRepos(acct.id);
                          }}
                        >
                          {loadingRemote ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            "Browse repos"
                          )}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 text-muted-foreground hover:text-destructive"
                          aria-label={`Disconnect @${acct.github_login}`}
                          onClick={async () => {
                            try {
                              await disconnectGitHubAccount(acct.id);
                              setAccounts((prev) => prev.filter((a) => a.id !== acct.id));
                              toast.success(`Disconnected @${acct.github_login}`);
                            } catch (err) {
                              toast.error(
                                err instanceof Error ? err.message : "Could not disconnect account",
                              );
                            }
                          }}
                        >
                          <Trash2 className="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  Webhook endpoint: <code className="font-mono">{webhookUrl}</code>
                </p>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
