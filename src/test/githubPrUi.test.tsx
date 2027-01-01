import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { GitHubMarkIcon, ProjectGitHubSummaryPill } from "@/components/github/GitHubIcons";
import { TaskGitHubPrBadge } from "@/components/github/TaskGitHubPrBadge";
import { HulyIssueListView } from "@/components/HulyIssueListView";
import { HulyIssueDetailPanel } from "@/components/HulyIssueDetailPanel";
import { ProjectBoardView } from "@/components/ProjectBoardView";
import { BackupStatusPanel } from "@/components/BackupStatusPanel";
import type { BackupStatusResponse, ProjectGitHubRepo, TaskGitHubPr } from "@/lib/githubApi";
import type { TaskRow } from "@/hooks/useTasks";

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: { id: "u-admin", email: "admin@youthnic.shop" },
    isAdminOrMD: true,
    managedDepartments: [],
  }),
}));

const SAMPLE_REPO: ProjectGitHubRepo = {
  id: "repo-1",
  organization_id: "org-1",
  project_id: "proj-1",
  github_account_id: null,
  repo_owner: "pawanshukla500",
  repo_name: "tasflow-pro",
  repo_full_name: "pawanshukla500/tasflow-pro",
  default_branch: "main",
  webhook_id: 123,
  sync_enabled: true,
  last_synced_at: "2027-01-01T14:00:00Z",
  last_sync_status: "ok",
  last_sync_error: null,
  created_by: "u-admin",
  created_at: "2027-01-01T10:00:00Z",
  updated_at: "2027-01-01T14:00:00Z",
};

const SAMPLE_PRS: TaskGitHubPr[] = [
  {
    id: "link-open",
    organization_id: "org-1",
    project_id: "proj-1",
    task_id: "task-1",
    repo_id: "repo-1",
    repo_full_name: "pawanshukla500/tasflow-pro",
    pr_number: 129,
    pr_title: "feat(github): OPS-101 PR links & daily verified backups",
    pr_url: "https://github.com/pawanshukla500/tasflow-pro/pull/129",
    pr_state: "open",
    head_branch: "feat/github-prs-and-daily-backups",
    base_branch: "main",
    author_login: "pawanshukla500",
    author_avatar_url: null,
    matched_by: "title",
    matched_token: "OPS-101",
    additions: 412,
    deletions: 28,
    changed_files: 11,
    merged_at: null,
    closed_at: null,
    github_updated_at: "2027-01-01T14:00:00Z",
    created_at: "2027-01-01T13:00:00Z",
    updated_at: "2027-01-01T14:00:00Z",
  },
  {
    id: "link-merged",
    organization_id: "org-1",
    project_id: "proj-1",
    task_id: "task-1",
    repo_id: "repo-1",
    repo_full_name: "pawanshukla500/tasflow-pro",
    pr_number: 128,
    pr_title: "feat: role-based MCP & smooth Kanban board",
    pr_url: "https://github.com/pawanshukla500/tasflow-pro/pull/128",
    pr_state: "merged",
    head_branch: "feat/mcp-rbac-board-dnd-overview",
    base_branch: "main",
    author_login: "pawanshukla500",
    author_avatar_url: null,
    matched_by: "branch",
    matched_token: "task-1",
    additions: 968,
    deletions: 214,
    changed_files: 18,
    merged_at: "2027-01-01T13:18:00Z",
    closed_at: "2027-01-01T13:18:00Z",
    github_updated_at: "2027-01-01T13:18:00Z",
    created_at: "2027-01-01T12:00:00Z",
    updated_at: "2027-01-01T13:18:00Z",
  },
];

const SAMPLE_TASK: TaskRow = {
  id: "task-1",
  title: "Connect GitHub PRs to TaskFlow",
  description: "Link existing and future pull requests cleanly.",
  status: "in_progress",
  priority: "urgent",
  due_date: "2027-01-05",
  start_date: "2027-01-01",
  department_id: "dept-eng",
  project_id: "proj-1",
  created_by: "u-admin",
  creator_name: "Pawan Shukla",
  completed_at: null,
  created_at: "2027-01-01T08:00:00Z",
  updated_at: "2027-01-01T14:00:00Z",
  assignees: [{ user_id: "u-dev", name: "Meera Nair" }],
};

function wrap(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
}

