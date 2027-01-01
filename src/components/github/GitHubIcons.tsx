import {
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
} from "lucide-react";
import {
  PR_STATE_META,
  type GitHubPrState,
  type ProjectGitHubRepo,
  type ProjectPrStats,
} from "@/lib/githubApi";
import { cn } from "@/lib/utils";

/**
 * Exact GitHub Octocat SVG icon provided by the user (viewBox 0 0 21 20, currentColor).
 */
export function GitHubMarkIcon({
  className = "h-3.5 w-3.5",
  size,
}: {
  className?: string;
  size?: number;
}) {
  return (
    <svg
      width={size ?? 20}
      height={size ?? 20}
      viewBox="0 0 21 20"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={cn("shrink-0", className)}
      aria-hidden="true"
    >
      <path
        d="M10.5 0C16.025 0 20.5 4.475 20.5 10C20.4995 12.0953 19.8419 14.1376 18.6198 15.8395C17.3977 17.5415 15.6727 18.8173 13.6875 19.4875C13.1875 19.5875 13 19.275 13 19.0125C13 18.675 13.0125 17.6 13.0125 16.2625C13.0125 15.325 12.7 14.725 12.3375 14.4125C14.5625 14.1625 16.9 13.3125 16.9 9.475C16.9 8.375 16.5125 7.4875 15.875 6.7875C15.975 6.5375 16.325 5.5125 15.775 4.1375C15.775 4.1375 14.9375 3.8625 13.025 5.1625C12.225 4.9375 11.375 4.825 10.525 4.825C9.675 4.825 8.825 4.9375 8.025 5.1625C6.1125 3.875 5.275 4.1375 5.275 4.1375C4.725 5.5125 5.075 6.5375 5.175 6.7875C4.5375 7.4875 4.15 8.3875 4.15 9.475C4.15 13.3 6.475 14.1625 8.7 14.4125C8.4125 14.6625 8.15 15.1 8.0625 15.75C7.475 16.0125 6.05 16.4375 5.15 14.925C4.9625 14.625 4.4 13.8875 3.6125 13.9C2.775 13.9125 3.275 14.375 3.625 14.5625C4.05 4.8 4.5375 15.6875 4.65 15.975C4.85 16.5375 5.5 17.6125 8.0125 17.15C8.0125 17.9875 8.025 18.775 8.025 19.0125C8.025 19.275 7.8375 19.575 7.3375 19.4875C5.3458 18.8245 3.61342 17.5513 2.38611 15.8483C1.15881 14.1453 0.498899 12.0991 0.500001 10C0.500001 4.475 4.975 0 10.5 0Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function PrStateIcon({
  state,
  className = "h-3.5 w-3.5",
}: {
  state: GitHubPrState;
  className?: string;
}) {
  const meta = PR_STATE_META[state] || PR_STATE_META.open;
  if (state === "merged") {
    return <GitMerge className={cn("shrink-0", meta.iconClass, className)} aria-hidden="true" />;
  }
  if (state === "draft") {
    return (
      <GitPullRequestDraft
        className={cn("shrink-0", meta.iconClass, className)}
        aria-hidden="true"
      />
    );
  }
  if (state === "closed") {
    return (
      <GitPullRequestClosed
        className={cn("shrink-0", meta.iconClass, className)}
        aria-hidden="true"
      />
    );
  }
  return <GitPullRequest className={cn("shrink-0", meta.iconClass, className)} aria-hidden="true" />;
}

export function PrStatusBadge({
  state,
  className,
}: {
  state: GitHubPrState;
  className?: string;
}) {
  const meta = PR_STATE_META[state] || PR_STATE_META.open;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none whitespace-nowrap",
        meta.badgeClass,
        className,
      )}
    >
      <PrStateIcon state={state} className="h-2.5 w-2.5" />
      <span>{meta.label}</span>
    </span>
  );
}

/**
 * Compact GitHub repository & PR status indicator mapped against a project row or card.
 */
export function ProjectGitHubSummaryPill({
  repos,
  prStats,
  className,
}: {
  repos: ProjectGitHubRepo[];
  prStats?: ProjectPrStats;
  className?: string;
}) {
  if (repos.length === 0 && (!prStats || prStats.total === 0)) return null;

  const primaryName = repos[0]?.repo_name || "GitHub";
  const repoLabel = repos.length > 1 ? `${primaryName} +${repos.length - 1}` : primaryName;
  const openCount = (prStats?.open || 0) + (prStats?.draft || 0);
  const mergedCount = prStats?.merged || 0;
  const closedCount = prStats?.closed || 0;

  const titleParts = [
    repos.length > 0 ? `Repos: ${repos.map((r) => r.repo_full_name).join(", ")}` : null,
    prStats && prStats.total > 0
      ? `PRs: ${prStats.open} open, ${prStats.draft} draft, ${prStats.merged} merged, ${prStats.closed} closed`
      : "No linked PRs yet",
  ].filter(Boolean);

  const summaryLabel = titleParts.join(" · ");

  return (
    <span
      title={summaryLabel}
      aria-label={summaryLabel}
      data-testid="project-github-summary"
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border border-border/75 bg-background/80 px-2 py-0.5 text-[11px] text-foreground/90 shrink-0",
        className,
      )}
    >
      <GitHubMarkIcon className="h-3.5 w-3.5 text-foreground" />
      <span className="font-mono text-[10.5px] max-w-[110px] truncate">{repoLabel}</span>
      {prStats && prStats.total > 0 && (
        <span className="inline-flex items-center gap-1.5 border-l border-border/70 pl-1.5 text-[10px] font-mono-num">
          {openCount > 0 && (
            <span className="text-success font-semibold">{openCount} open</span>
          )}
          {mergedCount > 0 && (
            <span className="text-primary font-semibold">{mergedCount} merged</span>
          )}
          {openCount === 0 && mergedCount === 0 && closedCount > 0 && (
            <span className="text-destructive font-semibold">{closedCount} closed</span>
          )}
        </span>
      )}
      <span className="sr-only">{summaryLabel}</span>
    </span>
  );
}
