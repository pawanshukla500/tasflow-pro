import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/contexts/ThemeContext";
import { WorkspaceNavProvider, useWorkspaceNav } from "@/contexts/WorkspaceNavContext";
import { PrimaryAppRail } from "@/components/PrimaryAppRail";
import { SecondarySidebar } from "@/components/SecondarySidebar";
import InboxPage from "@/pages/InboxPage";
import { createLocalPreviewGmailAccount } from "@/lib/emailIntegration";

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: {
      id: "u1",
      email: "pawan@youthnic.shop",
      profile: { name: "Pawan Shukla", avatar_url: null, position: "Lead" },
      organization: { id: "org1", name: "Youthnic", slug: "youthnic" },
      roles: ["admin"],
      managedDepartments: [],
      departmentName: "Operations",
    },
    signOut: vi.fn(),
    isAdminOrMD: true,
    isManagerOrAbove: true,
    accessScope: {
      tier: "org",
      hasFullAccess: true,
      isManager: false,
      isHR: false,
      canCreateTasks: true,
      canViewDeptPerformance: true,
      departmentIds: null,
    },
  }),
}));

vi.mock("@/hooks/useProjects", () => ({
  useProjects: () => ({
    projects: [
      { id: "p1", name: "Launch 2026", icon: "🚀", color: "#205DC2", status: "active" },
    ],
    loading: false,
  }),
}));

vi.mock("@/hooks/useInAppNotifications", () => ({
  useInAppNotifications: () => ({
    notifications: [
      {
        id: "notif-1",
        notification_type: "task_assigned",
        title: "Assigned: Review Q1 vendor contracts",
        body: "Meera assigned you a high-priority task due Friday.",
        action_url: "/my-tasks?task=t1",
        read_at: null,
        created_at: new Date().toISOString(),
        metadata: null,
      },
    ],
    unreadCount: 1,
    loading: false,
    markRead: vi.fn(),
    markAllRead: vi.fn(),
    refetch: vi.fn(),
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        order: () => {
          const err = { data: null, error: { code: "PGRST205", message: "Could not find the table in schema cache" } };
          const p = Promise.resolve(err);
          return Object.assign(p, { limit: () => Promise.resolve(err) });
        },
      }),
    }),
    channel: () => ({
      on: () => ({ subscribe: () => ({}) }),
    }),
    removeChannel: vi.fn(),
  },
}));

function TestWorkbench() {
  const { secondaryOpen } = useWorkspaceNav();
  return (
    <div className="flex h-screen">
      <PrimaryAppRail />
      {secondaryOpen && <SecondarySidebar />}
      <div className="flex-1 flex flex-col">
        <Routes>
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/projects" element={<div data-testid="projects-route">Projects Page</div>} />
        </Routes>
      </div>
    </div>
  );
}

describe("Huly dual-sidebar and unified Inbox integration", () => {
  beforeEach(() => {
    localStorage.clear();
    createLocalPreviewGmailAccount("ops@youthnic.shop", "u1", "Ops Desk");
  });

  it("synchronizes PrimaryAppRail with SecondarySidebar, toggles via active re-click, and displays synced emails", async () => {
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <ThemeProvider>
          <TooltipProvider>
            <MemoryRouter initialEntries={["/inbox"]}>
              <WorkspaceNavProvider
                onNewTask={vi.fn()}
                onSearch={vi.fn()}
                onConnectEmail={vi.fn()}
              >
                <TestWorkbench />
              </WorkspaceNavProvider>
            </MemoryRouter>
          </TooltipProvider>
        </ThemeProvider>
      </QueryClientProvider>,
    );

    // Primary rail and synchronized Inbox secondary sidebar are visible
    expect(screen.getByTestId("primary-app-rail")).toBeInTheDocument();
    expect(screen.getByTestId("secondary-sidebar")).toBeInTheDocument();
    expect(screen.getByTestId("rail-inbox-dot")).toBeInTheDocument();

    // Chronological feed shows both activity notification and synced email; clicking the email opens the reader pane
    const emailTitle = await screen.findByText(/Q1 Operations Review: Revised SLA targets/i);
    expect(emailTitle).toBeInTheDocument();
    fireEvent.click(emailTitle);
    expect(await screen.findByTestId("email-message-reader")).toBeInTheDocument();
    expect(screen.getAllByText("ops@youthnic.shop").length).toBeGreaterThanOrEqual(1);

    // Re-clicking active Inbox rail icon collapses the secondary sidebar (Huly pattern)
    fireEvent.click(screen.getByTestId("rail-item-inbox"));
    await waitFor(() => {
      expect(screen.queryByTestId("secondary-sidebar")).not.toBeInTheDocument();
    });

    // Clicking Projects rail icon opens Projects route AND expands synchronized secondary sidebar
    fireEvent.click(screen.getByTestId("rail-item-projects"));
    expect(await screen.findByTestId("projects-route")).toBeInTheDocument();
    expect(screen.getByTestId("secondary-sidebar")).toBeInTheDocument();
    expect(screen.getByText("All Projects")).toBeInTheDocument();
    expect(screen.getByText("Launch 2026")).toBeInTheDocument();
  }, 15_000);
});
