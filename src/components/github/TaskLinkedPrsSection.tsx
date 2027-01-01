import { useContext, useState } from "react";
import { QueryClientContext } from "@tanstack/react-query";
import {
  Check,
  Copy,
  ExternalLink,
  GitBranch,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  linkGitHubPrManually,
  safeExternalGitHubUrl,
  syncProjectGitHubPrs,
  unlinkGitHubPr,
  type TaskGitHubPr,
} from "@/lib/githubApi";
import { useTaskGitHubPrs } from "@/hooks/useGitHubPrs";
import {
  GitHubMarkIcon,
  PrStateIcon,
  PrStatusBadge,
} from "@/components/github/GitHubIcons";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

interface TaskLinkedPrsSectionProps {
  taskId: string;
  issueKey: string;
  /** Optional pre-supplied PRs (used in local dev fixtures or when parent already fetched them). */
  prsOverride?: TaskGitHubPr[];
  /** Disable network mutations in read-only fixtures. */
  readOnly?: boolean;
  className?: string;
}

/**
 * Full GitHub Pull Requests panel displayed inside each task (HulyIssueDetailPanel & EditTaskModal).
 * Supports multiple PRs per task, manual PR URL linking (deduplicated), live status refresh,
 * and shows the TaskFlow ID auto-link hint.
 */
