/**
 * DEV-only localhost workbench preview (no login required, and automatically uses
 * live Supabase org data when signed in via /login).
 *
 * Showcases the full Huly Platform adaptation on http://localhost:8080/__dev__/workspace:
 *  - Exact Huly self-hosted IBM Plex Sans/Mono typography & Light/Obsidian themes
 *  - Synchronized Primary App Rail + Secondary Sidebar
 *  - P0 / P1 / P2 / P3 segregated Projects directory
 *  - Huly Project Overview & Working Now stream
 *  - Huly Tracker Issues List + Kanban Board + 2-Column Issue Detail Panel
 *  - Unified Inbox (Synced Emails + Activity + Team Chat) with dark-mode email reader
 *  - MCP OAuth 2.1 (ChatGPT, Claude, Grok) + Coding Agents (Bearer Token) Hub
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { WorkspaceNavProvider, useWorkspaceNav } from "@/contexts/WorkspaceNavContext";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { useProjects } from "@/hooks/useProjects";
import { useTasks, type TaskRow } from "@/hooks/useTasks";
import { PrimaryAppRail } from "@/components/PrimaryAppRail";
import { SecondarySidebar } from "@/components/SecondarySidebar";
import { ConnectEmailAccountDialog } from "@/components/ConnectEmailAccountDialog";
import { EmailIntegrationsHub } from "@/components/EmailIntegrationsHub";
import { EmailReportPreview } from "@/components/EmailReportPreview";
import { McpTokensPanel } from "@/components/McpTokensPanel";
import { BackupStatusPanel } from "@/components/BackupStatusPanel";
import { GitHubMarkIcon, ProjectGitHubSummaryPill } from "@/components/github/GitHubIcons";
import { ProjectGitHubDialog } from "@/components/github/ProjectGitHubDialog";
import { summarizePrStates } from "@/hooks/useGitHubPrs";
import type { BackupStatusResponse, ProjectGitHubRepo, TaskGitHubPr } from "@/lib/githubApi";
import { ProjectOverviewTab } from "@/components/ProjectOverviewTab";
import { DirectorOverviewSection } from "@/components/DirectorOverviewSection";
import { ProjectMcpPopover } from "@/components/ProjectMcpPopover";
import { DeleteProjectDialog } from "@/components/DeleteProjectDialog";
import { HulyIssueListView } from "@/components/HulyIssueListView";
import { HulyIssueDetailPanel } from "@/components/HulyIssueDetailPanel";
import { ProjectBoardView } from "@/components/ProjectBoardView";
import { HulyTeamPlanner } from "@/components/HulyTeamPlanner";
import { RightInboxDrawer, type RightInboxItem } from "@/components/RightInboxDrawer";
import {
  HulyPriorityIcon,
  ProjectGlyph,
  ProjectHealthBadge,
  ProjectLifecycleBadge,
  ProjectLifecycleIcon,
  ProjectTierBadge,
} from "@/components/HulyIcons";
import CreateTaskModal from "@/components/CreateTaskModal";
import ImportTasksModal from "@/components/ImportTasksModal";
import SearchOverlay from "@/components/SearchOverlay";
import InboxPage from "@/pages/InboxPage";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  BarChart3,
  Bot,
  Building2,
  CalendarClock,
  Clock,
  Compass,
  Database,
  FileSpreadsheet,
  FolderKanban,
  Inbox,
  LayoutGrid,
  ListTodo,
  Mail,
  Menu,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import {
  deriveProjectIdentifier,
  groupProjectsByTier,
  LIFECYCLE_META,
  normalizeProjectLifecycleStatus,
  normalizeProjectTier,
  PROJECT_LIFECYCLE_STATUSES,
  PROJECT_PRIORITY_TIERS,
  TIER_META,
  type ProjectLifecycleStatus,
  type ProjectPriorityTier,
} from "@/lib/hulyTracker";
import { getWorkWeekDates, type WorkSlot } from "@/lib/timeBlocking";
import { todayIST } from "@/lib/time";
import type { ProjectRow } from "@/lib/projects";
import type { ProjectPipelineStatus } from "@/lib/projectPipeline";
import type { PrimaryModuleId } from "@/lib/workspaceNav";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

type PreviewSurface =
  | "director"
  | "projects"
  | "overview"
  | "issues"
  | "board"
  | "planner"
  | "team"
  | "inbox"
  | "integrations"
  | "backups"
  | "reports";

const SEED_DEPARTMENTS = [
  { id: "dept-ops", name: "Operations & Logistics", color: "#3364E2", head_id: "u-meera" },
  { id: "dept-fin", name: "Finance & Accounts", color: "#05A05C", head_id: "u-arjun" },
  { id: "dept-eng", name: "Product & Engineering", color: "#7C3AED", head_id: "u-pawan" },
  { id: "dept-creative", name: "Creative Studio", color: "#FF9838", head_id: "u-riya" },
  { id: "dept-hr", name: "People & HR", color: "#0D9488", head_id: "u-kavya" },
];

const SEED_PROFILES = [
  { id: "u-pawan", name: "Pawan Shukla", email: "pawan@youthnic.shop", position: "Managing Director", role: "Managing Director", department: "Product & Engineering", mobile: "+91 98100 11223", score: 94, performance_score: 94, department_id: "dept-eng" },
  { id: "u-meera", name: "Meera Nair", email: "meera.nair@youthnic.shop", position: "Operations Lead", role: "Dept Manager", department: "Operations & Logistics", mobile: "+91 98201 44556", score: 89, performance_score: 89, department_id: "dept-ops" },
  { id: "u-arjun", name: "Arjun Kulkarni", email: "arjun@youthnic.shop", position: "Finance Controller", role: "Dept Manager", department: "Finance & Accounts", mobile: "+91 98302 77889", score: 84, performance_score: 84, department_id: "dept-fin" },
  { id: "u-riya", name: "Riya Sharma", email: "riya.sharma@youthnic.shop", position: "Studio Manager", role: "Dept Manager", department: "Creative Studio", mobile: "+91 98403 33445", score: 91, performance_score: 91, department_id: "dept-creative" },
  { id: "u-kavya", name: "Kavya Menon", email: "kavya@youthnic.shop", position: "People & HR Lead", role: "HR", department: "People & HR", mobile: "+91 98504 55667", score: 92, performance_score: 92, department_id: "dept-hr" },
];

function buildSeedWorkSlots(): WorkSlot[] {
  const week = getWorkWeekDates(todayIST());
  const d0 = week[0];
  const d1 = week[1];
  const d2 = week[2];
  const d3 = week[3];
  return [
    {
      id: "ws-1",
      taskId: "t-101",
      title: "Enforce 24h Myntra dispatch cut-off alerts",
      projectKey: "OPS",
      priority: "P0",
      assigneeId: "u-meera",
      assigneeName: "Meera Nair",
      date: d0,
      startHour: 10,
      durationHours: 2,
      done: false,
    },
    {
      id: "ws-2",
      taskId: "t-201",
      title: "Ship OAuth 2.1 + PKCE S256 MCP server",
      projectKey: "TFP",
      priority: "P0",
      assigneeId: "u-pawan",
      assigneeName: "Pawan Shukla",
      date: d1,
      startHour: 11,
      durationHours: 2,
      done: false,
    },
    {
      id: "ws-3",
      taskId: "t-103",
      title: "Review Ajio barcode scanner exception logs",
      projectKey: "OPS",
      priority: "P1",
      assigneeId: "u-pawan",
      assigneeName: "Pawan Shukla",
      date: d2,
      startHour: 14,
      durationHours: 1.5,
      done: false,
    },
    {
      id: "ws-4",
      taskId: "t-104",
      title: "Automate weekly reverse-pickup return digest",
      projectKey: "OPS",
      priority: "P2",
      assigneeId: "u-riya",
      assigneeName: "Riya Sharma",
      date: d3,
      startHour: 10,
      durationHours: 1.5,
      done: false,
    },
    {
      id: "ws-5",
      taskId: "t-102",
      title: "Finalize vendor packaging compliance sign-off",
      projectKey: "OPS",
      priority: "P0",
      assigneeId: "u-arjun",
      assigneeName: "Arjun Kulkarni",
      date: d1,
      startHour: 15,
      durationHours: 1.5,
      done: false,
    },
  ];
}

const SEED_PROJECTS: ProjectRow[] = [
  {
    id: "proj-p0-fulfillment",
    organization_id: "org-youthnic",
    department_id: "dept-ops",
    name: "Marketplace Fulfillment SLA",
    identifier: "OPS",
    priority_tier: "P0",
    lifecycle_status: "working",
    health_status: "at_risk",
    description:
      "Guarantee sub-24h dispatch turnaround across Myntra, Ajio, and Flipkart warehouses with automated exception alerts.",
    icon: "rocket",
    color: "#F6684B",
    status: "active",
    default_view: "board",
    flow_mode: "sequential",
    start_date: "2026-12-01",
    due_date: "2027-01-31",
    budget_amount: 450000,
    budget_currency: "INR",
    allocated_hours: 180,
    created_by: "u-pawan",
    created_at: "2026-12-01T08:00:00Z",
    updated_at: "2026-12-31T08:00:00Z",
  },
  {
    id: "proj-p0-settlement",
    organization_id: "org-youthnic",
    department_id: "dept-fin",
    name: "Payment Reconciliation Engine",
    identifier: "FIN",
    priority_tier: "P0",
    lifecycle_status: "working",
    health_status: "on_track",
    description: "Zero-leakage marketplace settlement reconciliation and GST invoice matching.",
    icon: "zap",
    color: "#E9403D",
    status: "active",
    default_view: "board",
    flow_mode: "parallel",
    start_date: "2026-11-15",
    due_date: "2027-01-20",
    budget_amount: 320000,
    budget_currency: "INR",
    allocated_hours: 120,
    created_by: "u-pawan",
    created_at: "2026-11-15T08:00:00Z",
    updated_at: "2026-12-30T08:00:00Z",
  },
  {
    id: "proj-p1-taskflow",
    organization_id: "org-youthnic",
    department_id: "dept-eng",
    name: "TaskFlow Huly Workbench & MCP",
    identifier: "TFP",
    priority_tier: "P1",
    lifecycle_status: "working",
    health_status: "on_track",
    description:
      "Huly-grade project tracker, P0 to P3 segregation, unified email inbox, and OAuth 2.1 MCP connectors for ChatGPT, Claude, Grok & coding agents.",
    icon: "target",
    color: "#3364E2",
    status: "active",
    default_view: "board",
    flow_mode: "parallel",
    start_date: "2026-12-10",
    due_date: "2027-02-15",
    budget_amount: 250000,
    budget_currency: "INR",
    allocated_hours: 160,
    created_by: "u-pawan",
    created_at: "2026-12-10T08:00:00Z",
    updated_at: "2026-12-31T08:00:00Z",
  },
  {
    id: "proj-p1-catalog",
    organization_id: "org-youthnic",
    department_id: "dept-creative",
    name: "Spring '27 Catalog & Studio Ops",
    identifier: "CAT",
    priority_tier: "P1",
    lifecycle_status: "created",
    health_status: "on_track",
    description: "End-to-end shoot scheduling, SKU tagging, and marketplace listing pipeline.",
    icon: "chart",
    color: "#FF9838",
    status: "active",
    default_view: "board",
    flow_mode: "sequential",
    start_date: "2026-12-18",
    due_date: "2027-02-28",
    budget_amount: 180000,
    budget_currency: "INR",
    allocated_hours: 96,
    created_by: "u-riya",
    created_at: "2026-12-18T08:00:00Z",
    updated_at: "2026-12-29T08:00:00Z",
  },
  {
    id: "proj-p2-whatsapp",
    organization_id: "org-youthnic",
    department_id: "dept-ops",
    name: "WhatsApp Kapso & KwikEngage Digests",
    identifier: "MSG",
    priority_tier: "P2",
    lifecycle_status: "completed",
    health_status: "completed",
    description: "Automated 9:30 AM IST daily briefs and one-tap task completion webhooks.",
    icon: "package",
    color: "#05A05C",
    status: "active",
    default_view: "list",
    flow_mode: "parallel",
    start_date: "2026-11-01",
    due_date: "2027-03-10",
    budget_amount: 95000,
    budget_currency: "INR",
    allocated_hours: 60,
    created_by: "u-pawan",
    created_at: "2026-11-01T08:00:00Z",
    updated_at: "2026-12-28T08:00:00Z",
  },
  {
    id: "proj-p3-wiki",
    organization_id: "org-youthnic",
    department_id: "dept-hr",
    name: "SOP Playbooks & Onboarding Wiki",
    identifier: "SOP",
    priority_tier: "P3",
    lifecycle_status: "created",
    health_status: "on_track",
    description: "Department handbooks, QA checklists, and new-hire ramp templates.",
    icon: "compass",
    color: "#64748B",
    status: "active",
    default_view: "board",
    flow_mode: "parallel",
    start_date: "2026-12-20",
    due_date: "2027-04-01",
    budget_amount: null,
    budget_currency: "INR",
    allocated_hours: 40,
    created_by: "u-meera",
    created_at: "2026-12-20T08:00:00Z",
    updated_at: "2026-12-27T08:00:00Z",
  },
];

const SEED_SECTIONS: Record<string, { id: string; title: string; description: string }[]> = {
  "proj-p0-fulfillment": [
    { id: "sec-sla", title: "Dispatch SLA Engine", description: "Automated carrier handoff & breach alerts" },
    { id: "sec-vendor", title: "Vendor Compliance", description: "Packaging sign-off & QC audit gates" },
    { id: "sec-returns", title: "Returns Triage", description: "Reverse-logistics root cause classification" },
  ],
  "proj-p1-taskflow": [
    { id: "sec-huly-ui", title: "Huly Workbench & Typography", description: "Self-hosted IBM Plex and P0 to P3 tracker" },
    { id: "sec-mcp", title: "MCP OAuth 2.1 & Coding Agents", description: "ChatGPT, Claude, Grok + Cursor/Antigravity" },
  ],
};

const SEED_TASKS: TaskRow[] = [
  {
    id: "t-101",
    title: "Enforce 24h Myntra dispatch cut-off alerts on delayed manifests",
    description: "Wire webhook threshold checks so warehouse leads receive P0 escalation 4 hours before SLA breach.",
    status: "in_progress",
    priority: "urgent",
    due_date: "2027-01-02",
    start_date: "2026-12-28",
    department_id: "dept-ops",
    project_id: "proj-p0-fulfillment",
    section_id: "sec-sla",
    section_name: "Dispatch SLA Engine",
    estimated_hours: 8,
    logged_hours: 5.5,
    created_by: "u-pawan",
    creator_name: "Pawan Shukla",
    completed_at: null,
    created_at: "2026-12-28T09:00:00Z",
    updated_at: "2026-12-31T08:00:00Z",
    assignees: [{ user_id: "u-meera", name: "Meera Nair" }],
  },
  {
    id: "t-102",
    title: "Finalize vendor packaging compliance checklist & warehouse sign-off",
    description: "Blocked awaiting updated carton barcode spec from fulfillment partner.",
    status: "blocked",
    priority: "urgent",
    due_date: "2026-12-30",
    start_date: "2026-12-24",
    department_id: "dept-ops",
    project_id: "proj-p0-fulfillment",
    section_id: "sec-vendor",
    section_name: "Vendor Compliance",
    estimated_hours: 6,
    logged_hours: 4,
    blocked_by: ["t-101"],
    created_by: "u-pawan",
    creator_name: "Pawan Shukla",
    completed_at: null,
    created_at: "2026-12-24T09:00:00Z",
    updated_at: "2026-12-31T07:00:00Z",
    assignees: [{ user_id: "u-arjun", name: "Arjun Kulkarni" }],
  },
  {
    id: "t-103",
    title: "Review Ajio barcode scanner exception logs for Dec peak",
    description: "Verify scan failure rate dropped below 0.3% after label stock replacement.",
    status: "pending_review",
    priority: "high",
    due_date: "2027-01-03",
    start_date: "2026-12-29",
    department_id: "dept-ops",
    project_id: "proj-p0-fulfillment",
    section_id: "sec-sla",
    section_name: "Dispatch SLA Engine",
    estimated_hours: 4,
    logged_hours: 3.5,
    created_by: "u-meera",
    creator_name: "Meera Nair",
    completed_at: null,
    created_at: "2026-12-29T09:00:00Z",
    updated_at: "2026-12-31T06:00:00Z",
    assignees: [{ user_id: "u-pawan", name: "Pawan Shukla" }],
  },
  {
    id: "t-104",
    title: "Automate weekly reverse-pickup return rate digest to ops leads",
    description: "Include SKU-level defect codes and courier SLA breakdowns.",
    status: "todo",
    priority: "medium",
    due_date: "2027-01-08",
    start_date: null,
    department_id: "dept-ops",
    project_id: "proj-p0-fulfillment",
    section_id: "sec-returns",
    section_name: "Returns Triage",
    estimated_hours: 5,
    logged_hours: 0,
    created_by: "u-meera",
    creator_name: "Meera Nair",
    completed_at: null,
    created_at: "2026-12-27T09:00:00Z",
    updated_at: "2026-12-30T09:00:00Z",
    assignees: [{ user_id: "u-riya", name: "Riya Sharma" }],
  },
  {
    id: "t-105",
    title: "Archive legacy CSV manifest exporter after API cutover",
    description: "Clean up old export scripts once all 3 hubs confirm API sync.",
    status: "todo",
    priority: "low",
    due_date: "2027-01-18",
    start_date: null,
    department_id: "dept-ops",
    project_id: "proj-p0-fulfillment",
    section_id: "sec-returns",
    section_name: "Returns Triage",
    estimated_hours: 2,
    logged_hours: 0,
    created_by: "u-pawan",
    completed_at: null,
    created_at: "2026-12-26T09:00:00Z",
    updated_at: "2026-12-29T09:00:00Z",
    assignees: [{ user_id: "u-arjun", name: "Arjun Kulkarni" }],
  },
  {
    id: "t-106",
    title: "Calibrate SLA breach thresholds across East & West warehouses",
    description: "Completed calibration with live telemetry baseline.",
    status: "done",
    priority: "high",
    due_date: "2026-12-28",
    start_date: "2026-12-22",
    department_id: "dept-ops",
    project_id: "proj-p0-fulfillment",
    section_id: "sec-sla",
    section_name: "Dispatch SLA Engine",
    estimated_hours: 6,
    logged_hours: 6,
    created_by: "u-meera",
    completed_at: "2026-12-28T14:00:00Z",
    created_at: "2026-12-22T09:00:00Z",
    updated_at: "2026-12-28T14:00:00Z",
    assignees: [{ user_id: "u-meera", name: "Meera Nair" }],
  },
  {
    id: "t-201",
    title: "Ship OAuth 2.1 + PKCE S256 MCP server for ChatGPT, Claude & Grok",
    description: "Expose RFC 9728 / RFC 8414 discovery + Dynamic Client Registration alongside PAT auth for coding agents.",
    status: "in_progress",
    priority: "urgent",
    due_date: "2027-01-04",
    start_date: "2026-12-30",
    department_id: "dept-eng",
    project_id: "proj-p1-taskflow",
    section_id: "sec-mcp",
    section_name: "MCP OAuth 2.1 & Coding Agents",
    estimated_hours: 10,
    logged_hours: 7,
    created_by: "u-pawan",
    completed_at: null,
    created_at: "2026-12-30T09:00:00Z",
    updated_at: "2026-12-31T08:00:00Z",
    assignees: [{ user_id: "u-pawan", name: "Pawan Shukla" }],
  },
  {
    id: "t-202",
    title: "Self-host Huly IBM Plex Sans & Mono WOFF2 fontography across workbench",
    description: "Replace delayed Google Fonts stylesheet with zero-FOUT self-hosted WOFF2 weights and Huly alpha hierarchy.",
    status: "done",
    priority: "high",
    due_date: "2026-12-31",
    start_date: "2026-12-31",
    department_id: "dept-eng",
    project_id: "proj-p1-taskflow",
    section_id: "sec-huly-ui",
    section_name: "Huly Workbench & Typography",
    estimated_hours: 4,
    logged_hours: 4,
    created_by: "u-pawan",
    completed_at: "2026-12-31T08:45:00Z",
    created_at: "2026-12-31T06:00:00Z",
    updated_at: "2026-12-31T08:45:00Z",
    assignees: [{ user_id: "u-pawan", name: "Pawan Shukla" }],
  },
];

const SEED_GITHUB_REPOS: ProjectGitHubRepo[] = [
  {
    id: "repo-ops-1",
    organization_id: "org-youthnic",
    project_id: "proj-p0-fulfillment",
    github_account_id: null,
    repo_owner: "pawanshukla500",
    repo_name: "tasflow-pro",
    repo_full_name: "pawanshukla500/tasflow-pro",
    default_branch: "main",
    webhook_id: 991204,
    sync_enabled: true,
    last_synced_at: "2027-01-01T14:15:00Z",
    last_sync_status: "ok",
    last_sync_error: null,
    created_by: "u-pawan",
    created_at: "2026-12-28T09:00:00Z",
    updated_at: "2027-01-01T14:15:00Z",
  },
  {
    id: "repo-tfp-1",
    organization_id: "org-youthnic",
    project_id: "proj-p1-taskflow",
    github_account_id: null,
    repo_owner: "pawanshukla500",
    repo_name: "tasflow-pro",
    repo_full_name: "pawanshukla500/tasflow-pro",
    default_branch: "main",
    webhook_id: 991205,
    sync_enabled: true,
    last_synced_at: "2027-01-01T14:15:00Z",
    last_sync_status: "ok",
    last_sync_error: null,
    created_by: "u-pawan",
    created_at: "2026-12-29T09:00:00Z",
    updated_at: "2027-01-01T14:15:00Z",
  },
];

const SEED_TASK_GITHUB_PRS: TaskGitHubPr[] = [
  {
    id: "pr-link-1",
    organization_id: "org-youthnic",
    project_id: "proj-p0-fulfillment",
    task_id: "t-101",
    repo_id: "repo-ops-1",
    repo_full_name: "pawanshukla500/tasflow-pro",
    pr_number: 129,
    pr_title: "feat(github): OPS-640566 GitHub PR links, Huly indicators & daily verified backups",
    pr_url: "https://github.com/pawanshukla500/tasflow-pro/pull/129",
    pr_state: "open",
    head_branch: "feat/github-prs-and-daily-backups",
    base_branch: "main",
    author_login: "pawanshukla500",
    author_avatar_url: null,
    matched_by: "title",
    matched_token: "OPS-640566",
    additions: 1420,
    deletions: 84,
    changed_files: 22,
    merged_at: null,
    closed_at: null,
    github_updated_at: "2027-01-01T14:12:00Z",
    created_at: "2027-01-01T14:00:00Z",
    updated_at: "2027-01-01T14:12:00Z",
  },
  {
    id: "pr-link-2",
    organization_id: "org-youthnic",
    project_id: "proj-p0-fulfillment",
    task_id: "t-101",
    repo_id: "repo-ops-1",
    repo_full_name: "pawanshukla500/tasflow-pro",
    pr_number: 128,
    pr_title: "feat: role-based MCP access control, Assigned By visibility, Home Overview & smooth dnd-kit Kanban",
    pr_url: "https://github.com/pawanshukla500/tasflow-pro/pull/128",
    pr_state: "merged",
    head_branch: "feat/mcp-rbac-board-dnd-overview",
    base_branch: "main",
    author_login: "pawanshukla500",
    author_avatar_url: null,
    matched_by: "branch",
    matched_token: "t-101",
    additions: 968,
    deletions: 214,
    changed_files: 18,
    merged_at: "2027-01-01T13:18:00Z",
    closed_at: "2027-01-01T13:18:00Z",
    github_updated_at: "2027-01-01T13:18:00Z",
    created_at: "2027-01-01T12:15:00Z",
    updated_at: "2027-01-01T13:18:00Z",
  },
  {
    id: "pr-link-3",
    organization_id: "org-youthnic",
    project_id: "proj-p0-fulfillment",
    task_id: "t-103",
    repo_id: "repo-ops-1",
    repo_full_name: "pawanshukla500/tasflow-pro",
    pr_number: 126,
    pr_title: "fix(ops): barcode exception log ingestion & scanner fallback",
    pr_url: "https://github.com/pawanshukla500/tasflow-pro/pull/126",
    pr_state: "draft",
    head_branch: "fix/t-103-ajio-scanner",
    base_branch: "main",
    author_login: "pawanshukla500",
    author_avatar_url: null,
    matched_by: "description",
    matched_token: "t-103",
    additions: 145,
    deletions: 31,
    changed_files: 4,
    merged_at: null,
    closed_at: null,
    github_updated_at: "2027-01-01T10:45:00Z",
    created_at: "2027-01-01T10:00:00Z",
    updated_at: "2027-01-01T10:45:00Z",
  },
  {
    id: "pr-link-4",
    organization_id: "org-youthnic",
    project_id: "proj-p0-fulfillment",
    task_id: "t-106",
    repo_id: "repo-ops-1",
    repo_full_name: "pawanshukla500/tasflow-pro",
    pr_number: 122,
    pr_title: "chore(sla): calibrate East & West warehouse threshold telemetry",
    pr_url: "https://github.com/pawanshukla500/tasflow-pro/pull/122",
    pr_state: "merged",
    head_branch: "chore/sla-calibration",
    base_branch: "main",
    author_login: "pawanshukla500",
    author_avatar_url: null,
    matched_by: "title",
    matched_token: "t-106",
    additions: 88,
    deletions: 12,
    changed_files: 3,
    merged_at: "2026-12-28T13:55:00Z",
    closed_at: "2026-12-28T13:55:00Z",
    github_updated_at: "2026-12-28T13:55:00Z",
    created_at: "2026-12-28T12:00:00Z",
    updated_at: "2026-12-28T13:55:00Z",
  },
];

const SEED_BACKUP_STATUS: BackupStatusResponse = {
  ok: true,
  schedule_cron_utc: "30 18 * * *",
  schedule_ist: "Daily at 12:00 AM IST (Asia/Kolkata)",
  latest_verified: {
    schema_version: "2.0.0",
    run_id: "run-20270101-midnight-ist",
    ist_date: "2027-01-01",
    created_at: "2026-12-31T18:30:04Z",
    verified_at: "2026-12-31T18:30:19Z",
    storage_bucket: "taskflow-pro-by-vb-exports.firebasestorage.app",
    object_path: "private-backups/verified/2027-01-01/run-20270101-midnight-ist/backup.json.gz",
    sha256_checksum: "8e71a9c4b23f01d8a5e71234567890abcdef1234567890abcdef1234567890ab",
    byte_size: 48620,
    postgres_table_counts: {
      projects: 6,
      tasks: 143,
      project_github_repos: 2,
      task_github_prs: 4,
      profiles: 12,
    },
    firestore_status: "exported",
    firestore_collection_counts: {
      projects: 6,
      tasks: 143,
      project_github_repos: 2,
      task_github_prs: 4,
    },
    previous_verified_object_path:
      "private-backups/verified/2026-12-31/run-20261231-midnight-ist/backup.json.gz",
  },
  runs: [
    {
      id: "run-20270101-midnight-ist",
      started_at: "2026-12-31T18:30:01Z",
      finished_at: "2026-12-31T18:30:19Z",
      status: "verified",
      trigger_source: "scheduled_midnight_ist",
      ist_date: "2027-01-01",
      storage_bucket: "taskflow-pro-by-vb-exports.firebasestorage.app",
      staging_object_path: null,
      verified_object_path:
        "private-backups/verified/2027-01-01/run-20270101-midnight-ist/backup.json.gz",
      previous_verified_object_path:
        "private-backups/verified/2026-12-31/run-20261231-midnight-ist/backup.json.gz",
      sha256_checksum: "8e71a9c4b23f01d8a5e71234567890abcdef1234567890abcdef1234567890ab",
      byte_size: 48620,
      postgres_table_counts: {
        projects: 6,
        tasks: 143,
        project_github_repos: 2,
        task_github_prs: 4,
      },
      firestore_collection_counts: {
        projects: 6,
        tasks: 143,
        project_github_repos: 2,
        task_github_prs: 4,
      },
      firestore_status: "exported",
      restore_verified_at: "2027-01-01T14:20:00Z",
      restore_verification_summary: null,
      alert_sent: false,
      error_message: null,
    },
    {
      id: "run-20261231-midnight-ist",
      started_at: "2026-12-30T18:30:02Z",
      finished_at: "2026-12-30T18:30:18Z",
      status: "verified",
      trigger_source: "scheduled_midnight_ist",
      ist_date: "2026-12-31",
      storage_bucket: "taskflow-pro-by-vb-exports.firebasestorage.app",
      staging_object_path: null,
      verified_object_path:
        "private-backups/verified/2026-12-31/run-20261231-midnight-ist/backup.json.gz",
      previous_verified_object_path: null,
      sha256_checksum: "5c20d7a9e11234567890abcdef1234567890abcdef1234567890abcdef123456",
      byte_size: 46104,
      postgres_table_counts: {
        projects: 6,
        tasks: 139,
        project_github_repos: 2,
        task_github_prs: 3,
      },
      firestore_collection_counts: {
        projects: 6,
        tasks: 139,
        project_github_repos: 2,
        task_github_prs: 3,
      },
      firestore_status: "exported",
      restore_verified_at: null,
      restore_verification_summary: null,
      alert_sent: false,
      error_message: null,
    },
  ],
};

function DevWorkspaceInner({
  surface,
  setSurface,
  showNewTask,
  setShowNewTask,
  showSearch,
  setShowSearch,
  showConnectEmail,
  setShowConnectEmail,
  connectEmailPresetId,
}: {
  surface: PreviewSurface;
  setSurface: (s: PreviewSurface) => void;
  showNewTask: boolean;
  setShowNewTask: (v: boolean) => void;
  showSearch: boolean;
  setShowSearch: (v: boolean) => void;
  showConnectEmail: boolean;
  setShowConnectEmail: (v: boolean) => void;
  connectEmailPresetId: string | null;
}) {
  const { user } = useAuth();
  const { projects: liveProjects } = useProjects(false);
  const { tasks: liveTasks, updateTaskStatus, fetchTasks } = useTasks({ boundedMax: 200 });
  const { secondaryOpen, emailInbox, openConnectEmail } = useWorkspaceNav();
  const navigate = useNavigate();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [showImportExcel, setShowImportExcel] = useState(false);

  const hasLiveData = Boolean(user && liveProjects.length > 0);
  const [seedProjects, setSeedProjects] = useState<ProjectRow[]>(SEED_PROJECTS);
  const [seedTasks, setSeedTasks] = useState<TaskRow[]>(SEED_TASKS);
  const [selectedProjectId, setSelectedProjectId] = useState<string>(SEED_PROJECTS[0].id);
  const [inspectTask, setInspectTask] = useState<TaskRow | null>(null);
  const [inspectTeamMemberId, setInspectTeamMemberId] = useState<string>("u-meera");
  const [tierFilter, setTierFilter] = useState<ProjectPriorityTier | "all">("all");
  const [lifecycleFilter, setLifecycleFilter] = useState<ProjectLifecycleStatus | "all">("all");
  const [plannerMode, setPlannerMode] = useState<"time_blocking" | "team_planner">("time_blocking");
  const [rightInboxOpen, setRightInboxOpen] = useState<boolean>(surface === "board");
  const [seedWorkSlots] = useState<WorkSlot[]>(() => buildSeedWorkSlots());
  const [issuesPrioritySeed, setIssuesPrioritySeed] = useState<ProjectPriorityTier | "all">("all");
  const [deleteProjectTarget, setDeleteProjectTarget] = useState<ProjectRow | null>(null);
  const [githubDialogOpen, setGithubDialogOpen] = useState(false);
  const columnRefs = useRef<Partial<Record<ProjectPipelineStatus, HTMLElement | null>>>({});

  const seedReposByProjectId = useMemo(() => {
    const map = new Map<string, ProjectGitHubRepo[]>();
    for (const r of SEED_GITHUB_REPOS) {
      const list = map.get(r.project_id) || [];
      list.push(r);
      map.set(r.project_id, list);
    }
    return map;
  }, []);

  const seedPrsByTaskId = useMemo(() => {
    const map = new Map<string, TaskGitHubPr[]>();
    for (const pr of SEED_TASK_GITHUB_PRS) {
      const list = map.get(pr.task_id) || [];
      list.push(pr);
      map.set(pr.task_id, list);
    }
    return map;
  }, []);

  const seedPrStatsByProjectId = useMemo(() => {
    const byProject = new Map<string, TaskGitHubPr[]>();
    for (const pr of SEED_TASK_GITHUB_PRS) {
      if (!pr.project_id) continue;
      const list = byProject.get(pr.project_id) || [];
      list.push(pr);
      byProject.set(pr.project_id, list);
    }
    const out = new Map<string, ReturnType<typeof summarizePrStates>>();
    for (const [pid, list] of byProject.entries()) {
      out.set(pid, summarizePrStates(list));
    }
    return out;
  }, []);

  const previewRightInboxItems = useMemo<RightInboxItem[]>(() => {
    const now = Date.now();
    const ago = (m: number) => new Date(now - m * 60_000).toISOString();
    return [
      {
        id: "prev-act-1",
        tab: "tasks",
        actor: "Meera Nair",
        action: "mentioned you in SLA escalation checklist",
        contextLabel: "Marketplace Fulfillment",
        timestamp: ago(10),
        unread: true,
        sourceKind: "preview",
      },
      {
        id: "prev-act-2",
        tab: "tasks",
        actor: "Arjun Kulkarni",
        action: "moved OPS-102 to Blocked awaiting barcode spec",
        contextLabel: "Marketplace Fulfillment",
        timestamp: ago(24),
        unread: true,
        sourceKind: "preview",
      },
      {
        id: "prev-act-3",
        tab: "chat",
        actor: "Riya Sharma",
        action: "in #Operations @everyone Studio B shoot confirmed for Tuesday",
        contextLabel: "Spring Catalog",
        timestamp: ago(62),
        unread: false,
        sourceKind: "preview",
      },
      {
        id: "prev-act-4",
        tab: "tasks",
        actor: "Pawan Shukla",
        action: "connected Claude OAuth 2.1 MCP server",
        contextLabel: "TaskFlow Workbench",
        timestamp: ago(140),
        unread: false,
        sourceKind: "preview",
      },
    ];
  }, []);

  const projects = hasLiveData ? liveProjects : seedProjects;
  const tasks = hasLiveData ? liveTasks : seedTasks;

  const activeProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) || projects[0],
    [projects, selectedProjectId],
  );
  const activeProjectTasks = useMemo(
    () => tasks.filter((t) => t.project_id === activeProject?.id),
    [tasks, activeProject?.id],
  );
  const activeSections = SEED_SECTIONS[activeProject?.id || ""] || [];
  const sectionTitles = Object.fromEntries(activeSections.map((s) => [s.id, s.title]));

  const { loading: emailLoading, accounts: emailAccounts, connectPreviewMailbox } = emailInbox;

  useEffect(() => {
    setInspectTask(null);
    setRightInboxOpen(surface === "board");
  }, [surface]);

  useEffect(() => {
    if (!emailLoading && emailAccounts.length === 0) {
      void connectPreviewMailbox("pawan@youthnic.shop", "Pawan (Youthnic)");
    }
  }, [emailLoading, emailAccounts.length, connectPreviewMailbox]);

  const handleStatusChange = async (taskId: string, status: ProjectPipelineStatus) => {
    if (hasLiveData) {
      await updateTaskStatus(taskId, status);
      return;
    }
    setSeedTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, status } : t)));
    toast.success(`Moved issue to ${status.replace("_", " ")}`);
  };

  const handleFieldChange = async (
    taskId: string,
    patch: { title?: string; description?: string; priority?: string; due_date?: string | null },
  ) => {
    if (hasLiveData) {
      const { error } = await supabase.from("tasks").update(patch).eq("id", taskId);
      if (error) {
        toast.error(error.message || "Could not update issue");
        return;
      }
      await fetchTasks();
      setInspectTask((prev) => (prev && prev.id === taskId ? { ...prev, ...patch } : prev));
      toast.success("Issue updated");
      return;
    }
    setSeedTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...patch } : t)));
    setInspectTask((prev) => (prev && prev.id === taskId ? { ...prev, ...patch } : prev));
    toast.success("Issue updated");
  };

  const handleProjectTierChange = (projectId: string, tier: ProjectPriorityTier) => {
    setSeedProjects((prev) =>
      prev.map((p) => (p.id === projectId ? { ...p, priority_tier: tier } : p)),
    );
    toast.success(`Project tier updated to ${tier}`);
  };

  const handleProjectLifecycleChange = (projectId: string, lifecycle: ProjectLifecycleStatus) => {
    setSeedProjects((prev) =>
      prev.map((p) =>
        p.id === projectId
          ? {
              ...p,
              lifecycle_status: lifecycle,
              ...(lifecycle === "completed" ? { health_status: "completed" } : {}),
            }
          : p,
      ),
    );
    toast.success(`Project status set to ${LIFECYCLE_META[lifecycle].label}`);
  };

  const groupedProjects = useMemo(() => {
    const filtered = projects.filter((p) => {
      if (tierFilter !== "all" && normalizeProjectTier(p.priority_tier) !== tierFilter) return false;
      if (
        lifecycleFilter !== "all" &&
        normalizeProjectLifecycleStatus(p.lifecycle_status) !== lifecycleFilter
      ) {
        return false;
      }
      return true;
    });
    return groupProjectsByTier(filtered);
  }, [projects, tierFilter, lifecycleFilter]);

  const liveInspectTask = useMemo(() => {
    if (!inspectTask) return null;
    return tasks.find((t) => t.id === inspectTask.id) || inspectTask;
  }, [inspectTask, tasks]);

  const navTabs: { id: PreviewSurface; label: string; icon: typeof Inbox }[] = [
    { id: "director", label: "Director", icon: Building2 },
    { id: "projects", label: "Projects", icon: FolderKanban },
    { id: "overview", label: "Overview", icon: Compass },
    { id: "issues", label: "Issues", icon: ListTodo },
    { id: "board", label: "Board", icon: LayoutGrid },
    { id: "planner", label: "Planner", icon: CalendarClock },
    { id: "team", label: "Team", icon: Users },
    { id: "inbox", label: "Inbox", icon: Inbox },
    { id: "integrations", label: "MCP", icon: Bot },
    { id: "reports", label: "Reports", icon: BarChart3 },
  ];

  return (
    <div className="flex h-screen w-full overflow-hidden bg-rail">
      {/* Desktop / tablet rail + secondary sidebar */}
      <div className="hidden md:flex h-full shrink-0">
        <PrimaryAppRail
          dailyProgressPct={56}
          rightInboxOpen={rightInboxOpen && surface !== "inbox"}
          onToggleRightInbox={() => setRightInboxOpen((v) => !v)}
        />
        {secondaryOpen && (
          <div className="flex h-full shrink-0">
            <SecondarySidebar
              projectsOverride={projects}
              activeProjectIdOverride={surface === "overview" || surface === "issues" || surface === "board" ? activeProject?.id : null}
              activeProjectViewOverride={surface === "overview" || surface === "issues" || surface === "board" ? surface : null}
              onSelectProjectOverride={(pid, view) => {
                setSelectedProjectId(pid);
                if (view === "issues" || view === "board" || view === "overview") setSurface(view);
                else setSurface("overview");
              }}
            />
          </div>
        )}
      </div>

      {/* Mobile drawer */}
      <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <SheetContent side="left" className="p-0 w-[308px] max-w-[90vw] border-r">
          <div className="flex h-full w-full overflow-hidden bg-rail">
            <PrimaryAppRail onNavigate={() => setMobileNavOpen(false)} mobile />
            <SecondarySidebar
              onNavigate={() => setMobileNavOpen(false)}
              mobile
              projectsOverride={projects}
              activeProjectIdOverride={surface === "overview" || surface === "issues" || surface === "board" ? activeProject?.id : null}
              activeProjectViewOverride={surface === "overview" || surface === "issues" || surface === "board" ? surface : null}
              onSelectProjectOverride={(pid, view) => {
                setSelectedProjectId(pid);
                if (view === "issues" || view === "board" || view === "overview") setSurface(view);
                else setSurface("overview");
              }}
            />
          </div>
        </SheetContent>
      </Sheet>

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-background">
        {/* Localhost Workbench Switcher Bar */}
        <div className="flex items-center justify-between gap-2 px-2.5 sm:px-4 h-11 border-b bg-card/90 text-xs shrink-0 overflow-x-auto">
          <div className="flex items-center gap-2 min-w-0 shrink-0">
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden h-7 w-7 shrink-0"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </Button>
            {hasLiveData ? (
              <Badge
                variant="outline"
                className="border-success/40 bg-success/10 text-success text-[10px] gap-1 shrink-0"
              >
                <Database className="h-3 w-3" />
                Live Supabase
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="hidden sm:inline-flex border-primary/40 text-primary text-[10px] gap-1 shrink-0"
              >
                <Sparkles className="h-3 w-3" />
                Localhost Preview
              </Badge>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {navTabs.map((tab) => (
              <Button
                key={tab.id}
                size="sm"
                variant={surface === tab.id ? "default" : "ghost"}
                aria-label={tab.label}
                aria-pressed={surface === tab.id}
                data-testid={`preview-tab-${tab.id}`}
                className="h-7 px-2 text-xs whitespace-nowrap"
                onClick={() => setSurface(tab.id)}
              >
                <tab.icon className="h-3.5 w-3.5 sm:mr-1" />
                <span className="hidden sm:inline">{tab.label}</span>
              </Button>
            ))}
            <Button
              size="sm"
              variant="outline"
              className="hidden 2xl:inline-flex h-7 px-2 text-xs whitespace-nowrap"
              data-testid="preview-bulk-excel-btn"
              onClick={() => setShowImportExcel(true)}
            >
              <FileSpreadsheet className="h-3.5 w-3.5 mr-1" />
              Bulk Excel
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="hidden 2xl:inline-flex h-7 px-2 text-xs whitespace-nowrap"
              onClick={openConnectEmail}
            >
              <Mail className="h-3.5 w-3.5 mr-1" />
              Connect email
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="hidden lg:inline-flex h-7 px-2 text-xs text-muted-foreground whitespace-nowrap"
              onClick={() => navigate(user ? "/projects" : "/login")}
            >
              {user ? "Live app" : "Sign in"}
            </Button>
          </div>
        </div>

        <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {surface === "projects" && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden" data-testid="preview-projects-directory">
              <header className="huly-space-header flex-wrap py-2">
                <div className="flex items-center gap-2">
                  <FolderKanban className="h-4 w-4 text-primary" />
                  <h1 className="text-[15px] font-semibold text-foreground">Projects by priority tier (P0 to P3)</h1>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-mono-num text-muted-foreground">
                    {projects.length}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1" role="group" aria-label="Filter by project status">
                    <button
                      type="button"
                      data-testid="preview-lifecycle-all"
                      onClick={() => setLifecycleFilter("all")}
                      className={cn(
                        "rounded px-2 py-1 text-xs font-medium cursor-pointer",
                        lifecycleFilter === "all"
                          ? "bg-muted text-foreground"
                          : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                      )}
                    >
                      All statuses
                    </button>
                    {PROJECT_LIFECYCLE_STATUSES.map((st) => (
                      <button
                        key={st}
                        type="button"
                        data-testid={`preview-lifecycle-${st}`}
                        onClick={() => setLifecycleFilter(lifecycleFilter === st ? "all" : st)}
                        className={cn(
                          "inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium cursor-pointer",
                          lifecycleFilter === st
                            ? LIFECYCLE_META[st].badgeClass
                            : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                        )}
                      >
                        <ProjectLifecycleIcon status={st} className="h-3 w-3" />
                        <span>{LIFECYCLE_META[st].label}</span>
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1">
                    {(["all", ...PROJECT_PRIORITY_TIERS] as const).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setTierFilter(t)}
                        className={cn(
                          "rounded px-2 py-1 text-xs font-medium cursor-pointer",
                          tierFilter === t
                            ? "bg-primary/14 text-primary"
                            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                        )}
                      >
                        {t === "all" ? "All tiers" : t}
                      </button>
                    ))}
                  </div>
                </div>
              </header>
              <div className="flex-1 overflow-y-auto">
                {PROJECT_PRIORITY_TIERS.map((tier) => {
                  const items = groupedProjects[tier];
                  if (items.length === 0) return null;
                  const meta = TIER_META[tier];
                  return (
                    <section key={tier} data-testid={`project-tier-group-${tier}`} className="border-b border-border/50">
                      <div className="flex items-center gap-2 px-4 h-9 huly-list-subheader">
                        <HulyPriorityIcon priority={tier} />
                        <span className="text-xs font-semibold text-foreground">{meta.label}</span>
                        <span className="text-[11px] text-muted-foreground hidden sm:inline">
                          {meta.description}
                        </span>
                        <span className="font-mono-num text-[11px] text-muted-foreground ml-1">
                          {items.length}
                        </span>
                      </div>
                      {items.map((p) => {
                        const pTasks = tasks.filter((t) => t.project_id === p.id);
                        const working = pTasks.filter(
                          (t) => t.status === "in_progress" || t.status === "pending_review",
                        ).length;
                        const done = pTasks.filter((t) => t.status === "done").length;
                        const idKey = deriveProjectIdentifier(p.name, p.identifier);
                        return (
                          <div
                            key={p.id}
                            onClick={() => {
                              setSelectedProjectId(p.id);
                              setSurface("overview");
                            }}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setSelectedProjectId(p.id);
                                setSurface("overview");
                              }
                            }}
                            className="flex items-center gap-3 px-4 py-2.5 huly-list-row cursor-pointer"
                          >
                            <span
                              className="h-7 w-7 rounded-md flex items-center justify-center shrink-0 border border-border/60"
                              style={{ backgroundColor: `${p.color}18` }}
                            >
                              <ProjectGlyph icon={p.icon} color={p.color} className="h-3.5 w-3.5" />
                            </span>
                            <span className="huly-mono-key w-[44px] shrink-0">{idKey}</span>
                            <div className="min-w-0 flex-1">
                              <p className="text-[13.5px] font-medium text-foreground truncate">{p.name}</p>
                              {p.description && (
                                <p className="text-xs text-muted-foreground truncate">{p.description}</p>
                              )}
                            </div>
                            {working > 0 && (
                              <span className="hidden sm:inline-flex items-center gap-1 rounded bg-primary/10 text-primary px-1.5 py-0.5 text-[11px] shrink-0">
                                <span className="font-mono-num font-medium">{working}</span> working
                              </span>
                            )}
                            <ProjectGitHubSummaryPill
                              repos={seedReposByProjectId.get(p.id) || []}
                              prStats={seedPrStatsByProjectId.get(p.id)}
                              className="hidden sm:inline-flex"
                            />
                            <ProjectLifecycleBadge status={p.lifecycle_status} />
                            <ProjectTierBadge tier={p.priority_tier} />
                            <div className="hidden md:block">
                              <ProjectHealthBadge health={p.health_status} />
                            </div>
                            <span className="font-mono-num text-xs text-muted-foreground w-[44px] text-right shrink-0">
                              {done}/{pTasks.length}
                            </span>
                          </div>
                        );
                      })}
                    </section>
                  );
                })}
              </div>
            </div>
          )}

          {surface === "overview" && activeProject && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <header className="huly-space-header">
                <div className="flex items-center gap-2 min-w-0">
                  <ProjectGlyph icon={activeProject.icon} color={activeProject.color} className="h-4 w-4" />
                  <h1 className="text-[15px] font-semibold text-foreground truncate">{activeProject.name}</h1>
                  <ProjectTierBadge tier={activeProject.priority_tier} />
                </div>
                <div className="flex items-center gap-1.5">
                  <ProjectMcpPopover
                    project={activeProject}
                    sections={activeSections}
                    tasks={activeProjectTasks}
                    workflows={[
                      {
                        id: "wf-1",
                        title: "Q1 Fulfillment Partner SLA Sign-Off",
                        status: "active",
                        priority: "urgent",
                        current_stage_position: 2,
                      },
                    ]}
                  />
                  <Button size="sm" variant="outline" className="h-8 text-xs cursor-pointer" onClick={() => setSurface("issues")}>
                    Issues ({activeProjectTasks.length})
                  </Button>
                  <Button size="sm" variant="outline" className="h-8 text-xs cursor-pointer" onClick={() => setSurface("board")}>
                    Board
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 px-2 text-xs text-destructive hover:text-destructive cursor-pointer"
                    aria-label="Delete project permanently"
                    data-testid="preview-delete-project-btn"
                    onClick={() => setDeleteProjectTarget(activeProject)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </header>
              <ProjectOverviewTab
                project={activeProject}
                tasks={activeProjectTasks}
                sections={activeSections}
                workflows={[
                  {
                    id: "wf-1",
                    title: "Q1 Fulfillment Partner SLA Sign-Off",
                    status: "active",
                    priority: "urgent",
                    current_stage_position: 2,
                  },
                ]}
                onOpenTask={setInspectTask}
                onCreateTask={() => setShowNewTask(true)}
                onJumpToIssues={(tier) => {
                  setIssuesPrioritySeed(tier || "all");
                  setSurface("issues");
                }}
                onJumpToWorkflows={() => toast.info("Workflows view opens project multi-stage approvals")}
                onUpdateTier={(tier) => handleProjectTierChange(activeProject.id, tier)}
                onUpdateLifecycle={(lifecycle) =>
                  handleProjectLifecycleChange(activeProject.id, lifecycle)
                }
              />
            </div>
          )}

          {surface === "issues" && activeProject && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <header className="huly-space-header">
                <div className="flex items-center gap-2 min-w-0">
                  <ProjectGlyph icon={activeProject.icon} color={activeProject.color} className="h-4 w-4" />
                  <h1 className="text-[15px] font-semibold text-foreground truncate">
                    {activeProject.name} Issues
                  </h1>
                  <ProjectTierBadge tier={activeProject.priority_tier} />
                </div>
                <Button size="sm" className="h-7 text-xs" onClick={() => setShowNewTask(true)}>
                  + New issue
                </Button>
              </header>
              <HulyIssueListView
                key={issuesPrioritySeed}
                tasks={activeProjectTasks}
                projectIdentifier={deriveProjectIdentifier(activeProject.name, activeProject.identifier)}
                sectionTitles={sectionTitles}
                prsByTaskId={seedPrsByTaskId}
                initialPriorityFilter={issuesPrioritySeed}
                onOpenTask={setInspectTask}
                onCreateTask={() => setShowNewTask(true)}
                onChangeStatus={handleStatusChange}
                onChangePriority={(taskId, dbPriority) => handleFieldChange(taskId, { priority: dbPriority })}
              />
            </div>
          )}

          {surface === "board" && activeProject && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <header className="huly-space-header">
                <div className="flex items-center gap-2 min-w-0">
                  <ProjectGlyph icon={activeProject.icon} color={activeProject.color} className="h-4 w-4" />
                  <h1 className="text-[15px] font-semibold text-foreground truncate">
                    {activeProject.name} Board
                  </h1>
                  <ProjectTierBadge tier={activeProject.priority_tier} />
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs gap-1.5 cursor-pointer"
                    onClick={() => setGithubDialogOpen(true)}
                  >
                    <GitHubMarkIcon className="h-3.5 w-3.5" />
                    <span>tasflow-pro</span>
                    <span className="rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-mono-num font-semibold text-emerald-700 dark:text-emerald-300">
                      1 open
                    </span>
                  </Button>
                  <Button
                    size="sm"
                    variant={rightInboxOpen ? "secondary" : "outline"}
                    className="h-7 px-2.5 text-xs hidden xl:inline-flex"
                    data-testid="board-toggle-right-inbox"
                    onClick={() => setRightInboxOpen((v) => !v)}
                  >
                    <Inbox className="h-3.5 w-3.5 mr-1" />
                    Inbox panel
                  </Button>
                  <Button size="sm" className="h-7 text-xs" onClick={() => setShowNewTask(true)}>
                    + New issue
                  </Button>
                </div>
              </header>
              <div className="flex-1 min-h-0 flex flex-col p-4 overflow-hidden">
                <ProjectBoardView
                  tasks={activeProjectTasks}
                  projectIdentifier={deriveProjectIdentifier(activeProject.name, activeProject.identifier)}
                  focusStatus={null}
                  columnRefs={columnRefs}
                  sectionTitles={sectionTitles}
                  prsByTaskId={seedPrsByTaskId}
                  allowDragOverride={!user}
                  onCreateInStatus={() => setShowNewTask(true)}
                  onOpenTask={setInspectTask}
                  onMoveTask={handleStatusChange}
                />
              </div>
            </div>
          )}

          {surface === "planner" && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden" data-testid="preview-planner-surface">
              <header className="huly-space-header flex-wrap py-2">
                <div className="flex items-center gap-2 min-w-0">
                  <CalendarClock className="h-4 w-4 text-primary shrink-0" />
                  <h1 className="text-[15px] font-semibold text-foreground truncate">
                    Team Planner & Time-Blocking
                  </h1>
                </div>
                <div className="inline-flex items-center rounded-md border border-border bg-background/60 p-0.5">
                  <button
                    type="button"
                    data-testid="preview-planner-time-blocking"
                    onClick={() => setPlannerMode("time_blocking")}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer",
                      plannerMode === "time_blocking"
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    <span>Time-Blocking</span>
                  </button>
                  <button
                    type="button"
                    data-testid="preview-planner-team"
                    onClick={() => setPlannerMode("team_planner")}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium cursor-pointer",
                      plannerMode === "team_planner"
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Users className="h-3.5 w-3.5" />
                    <span>Team Planner</span>
                  </button>
                </div>
              </header>
              <HulyTeamPlanner
                mode={plannerMode}
                tasks={tasks}
                members={SEED_PROFILES}
                currentUserId="u-pawan"
                currentUserName="Pawan Shukla"
                previewSlots={seedWorkSlots}
                onOpenTask={setInspectTask}
              />
            </div>
          )}

          {surface === "team" && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden" data-testid="preview-team-surface">
              <header className="huly-space-header flex-wrap py-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Users className="h-4 w-4 text-primary shrink-0" />
                  <h1 className="text-[15px] font-semibold text-foreground truncate">
                    Team Directory
                  </h1>
                  <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-mono-num text-muted-foreground">
                    {SEED_PROFILES.length}
                  </span>
                </div>
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setSurface("planner")}>
                  Open Team Planner
                </Button>
              </header>
              <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
                <div className="lg:flex-1 lg:overflow-y-auto p-4 sm:p-5">
                  <div className="huly-panel overflow-x-auto">
                    <div className="min-w-[680px] divide-y divide-border/60">
                    <div className="grid grid-cols-[minmax(0,1.4fr)_136px_136px_184px_92px] gap-3 px-4 py-2 huly-list-subheader text-xs font-medium text-muted-foreground">
                      <span>Member</span>
                      <span>Role</span>
                      <span>Department</span>
                      <span>Live Workload</span>
                      <span className="text-right">Score</span>
                    </div>
                    {SEED_PROFILES.map((m) => {
                      const memberTasks = tasks.filter(
                        (t) => t.status !== "done" && t.assignees.some((a) => a.user_id === m.id),
                      );
                      const working = memberTasks.filter(
                        (t) => t.status === "in_progress" || t.status === "pending_review",
                      ).length;
                      const p0 = memberTasks.filter((t) => t.priority === "urgent" || t.priority === "critical").length;
                      const selected = inspectTeamMemberId === m.id;
                      const initials = m.name
                        .split(" ")
                        .map((p) => p[0])
                        .join("")
                        .slice(0, 2);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setInspectTeamMemberId(m.id)}
                          className={cn(
                            "w-full grid grid-cols-[minmax(0,1.4fr)_136px_136px_184px_92px] gap-3 px-4 py-2.5 text-left items-center huly-list-row cursor-pointer",
                            selected && "bg-primary/[0.07]",
                          )}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="h-8 w-8 rounded-full bg-primary/15 text-primary text-[11px] font-semibold flex items-center justify-center shrink-0">
                              {initials}
                            </span>
                            <div className="min-w-0">
                              <p className="text-[13px] font-medium text-foreground truncate">{m.name}</p>
                              <p className="text-[11px] text-muted-foreground truncate">{m.email}</p>
                            </div>
                          </div>
                          <span className="text-xs text-foreground truncate">{m.role}</span>
                          <span className="text-xs text-muted-foreground truncate">{m.department}</span>
                          <div className="flex items-center gap-1.5 text-[11px] whitespace-nowrap">
                            {p0 > 0 && (
                              <span className="rounded huly-tier-p0 border px-1.5 py-0.5 font-mono-num font-semibold whitespace-nowrap shrink-0">
                                {p0} P0
                              </span>
                            )}
                            <span className="text-primary font-mono-num whitespace-nowrap">{working} working</span>
                            <span className="text-muted-foreground font-mono-num whitespace-nowrap">{memberTasks.length} open</span>
                          </div>
                          <div className="flex items-center justify-end gap-2">
                            <div className="w-12 h-1.5 rounded-full bg-muted overflow-hidden">
                              <div className="h-full bg-success rounded-full" style={{ width: `${m.score}%` }} />
                            </div>
                            <span className="text-[11px] font-mono-num text-foreground font-medium">
                              {m.score}%
                            </span>
                          </div>
                        </button>
                      );
                    })}
                    </div>
                  </div>
                </div>

                {(() => {
                  const member = SEED_PROFILES.find((p) => p.id === inspectTeamMemberId) || SEED_PROFILES[0];
                  const memberTasks = tasks.filter(
                    (t) => t.status !== "done" && t.assignees.some((a) => a.user_id === member.id),
                  );
                  return (
                    <aside className="flex w-full lg:w-80 shrink-0 border-t lg:border-t-0 lg:border-l border-border/70 bg-card/45 flex-col p-4 space-y-4 lg:overflow-y-auto">
                      <div>
                        <p className="text-sm font-semibold text-foreground">{member.name}</p>
                        <p className="text-xs text-muted-foreground">{member.position} · {member.department}</p>
                        <p className="text-xs text-muted-foreground mt-1 font-mono-num">{member.email}</p>
                        <p className="text-xs text-muted-foreground font-mono-num">{member.mobile}</p>
                      </div>
                      <div className="border-t border-border/60 pt-3 space-y-2">
                        <p className="text-xs font-medium text-muted-foreground">
                          Assigned active issues ({memberTasks.length})
                        </p>
                        {memberTasks.length === 0 ? (
                          <p className="text-xs text-muted-foreground">No open tasks assigned.</p>
                        ) : (
                          <div className="divide-y divide-border/50 rounded-md border border-border/60 overflow-hidden">
                            {memberTasks.map((t) => (
                              <button
                                key={t.id}
                                type="button"
                                onClick={() => setInspectTask(t)}
                                className="w-full px-3 py-2 text-left text-xs text-foreground hover:bg-muted/50 flex items-center gap-2 cursor-pointer"
                              >
                                <HulyPriorityIcon priority={t.priority} />
                                <span className="truncate flex-1">{t.title}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </aside>
                  );
                })()}
              </div>
            </div>
          )}

          {surface === "inbox" && <InboxPage />}

          {surface === "integrations" && (
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-w-5xl w-full mx-auto space-y-6">
              {/* Compact Email Mailbox Summary Bar (keeps Email visibility above the fold alongside MCP OAuth) */}
              <div className="huly-panel px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Mail className="h-3.5 w-3.5 text-primary shrink-0" />
                  <span className="font-medium text-foreground">Connected email</span>
                  {emailInbox.accounts[0] ? (
                    <span className="text-muted-foreground truncate">
                      {emailInbox.accounts[0].email_address} ({emailInbox.accounts.length} mailbox
                      {emailInbox.accounts.length === 1 ? "" : "es"})
                    </span>
                  ) : (
                    <span className="text-muted-foreground">No mailbox connected yet</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      document
                        .getElementById("preview-email-hub")
                        ?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                  >
                    Email accounts
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => openConnectEmail()}
                  >
                    Connect email
                  </Button>
                </div>
              </div>

              <McpTokensPanel previewMode={!user} />

              <div id="preview-email-hub" className="border-t border-border pt-6">
                <EmailIntegrationsHub
                  emailInbox={emailInbox}
                  onOpenConnectDialog={openConnectEmail}
                />
              </div>
            </div>
          )}

          {surface === "director" && (
            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              <div className="max-w-6xl mx-auto">
                <DirectorOverviewSection
                  departments={SEED_DEPARTMENTS}
                  profiles={SEED_PROFILES}
                  tasks={tasks}
                  projects={projects}
                  today={todayIST()}
                  onOpenTask={setInspectTask}
                  onOpenProject={(pid) => {
                    setSelectedProjectId(pid);
                    setSurface("overview");
                  }}
                />
              </div>
            </div>
          )}

          {surface === "backups" && (
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-w-5xl w-full mx-auto">
              <div className="huly-panel p-5">
                <BackupStatusPanel previewData={SEED_BACKUP_STATUS} />
              </div>
            </div>
          )}

          {surface === "reports" && (
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-w-5xl w-full mx-auto">
              <EmailReportPreview />
            </div>
          )}
        </main>
      </div>

      {rightInboxOpen && surface !== "inbox" && (
        <RightInboxDrawer
          onClose={() => setRightInboxOpen(false)}
          previewItems={previewRightInboxItems}
          onOpenFullInbox={() => setSurface("inbox")}
        />
      )}

      <HulyIssueDetailPanel
        task={liveInspectTask}
        projectName={activeProject?.name}
        projectIdentifier={
          activeProject ? deriveProjectIdentifier(activeProject.name, activeProject.identifier) : "OPS"
        }
        sectionName={liveInspectTask?.section_id ? sectionTitles[liveInspectTask.section_id] : null}
        linkedPrs={liveInspectTask ? seedPrsByTaskId.get(liveInspectTask.id) : undefined}
        readOnlyGitHub={!user}
        onClose={() => setInspectTask(null)}
        onUpdateStatus={handleStatusChange}
        onUpdateFields={handleFieldChange}
      />
      {activeProject && (
        <ProjectGitHubDialog
          open={githubDialogOpen}
          onOpenChange={setGithubDialogOpen}
          projectId={activeProject.id}
          projectName={activeProject.name}
          projectIdentifier={deriveProjectIdentifier(activeProject.name, activeProject.identifier)}
          connectedRepos={seedReposByProjectId.get(activeProject.id) || []}
          prStats={seedPrStatsByProjectId.get(activeProject.id)}
          readOnly={!user}
          onChanged={() => {}}
        />
      )}

      {showNewTask && (
        <CreateTaskModal
          onClose={() => setShowNewTask(false)}
          previewUsers={SEED_PROFILES.map((p) => ({ id: p.id, name: p.name, department_id: p.department_id }))}
          previewProjects={projects.map((p) => ({ id: p.id, name: p.name, icon: p.icon, color: p.color }))}
        />
      )}
      {showImportExcel && (
        <ImportTasksModal
          onClose={() => setShowImportExcel(false)}
          previewProfiles={SEED_PROFILES}
          previewProjects={projects.map((p) => ({ id: p.id, name: p.name, status: p.status }))}
        />
      )}
      {showSearch && (
        <SearchOverlay onClose={() => setShowSearch(false)} onSelectTask={() => setShowSearch(false)} />
      )}
      <ConnectEmailAccountDialog
        open={showConnectEmail}
        onOpenChange={setShowConnectEmail}
        initialPresetId={connectEmailPresetId}
        backendMode={emailInbox.backendMode}
        onConnectGmailOAuth={emailInbox.connectGmailOAuth}
        onConnectOutlookOAuth={emailInbox.connectOutlookOAuth}
        onConnectImap={emailInbox.connectImap}
        onConnectPreviewMailbox={emailInbox.connectPreviewMailbox}
        onAfterConnect={() => emailInbox.refresh()}
      />
      <DeleteProjectDialog
        project={deleteProjectTarget}
        taskCount={
          deleteProjectTarget
            ? tasks.filter((t) => t.project_id === deleteProjectTarget.id).length
            : 0
        }
        open={Boolean(deleteProjectTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteProjectTarget(null);
        }}
        onConfirm={async ({ deleteTasks }) => {
          if (!deleteProjectTarget) return;
          const targetId = deleteProjectTarget.id;
          setSeedProjects((prev) => prev.filter((p) => p.id !== targetId));
          if (deleteTasks) {
            setSeedTasks((prev) => prev.filter((t) => t.project_id !== targetId));
          } else {
            setSeedTasks((prev) =>
              prev.map((t) => (t.project_id === targetId ? { ...t, project_id: null } : t)),
            );
          }
          toast.success(`${deleteProjectTarget.name} permanently deleted (preview)`);
          setDeleteProjectTarget(null);
          setSurface("projects");
        }}
      />
    </div>
  );
}

const VALID_SURFACES = new Set<PreviewSurface>([
  "director",
  "projects",
  "overview",
  "issues",
  "board",
  "planner",
  "team",
  "inbox",
  "integrations",
  "backups",
  "reports",
]);

export default function DevWorkspacePreview() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialSurfaceParam = searchParams.get("surface") as PreviewSurface | null;
  const [surface, setSurfaceState] = useState<PreviewSurface>(
    initialSurfaceParam && VALID_SURFACES.has(initialSurfaceParam) ? initialSurfaceParam : "projects",
  );
  const [showNewTask, setShowNewTask] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showConnectEmail, setShowConnectEmail] = useState(false);
  const [connectEmailPresetId, setConnectEmailPresetId] = useState<string | null>(null);

  const handleOpenConnectEmail = (presetId?: string) => {
    setConnectEmailPresetId(typeof presetId === "string" ? presetId : null);
    setShowConnectEmail(true);
  };

  const setSurface = (next: PreviewSurface) => {
    setSurfaceState(next);
    const params = new URLSearchParams(searchParams);
    params.set("surface", next);
    if (next === "integrations") params.set("tab", "integrations");
    else params.delete("tab");
    setSearchParams(params, { replace: true });
  };

  const handleSelectModule = (moduleId: PrimaryModuleId) => {
    if (moduleId === "inbox") setSurface("inbox");
    else if (moduleId === "integrations" || moduleId === "settings") setSurface("integrations");
    else if (moduleId === "projects") setSurface("projects");
    else if (moduleId === "planner") setSurface("planner");
    else if (moduleId === "organization") setSurface("team");
  };

  const initialModule: PrimaryModuleId =
    surface === "inbox"
      ? "inbox"
      : surface === "integrations" || surface === "reports"
        ? "integrations"
        : surface === "team"
          ? "organization"
          : surface === "board" || surface === "planner"
            ? "planner"
            : "projects";

  return (
    <WorkspaceNavProvider
      onNewTask={() => setShowNewTask(true)}
      onSearch={() => setShowSearch(true)}
      onConnectEmail={handleOpenConnectEmail}
      previewUserId="dev-preview-user"
      moduleOverride={initialModule}
      onSelectModuleOverride={handleSelectModule}
    >
      <DevWorkspaceInner
        surface={surface}
        setSurface={setSurface}
        showNewTask={showNewTask}
        setShowNewTask={setShowNewTask}
        showSearch={showSearch}
        setShowSearch={setShowSearch}
        showConnectEmail={showConnectEmail}
        setShowConnectEmail={setShowConnectEmail}
        connectEmailPresetId={connectEmailPresetId}
      />
    </WorkspaceNavProvider>
  );
}