describe("GitHub PR UI & Daily Backup Panel", () => {
  it("renders the exact user-provided GitHub Octocat SVG icon", () => {
    const { container } = render(<GitHubMarkIcon />);
    const svg = container.querySelector("svg");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 21 20");
    expect(container.querySelector("path")?.getAttribute("d")).toContain("M10.5 0C16.025 0");
  });

  it("maps the GitHub icon and live PR status summary against a project", () => {
    render(
      <ProjectGitHubSummaryPill
        repos={[SAMPLE_REPO]}
        prStats={{ open: 1, draft: 0, merged: 1, closed: 0, total: 2 }}
      />,
    );
    expect(screen.getByTestId("project-github-summary")).toHaveTextContent("tasflow-pro");
    expect(screen.getByText("1 open")).toBeInTheDocument();
    expect(screen.getByText("1 merged")).toBeInTheDocument();
  });

  it("opens clickable PR popover from TaskGitHubPrBadge listing multiple PRs, statuses, and direct GitHub links", () => {
    render(<TaskGitHubPrBadge prs={SAMPLE_PRS} />);
    const trigger = screen.getByTestId("task-pr-badge-task-1");
    expect(trigger).toHaveTextContent("2 PRs");

    fireEvent.click(trigger);

    const popover = screen.getByTestId("task-pr-popover");
    expect(popover).toHaveTextContent("Linked Pull Requests");
    expect(popover).toHaveTextContent("pawanshukla500/tasflow-pro#129");
    expect(popover).toHaveTextContent("pawanshukla500/tasflow-pro#128");
    expect(popover).toHaveTextContent("Open");
    expect(popover).toHaveTextContent("Merged");

    const prLink129 = screen.getByRole("link", {
      name: /feat\(github\): OPS-101 PR links & daily verified backups/i,
    });
    expect(prLink129).toHaveAttribute("href", "https://github.com/pawanshukla500/tasflow-pro/pull/129");
  });

  it("shows clickable GitHub PR icon beside linked task in Project Issues List and Project Board View", () => {
    const prsByTaskId = new Map<string, TaskGitHubPr[]>([["task-1", SAMPLE_PRS]]);

    const { unmount } = wrap(
      <HulyIssueListView
        tasks={[SAMPLE_TASK]}
        projectIdentifier="OPS"
        prsByTaskId={prsByTaskId}
        onOpenTask={() => {}}
        onCreateTask={() => {}}
      />,
    );
    expect(screen.getByTestId("task-pr-badge-task-1")).toHaveTextContent("2 PRs");
    unmount();

    wrap(
      <ProjectBoardView
        tasks={[SAMPLE_TASK]}
        projectIdentifier="OPS"
        focusStatus={null}
        columnRefs={{ current: {} }}
        prsByTaskId={prsByTaskId}
        onCreateInStatus={() => {}}
        onOpenTask={() => {}}
        onMoveTask={async () => {}}
      />,
    );
    expect(screen.getByTestId("task-pr-badge-task-1")).toHaveTextContent("2 PRs");
  });

  it("renders linked PRs inside each task in HulyIssueDetailPanel", () => {
    wrap(
      <HulyIssueDetailPanel
        task={SAMPLE_TASK}
        projectName="Marketplace Fulfillment"
        projectIdentifier="OPS"
        linkedPrs={SAMPLE_PRS}
        readOnlyGitHub
        onClose={() => {}}
      />,
    );

    const section = screen.getByTestId("task-linked-prs-section");
    expect(section).toHaveTextContent("GitHub Pull Requests");
    expect(screen.getByTestId("task-linked-pr-item-129")).toHaveTextContent("Open");
    expect(screen.getByTestId("task-linked-pr-item-128")).toHaveTextContent("Merged");
  });

  it("renders Daily Verified Backups panel with 12:00 AM IST schedule and private bucket metadata", () => {
    const preview: BackupStatusResponse = {
      ok: true,
      schedule_cron_utc: "30 18 * * *",
      schedule_ist: "Daily at 12:00 AM IST (Asia/Kolkata)",
      latest_verified: {
        schema_version: "2.0.0",
        run_id: "run-01",
        ist_date: "2027-01-01",
        created_at: "2026-12-31T18:30:05Z",
        verified_at: "2026-12-31T18:30:19Z",
        storage_bucket: "taskflow-pro-by-vb-exports.firebasestorage.app",
        object_path: "private-backups/verified/2027-01-01/run-01/backup.json.gz",
        sha256_checksum: "a".repeat(64),
        byte_size: 42000,
        postgres_table_counts: { projects: 6, tasks: 143, task_github_prs: 4 },
        firestore_status: "exported",
        firestore_collection_counts: { tasks: 143, task_github_prs: 4 },
        previous_verified_object_path: null,
      },
      runs: [],
    };
    wrap(<BackupStatusPanel previewData={preview} />);
    const panel = screen.getByTestId("backup-status-panel");
    expect(panel).toHaveTextContent("12:00 AM IST Daily");
    expect(panel).toHaveTextContent("taskflow-pro-by-vb-exports.firebasestorage.app");
    expect(panel).toHaveTextContent("Saved Task–PR Links");
  });
});
