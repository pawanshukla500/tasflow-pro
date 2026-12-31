/**
 * Dual-sidebar navigation model adapted from Huly Platform's Workbench.svelte,
 * Applications.svelte (Primary App Rail), and Navigator.svelte (Secondary Sidebar).
 */

export type PrimaryModuleId =
  | "inbox"
  | "workspace"
  | "planner"
  | "projects"
  | "operations"
  | "organization"
  | "integrations"
  | "settings";

export interface PrimaryModuleDef {
  id: PrimaryModuleId;
  label: string;
  shortLabel: string;
  defaultPath: string;
  group: "top" | "mid" | "bottom";
  adminOnly?: boolean;
  managerUp?: boolean;
  description: string;
}

export interface SecondaryNavItemDef {
  id: string;
  label: string;
  path: string;
  adminOnly?: boolean;
  managerUp?: boolean;
  /** Optional query param key/value for exact active matching (e.g. Settings tabs, My Tasks focus) */
  matchQuery?: { key: string; value: string };
}

export const PRIMARY_MODULES: PrimaryModuleDef[] = [
  {
    id: "inbox",
    label: "Inbox",
    shortLabel: "Inbox",
    defaultPath: "/inbox",
    group: "top",
    description: "Synced emails, task updates, and team chat",
  },
  {
    id: "workspace",
    label: "Home",
    shortLabel: "Home",
    defaultPath: "/",
    group: "top",
    description: "Daily overview and quick notes",
  },
  {
    id: "projects",
    label: "Projects",
    shortLabel: "Projects",
    defaultPath: "/projects",
    group: "top",
    description: "Spaces, boards, lists, and project pipelines",
  },
  {
    id: "planner",
    label: "Planner",
    shortLabel: "Tasks",
    defaultPath: "/my-tasks",
    group: "mid",
    description: "My Tasks, Kanban Board, and Calendar",
  },
  {
    id: "operations",
    label: "Operations",
    shortLabel: "Ops",
    defaultPath: "/workflows",
    group: "mid",
    description: "Workflows, Goals, and Performance",
  },
  {
    id: "organization",
    label: "Organization",
    shortLabel: "Org",
    defaultPath: "/team",
    group: "mid",
    managerUp: true,
    description: "Team directory, departments, and reports",
  },
  {
    id: "integrations",
    label: "MCP & Integrations",
    shortLabel: "MCP",
    defaultPath: "/integrations",
    group: "mid",
    description: "ChatGPT, Claude, Grok OAuth, Coding Agent MCP, Email & Calendar",
  },
  {
    id: "settings",
    label: "Settings",
    shortLabel: "Settings",
    defaultPath: "/settings",
    group: "bottom",
    description: "Profile, notifications, and appearance",
  },
];

export interface NavAccessFlags {
  hasFullAccess: boolean;
  isManagerOrAbove: boolean;
}

export function isModuleVisible(mod: PrimaryModuleDef, access: NavAccessFlags): boolean {
  if (mod.adminOnly) return access.hasFullAccess;
  if (mod.managerUp) return access.isManagerOrAbove;
  return true;
}

export function visibleModulesForScope(access: NavAccessFlags): PrimaryModuleDef[] {
  return PRIMARY_MODULES.filter((m) => isModuleVisible(m, access));
}

/**
 * Deterministic mapping from any TaskFlow Pro route to its owning Primary Rail module
 * so the Main Sidebar and Secondary Sidebar always remain synchronized.
 */
export function resolveModuleForPath(pathname: string): PrimaryModuleId {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/inbox" || clean.startsWith("/inbox/")) return "inbox";
  if (clean === "/" || clean === "/notes" || clean.startsWith("/notes/")) return "workspace";
  if (clean === "/projects" || clean.startsWith("/projects/")) return "projects";
  if (
    clean === "/my-tasks" ||
    clean.startsWith("/my-tasks/") ||
    clean === "/board" ||
    clean.startsWith("/board/") ||
    clean === "/calendar" ||
    clean.startsWith("/calendar/") ||
    clean === "/list"
  ) {
    return "planner";
  }
  if (
    clean === "/workflows" ||
    clean.startsWith("/workflows/") ||
    clean === "/goals" ||
    clean.startsWith("/goals/") ||
    clean === "/performance" ||
    clean.startsWith("/performance/")
  ) {
    return "operations";
  }
  if (
    clean === "/team" ||
    clean.startsWith("/team/") ||
    clean === "/users" ||
    clean === "/departments" ||
    clean.startsWith("/departments/") ||
    clean === "/reports" ||
    clean.startsWith("/reports/")
  ) {
    return "organization";
  }
  if (clean === "/integrations" || clean.startsWith("/integrations/")) return "integrations";
  if (clean === "/settings" || clean.startsWith("/settings/")) return "settings";
  return "workspace";
}

export function isFullBleedRoute(pathname: string): boolean {
  const clean = pathname.replace(/\/+$/, "") || "/";
  return (
    clean === "/inbox" ||
    clean.startsWith("/inbox/") ||
    /^\/projects\/[^/]+$/.test(clean) ||
    clean === "/board"
  );
}
