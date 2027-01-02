import { Component, lazy, Suspense, type ErrorInfo, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { ThemeProvider } from "@/contexts/ThemeContext";
import AppLayout from "./components/AppLayout";
import { AppLoadingScreen } from "./components/AppLoadingScreen";

class AppErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[TaskFlow Pro] Uncaught render error:", error, info.componentStack);
  }

  handleResetSession = () => {
    try {
      Object.keys(localStorage)
        .filter((k) => k.startsWith("sb-") || k.startsWith("taskflow."))
        .forEach((k) => localStorage.removeItem(k));
      sessionStorage.clear();
    } catch {
      /* ignore */
    }
    window.location.assign("/login");
  };

  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-background text-foreground p-6">
          <div className="huly-panel max-w-md w-full p-6 space-y-4">
            <h1 className="text-lg font-semibold text-foreground">TaskFlow Pro hit a snag</h1>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {this.state.error.message || "A rendering error prevented this view from displaying."}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center justify-center rounded-md bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground hover:opacity-90 cursor-pointer"
              >
                Reload page
              </button>
              <button
                type="button"
                onClick={this.handleResetSession}
                className="inline-flex items-center justify-center rounded-md border border-border bg-card px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted cursor-pointer"
              >
                Go to Sign In
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Eager: login shell (first paint for signed-out users)
import Login from "./pages/Login";