function TaskLinkedPrsBody({
  taskId,
  issueKey,
  prs,
  loading,
  readOnly,
  className,
  onChanged,
}: {
  taskId: string;
  issueKey: string;
  prs: TaskGitHubPr[];
  loading: boolean;
  readOnly: boolean;
  className?: string;
  onChanged: () => void;
}) {
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [prUrl, setPrUrl] = useState("");
  const [linking, setLinking] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState(false);

  const handleCopyKey = async () => {
    try {
      await navigator.clipboard.writeText(issueKey);
      setCopiedKey(true);
      toast.success(`Copied ${issueKey}`);
      setTimeout(() => setCopiedKey(false), 1500);
    } catch {
      toast.error("Could not copy TaskFlow ID");
    }
  };

  const handleLinkPr = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prUrl.trim() || readOnly) return;
    setLinking(true);
    try {
      const res = await linkGitHubPrManually({ taskId, prUrl: prUrl.trim() });
      toast.success(`Linked ${res.link.repo_full_name}#${res.link.pr_number}`);
      setPrUrl("");
      setShowLinkForm(false);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not link GitHub PR");
    } finally {
      setLinking(false);
    }
  };

  const handleRefresh = async () => {
    if (readOnly) return;
    setRefreshing(true);
    try {
      const res = await syncProjectGitHubPrs({ taskId });
      toast.success(
        `Refreshed ${res.refreshed_links ?? prs.length} pull request status${(res.refreshed_links ?? prs.length) === 1 ? "" : "es"}`,
      );
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not sync PR statuses");
    } finally {
      setRefreshing(false);
    }
  };

  const handleUnlink = async (link: TaskGitHubPr) => {
    if (readOnly) return;
    setUnlinkingId(link.id);
    try {
      await unlinkGitHubPr(link.id);
      toast.success(`Unlinked ${link.repo_full_name}#${link.pr_number}`);
      onChanged();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not unlink PR");
    } finally {
      setUnlinkingId(null);
    }
  };

  return (
    <div
      className={cn("space-y-2.5 border-t border-border/60 pt-4", className)}
      data-testid="task-linked-prs-section"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitHubMarkIcon className="h-3.5 w-3.5 text-foreground" />
          <p className="section-label m-0">GitHub Pull Requests</p>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono-num text-muted-foreground">
            {prs.length}
          </span>
        </div>

        {!readOnly && (
          <div className="flex items-center gap-1">
            {prs.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                disabled={refreshing}
                onClick={() => void handleRefresh()}
              >
                <RefreshCw className={cn("h-3 w-3 mr-1", refreshing && "animate-spin")} />
                Sync status
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 px-2 text-[11px] cursor-pointer"
              onClick={() => setShowLinkForm((v) => !v)}
            >
              <Plus className="h-3 w-3 mr-1" />
              Link PR
            </Button>
          </div>
        )}
      </div>

      {showLinkForm && !readOnly && (
        <form onSubmit={(e) => void handleLinkPr(e)} className="flex items-center gap-1.5">
          <Input
            value={prUrl}
            onChange={(e) => setPrUrl(e.target.value)}
            placeholder="https://github.com/owner/repo/pull/128"
            className="h-8 text-xs font-mono"
            disabled={linking}
            autoFocus
          />
          <Button type="submit" size="sm" className="h-8 px-3 text-xs shrink-0" disabled={linking || !prUrl.trim()}>
            {linking ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Link"}
          </Button>
        </form>
      )}

      {loading ? (
        <p className="text-xs text-muted-foreground">Checking linked pull requests…</p>
      ) : prs.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border/75 bg-muted/20 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground leading-relaxed">
            Mention{" "}
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground">
              {issueKey}
            </code>{" "}
            in a GitHub PR title, branch name, or description to link automatically.
          </p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-[11px] shrink-0 cursor-pointer"
            onClick={() => void handleCopyKey()}
          >
            {copiedKey ? (
              <Check className="h-3 w-3 mr-1 text-emerald-500" />
            ) : (
              <Copy className="h-3 w-3 mr-1" />
            )}
            Copy {issueKey}
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {prs.map((pr) => {
            const safeUrl = safeExternalGitHubUrl(pr.pr_url);
            return (
              <div
                key={pr.id}
                data-testid={`task-linked-pr-item-${pr.pr_number}`}
                className="rounded-lg border border-border/75 bg-card/70 px-3 py-2.5 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <PrStateIcon state={pr.pr_state} className="h-3.5 w-3.5 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {safeUrl ? (
                          <a
                            href={safeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs font-medium text-foreground hover:text-primary hover:underline leading-snug"
                          >
                            {pr.pr_title}
                          </a>
                        ) : (
                          <span className="text-xs font-medium text-foreground leading-snug">
                            {pr.pr_title}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-[11px] text-muted-foreground">
                        <span className="font-mono text-foreground/85">
                          {pr.repo_full_name}#{pr.pr_number}
                        </span>
                        {pr.head_branch && (
                          <span className="inline-flex items-center gap-1 font-mono text-[10.5px]">
                            <GitBranch className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>
                              {pr.head_branch}
                              {pr.base_branch ? ` → ${pr.base_branch}` : ""}
                            </span>
                          </span>
                        )}
                        {pr.author_login && <span>@{pr.author_login}</span>}
                        {(pr.additions != null || pr.deletions != null) && (
                          <span className="font-mono text-[10.5px]">
                            <span className="text-emerald-600 dark:text-emerald-400">
                              +{pr.additions ?? 0}
                            </span>{" "}
                            <span className="text-destructive">-{pr.deletions ?? 0}</span>
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px]">
                          <Link2 className="h-2.5 w-2.5" aria-hidden="true" />
                          matched {pr.matched_by}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <PrStatusBadge state={pr.pr_state} />
                    {safeUrl && (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open PR #${pr.pr_number} on GitHub`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded border border-border/70 bg-background text-muted-foreground hover:text-foreground hover:border-primary/50 transition-colors"
                      >
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    {!readOnly && (
                      <button
                        type="button"
                        disabled={unlinkingId === pr.id}
                        aria-label={`Unlink PR #${pr.pr_number}`}
                        onClick={() => void handleUnlink(pr)}
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors cursor-pointer"
                      >
                        {unlinkingId === pr.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash2 className="h-3 w-3" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          <p className="text-[11px] text-muted-foreground">
            Auto-sync tip: include{" "}
            <button
              type="button"
              onClick={() => void handleCopyKey()}
              className="font-mono text-foreground hover:text-primary underline-offset-2 hover:underline cursor-pointer"
            >
              {issueKey}
            </button>{" "}
            in any future PR title, branch name, or description to link multiple PRs to this task.
          </p>
        </div>
      )}
    </div>
  );
}

function TaskLinkedPrsLiveLoader({
  taskId,
  issueKey,
  readOnly,
  className,
}: {
  taskId: string;
  issueKey: string;
  readOnly: boolean;
  className?: string;
}) {
  const { prs, loading, invalidate } = useTaskGitHubPrs({ taskId }, true);
  return (
    <TaskLinkedPrsBody
      taskId={taskId}
      issueKey={issueKey}
      prs={prs}
      loading={loading}
      readOnly={readOnly}
      className={className}
      onChanged={invalidate}
    />
  );
}

export function TaskLinkedPrsSection({
  taskId,
  issueKey,
  prsOverride,
  readOnly = false,
  className,
}: TaskLinkedPrsSectionProps) {
  const queryClient = useContext(QueryClientContext);
  if (prsOverride !== undefined || !queryClient) {
    return (
      <TaskLinkedPrsBody
        taskId={taskId}
        issueKey={issueKey}
        prs={prsOverride ?? []}
        loading={false}
        readOnly={readOnly || !queryClient}
        className={className}
        onChanged={() => {
          void queryClient?.invalidateQueries({ queryKey: ["task-github-prs"] });
        }}
      />
    );
  }
  return (
    <TaskLinkedPrsLiveLoader
      taskId={taskId}
      issueKey={issueKey}
      readOnly={readOnly}
      className={className}
    />
  );
}
