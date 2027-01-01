import { ExternalLink, GitBranch } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  PR_STATE_META,
  safeExternalGitHubUrl,
  type GitHubPrState,
  type TaskGitHubPr,
} from "@/lib/githubApi";
import {
  GitHubMarkIcon,
  PrStateIcon,
  PrStatusBadge,
} from "@/components/github/GitHubIcons";
import { cn } from "@/lib/utils";

function dominantPrState(prs: TaskGitHubPr[]): GitHubPrState {
  if (prs.some((p) => p.pr_state === "open")) return "open";
  if (prs.some((p) => p.pr_state === "draft")) return "draft";
  if (prs.some((p) => p.pr_state === "merged")) return "merged";
  return "closed";
}

interface TaskGitHubPrBadgeProps {
  prs: TaskGitHubPr[] | undefined;
  /** Compact variant for Kanban cards vs list rows */
  compact?: boolean;
  className?: string;
}

/**
 * Clickable GitHub PR indicator placed beside linked tasks in Project View
 * (Kanban Board cards + Issues List rows), matching Huly's iconic inline placement.
 * Clicking opens a popover with all linked PRs, their live GitHub statuses, and direct links.
 */
export function TaskGitHubPrBadge({
  prs,
  compact = false,
  className,
}: TaskGitHubPrBadgeProps) {
  if (!prs || prs.length === 0) return null;

  const state = dominantPrState(prs);
  const meta = PR_STATE_META[state];
  const openCount = prs.filter((p) => p.pr_state === "open").length;
  const draftCount = prs.filter((p) => p.pr_state === "draft").length;
  const mergedCount = prs.filter((p) => p.pr_state === "merged").length;
  const closedCount = prs.filter((p) => p.pr_state === "closed").length;

  const label =
    prs.length === 1 ? `#${prs[0].pr_number}` : `${prs.length} PRs`;

  const ariaSummary = `${prs.length} linked GitHub pull request${prs.length === 1 ? "" : "s"} (${[
    openCount > 0 ? `${openCount} open` : null,
    draftCount > 0 ? `${draftCount} draft` : null,
    mergedCount > 0 ? `${mergedCount} merged` : null,
    closedCount > 0 ? `${closedCount} closed` : null,
  ]
    .filter(Boolean)
    .join(", ")})`;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={`task-pr-badge-${prs[0].task_id}`}
          aria-label={ariaSummary}
          title={ariaSummary}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            "inline-flex items-center gap-1 rounded-md border border-border/75 bg-background/85 text-foreground/90 hover:border-primary/50 hover:bg-muted/70 transition-colors cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50",
            compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[11px]",
            className,
          )}
        >
          <GitHubMarkIcon className={compact ? "h-3 w-3 text-foreground" : "h-3.5 w-3.5 text-foreground"} />
          <span
            aria-hidden="true"
            className={cn("h-1.5 w-1.5 rounded-full shrink-0", meta.dotClass)}
          />
          <span className="font-mono font-medium leading-none">{label}</span>
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="end"
        sideOffset={6}
        className="w-[340px] max-w-[92vw] p-0 overflow-hidden"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        data-testid="task-pr-popover"
      >
        <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/35 px-3 py-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <GitHubMarkIcon className="h-3.5 w-3.5 text-foreground" />
            <span className="text-xs font-semibold text-foreground">
              Linked Pull Requests
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[10px] font-mono-num shrink-0">
            {openCount > 0 && (
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                {openCount} open
              </span>
            )}
            {draftCount > 0 && (
              <span className="text-muted-foreground font-semibold">{draftCount} draft</span>
            )}
            {mergedCount > 0 && (
              <span className="text-violet-600 dark:text-violet-400 font-semibold">
                {mergedCount} merged
              </span>
            )}
            {closedCount > 0 && (
              <span className="text-destructive font-semibold">{closedCount} closed</span>
            )}
          </div>
        </div>

        <div className="max-h-72 overflow-y-auto divide-y divide-border/55">
          {prs.map((pr) => {
            const safeUrl = safeExternalGitHubUrl(pr.pr_url);
            return (
              <div
                key={pr.id}
                className="px-3 py-2.5 hover:bg-muted/35 transition-colors space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-1.5 min-w-0 flex-1">
                    <PrStateIcon state={pr.pr_state} className="h-3.5 w-3.5 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      {safeUrl ? (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs font-medium text-foreground hover:text-primary hover:underline line-clamp-2 leading-snug"
                        >
                          {pr.pr_title}
                        </a>
                      ) : (
                        <span className="text-xs font-medium text-foreground line-clamp-2 leading-snug">
                          {pr.pr_title}
                        </span>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10.5px] text-muted-foreground">
                        <span className="font-mono text-foreground/80">
                          {pr.repo_full_name}#{pr.pr_number}
                        </span>
                        {pr.author_login && <span>· @{pr.author_login}</span>}
                        <span className="rounded bg-muted px-1 py-0.5 text-[9.5px] capitalize">
                          via {pr.matched_by}
                        </span>
                      </div>
                    </div>
                  </div>
                  <PrStatusBadge state={pr.pr_state} className="shrink-0" />
                </div>

                <div className="flex items-center justify-between gap-2 pl-5">
                  {pr.head_branch ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-muted-foreground truncate max-w-[205px]">
                      <GitBranch className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                      <span className="truncate">{pr.head_branch}</span>
                    </span>
                  ) : (
                    <span />
                  )}

                  {safeUrl && (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[10.5px] font-medium text-primary hover:underline shrink-0"
                    >
                      <span>GitHub</span>
                      <ExternalLink className="h-2.5 w-2.5" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