// Route-level code splitting — pages load only when navigated to
const Dashboard = lazy(() => import("./pages/Dashboard"));
const InboxPage = lazy(() => import("./pages/InboxPage"));
const MyTasks = lazy(() => import("./pages/MyTasks"));
const Board = lazy(() => import("./pages/Board"));
const CalendarPage = lazy(() => import("./pages/CalendarPage"));
const GoalsPage = lazy(() => import("./pages/GoalsPage"));
const PerformancePage = lazy(() => import("./pages/PerformancePage"));
const TeamPage = lazy(() => import("./pages/TeamPage"));
const DepartmentsPage = lazy(() => import("./pages/DepartmentsPage"));
const WorkflowsPage = lazy(() => import("./pages/WorkflowsPage"));
const ReportsPage = lazy(() => import("./pages/ReportsPage"));
const ProjectsPage = lazy(() => import("./pages/ProjectsPage"));
const ProjectDetailPage = lazy(() => import("./pages/ProjectDetailPage"));
const IntegrationsPage = lazy(() => import("./pages/IntegrationsPage"));
const SettingsPage = lazy(() => import("./pages/SettingsPage"));
const NotesPage = lazy(() => import("./pages/NotesPage"));
const McpOAuthAuthorizePage = lazy(() => import("./pages/McpOAuthAuthorizePage"));
const AboutPage = lazy(() => import("./pages/AboutPage"));
const PrivacyPolicyPage = lazy(() => import("./pages/PrivacyPolicyPage"));
const TermsOfServicePage = lazy(() => import("./pages/TermsOfServicePage"));
const Unsubscribe = lazy(() => import("./pages/Unsubscribe"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const NotFound = lazy(() => import("./pages/NotFound"));
const DevNewTaskPreview = import.meta.env.DEV
  ? lazy(() => import("./pages/DevNewTaskPreview"))
  : null;
const DevLeaderboardPreview = import.meta.env.DEV
  ? lazy(() => import("./pages/DevLeaderboardPreview"))
  : null;
const DevTaskDiscussionPreview = import.meta.env.DEV
  ? lazy(() => import("./pages/DevTaskDiscussionPreview"))
  : null;
const DevWorkspacePreview = import.meta.env.DEV
  ? lazy(() => import("./pages/DevWorkspacePreview"))
  : null;
const DevWorkloadPreview = import.meta.env.DEV
  ? lazy(() => import("./pages/DevWorkloadPreview"))
  : null;

// Notifications are not needed for first paint — load after shell
const ActivityNotifications = lazy(() => import("./components/ActivityNotifications"));
const ChatNotifications = lazy(() => import("./components/ChatNotifications"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Prefer cached data when switching routes (Board ↔ My Tasks ↔ Dashboard).
      staleTime: 60_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

function RouteFallback() {
  return <AppLoadingScreen message="Loading…" />;
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <AppLoadingScreen />;
  if (!user) {
    const dest = `${location.pathname}${location.search}`;
    const loginPath =
      dest && dest !== "/" && dest.startsWith("/") && !dest.startsWith("//")
        ? `/login?next=${encodeURIComponent(dest)}`
        : "/login";
    return <Navigate to={loginPath} replace />;
  }
  // Newly signed-in users verified to have no organization complete 1-step workspace creation on /login
  if (user.needsOrganization) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function PublicRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const [searchParams] = useSearchParams();
  if (loading) return <AppLoadingScreen message="Preparing sign in…" />;
  if (user && !user.needsOrganization) {
    const next = searchParams.get("next");
    const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
    return <Navigate to={safeNext} replace />;
  }
  return <>{children}</>;
}

function RoleRoute({ children, roles }: { children: React.ReactNode; roles: ("admin" | "manager")[] }) {
  const { user, loading, hasFullAccess, isManagerOrAbove } = useAuth();
  if (loading) return <AppLoadingScreen />;
  if (!user) return <Navigate to="/login" replace />;
  const allowed =
    (roles.includes("admin") && hasFullAccess) ||
    (roles.includes("manager") && isManagerOrAbove);
  if (!allowed) return <Navigate to="/" replace />;
  return <>{children}</>;
}

const AppRoutes = () => (
  <>
    <Suspense fallback={null}>
      <ChatNotifications />
      <ActivityNotifications />
    </Suspense>
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/privacy" element={<PrivacyPolicyPage />} />
        <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
        <Route path="/terms" element={<TermsOfServicePage />} />
        <Route path="/terms-of-service" element={<TermsOfServicePage />} />
        <Route path="/oauth/authorize" element={<McpOAuthAuthorizePage />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/unsubscribe" element={<Unsubscribe />} />
        {DevNewTaskPreview && (
          <Route path="/__dev__/new-task" element={<DevNewTaskPreview />} />
        )}
        {DevLeaderboardPreview && (
          <Route path="/__dev__/leaderboard" element={<DevLeaderboardPreview />} />
        )}
        {DevTaskDiscussionPreview && (
          <Route path="/__dev__/task-discussion" element={<DevTaskDiscussionPreview />} />
        )}
        {DevWorkspacePreview && (
          <Route path="/__dev__/workspace/*" element={<DevWorkspacePreview />} />
        )}
        {DevWorkloadPreview && (
          <Route path="/__dev__/workload" element={<DevWorkloadPreview />} />
        )}
        {import.meta.env.DEV && (
          <Route path="/__dev__/project" element={<ProjectDetailPage />} />
        )}
        <Route element={<ProtectedRoute><AppLayout /></ProtectedRoute>}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/my-tasks" element={<MyTasks />} />
          <Route path="/board" element={<Board />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/goals" element={<GoalsPage />} />
          <Route path="/performance" element={<PerformancePage />} />
          <Route path="/team" element={<RoleRoute roles={["manager"]}><TeamPage /></RoleRoute>} />
          <Route path="/departments" element={<RoleRoute roles={["admin"]}><DepartmentsPage /></RoleRoute>} />
          {/* Workflows is open to all users — RLS scopes employees to workflows they raised or are assigned a stage in */}
          <Route path="/workflows" element={<WorkflowsPage />} />
          <Route path="/reports" element={<RoleRoute roles={["manager"]}><ReportsPage /></RoleRoute>} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/:id" element={<ProjectDetailPage />} />
          <Route path="/integrations" element={<IntegrationsPage />} />
          <Route path="/notes" element={<NotesPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/list" element={<Navigate to="/my-tasks" replace />} />
          <Route path="/users" element={<RoleRoute roles={["manager"]}><TeamPage /></RoleRoute>} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  </>
);

const App = () => (
  <QueryClientProvider client={queryClient}>
    <ThemeProvider>
      <AppErrorBoundary>
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <BrowserRouter>
            <AuthProvider>
              <AppRoutes />
            </AuthProvider>
          </BrowserRouter>
        </TooltipProvider>
      </AppErrorBoundary>
    </ThemeProvider>
  </QueryClientProvider>
);

export default App;
