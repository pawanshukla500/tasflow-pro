import { useState, useEffect, useMemo } from "react";
import {
  Search,
  MoreHorizontal,
  Download,
  Plus,
  Trash2,
  Edit,
  Phone,
  KeyRound,
  Users,
  Building2,
  UserCog,
  CircleDot,
  Mail,
  CalendarClock,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuth, type AppRole } from "@/contexts/AuthContext";
import { useAccessScope } from "@/hooks/useAccessScope";
import { useTasks, type TaskRow } from "@/hooks/useTasks";
import { ScopeBanner } from "@/components/ScopeBanner";
import { HulyPriorityIcon, HulyStatusIcon } from "@/components/HulyIcons";
import EditTaskModal from "@/components/EditTaskModal";
import { taskPriorityToTier } from "@/lib/hulyTracker";
import { ROLE_OPTIONS } from "@/lib/roleLabels";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { invokeEdgeFunction } from "@/lib/edgeFunctions";
import { sendPasswordResetEmail } from "@/lib/passwordReset";
import { useToast } from "@/hooks/use-toast";
import { shouldShowInPerformanceLeaderboard } from "@/lib/performanceVisibility";
import { formatDateIST, todayIST } from "@/lib/time";
import { cn } from "@/lib/utils";

interface ProfileWithRole {
  id: string;
  name: string;
  email: string;
  mobile_no: string | null;
  position: string | null;
  department_id: string | null;
  department_name?: string;
  active: boolean;
  performance_score: number;
  created_at: string;
  roles: AppRole[];
  managed_departments: string[];
}

interface DeptOption {
  id: string;
  name: string;
}

const roleColors: Record<string, string> = {
  managing_director: "bg-primary text-primary-foreground border-transparent",
  system_admin: "bg-destructive/12 text-destructive border-destructive/20",
  department_manager: "bg-accent text-accent-foreground border-primary/20",
  employee: "bg-secondary text-secondary-foreground border-border",
  hr: "bg-warning/15 text-foreground border-warning/30",
};

const roleLabels: Record<string, string> = {
  managing_director: "Managing Director",
  system_admin: "System Admin",
  department_manager: "Dept Manager",
  employee: "Employee",
  hr: "HR",
};

const AVATAR_TONES = [
  "bg-primary/15 text-primary",
  "bg-success/15 text-success",
  "bg-warning/15 text-warning",
  "bg-accent text-accent-foreground",
  "bg-secondary text-secondary-foreground",
] as const;

function avatarTone(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash + name.charCodeAt(i) * (i + 1)) % AVATAR_TONES.length;
  }
  return AVATAR_TONES[hash];
}

function performanceBarClass(score: number) {
  if (score >= 80) return "bg-success";
  if (score >= 60) return "bg-warning";
  return "bg-destructive";
}

/**
 * Huly-inspired Team & Employee Directory (plugins/contact-resources)
 * with live Working / Open / P0 workload metrics and slide-over Member Inspector.
 */
const TeamPage = () => {
  const { accessScope, isAdminOrMD, isDeptManager, isHR, user } = useAuth();
  const { filterDepartments } = useAccessScope();
  const { tasks: allTasks, fetchTasks } = useTasks();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [members, setMembers] = useState<ProfileWithRole[]>([]);
  const [departments, setDepartments] = useState<DeptOption[]>([]);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<string>("all");
  const [searchParams, setSearchParams] = useSearchParams();
  const [showAddModal, setShowAddModal] = useState(false);
  const [editMember, setEditMember] = useState<ProfileWithRole | null>(null);
  const [inspectMember, setInspectMember] = useState<ProfileWithRole | null>(null);
  const [editingTask, setEditingTask] = useState<TaskRow | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Form state
  const [formName, setFormName] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formMobile, setFormMobile] = useState("");
  const [formPassword, setFormPassword] = useState("");
  const [formRole, setFormRole] = useState<AppRole>("employee");
  const [formDept, setFormDept] = useState<string>("");
  const [formPosition, setFormPosition] = useState("");
  const [formManagedDepts, setFormManagedDepts] = useState<string[]>([]);
  const [formLoading, setFormLoading] = useState(false);

  const fetchData = async () => {
    setLoading(true);
    const [profilesRes, rolesRes, deptsRes, deptMgrsRes] = await Promise.all([
      supabase.from("profiles").select("*"),
      supabase.from("user_roles").select("*"),
      supabase.from("departments").select("id, name"),
      supabase.from("department_managers").select("*"),
    ]);

    const depts = filterDepartments(deptsRes.data || []);
    setDepartments(depts);

    const profiles = (profilesRes.data || []).map((p) => {
      const userRoles = (rolesRes.data || []).filter((r) => r.user_id === p.id).map((r) => r.role);
      const managedDepts = (deptMgrsRes.data || [])
        .filter((d) => d.user_id === p.id)
        .map((d) => d.department_id);
      const dept = depts.find((d) => d.id === p.department_id);
      return { ...p, roles: userRoles, managed_departments: managedDepts, department_name: dept?.name };
    });

    if (!isAdminOrMD && isDeptManager) {
      const myDepts = user?.managedDepartments || [];
      setMembers(profiles.filter((p) => myDepts.includes(p.department_id || "")));
    } else {
      setMembers(profiles);
    }
    setLoading(false);
  };

  useEffect(() => {
    if (user) void fetchData();
  }, [user?.id, accessScope.tier]);

  const deptFilter = searchParams.get("dept") || "all";
  const setDeptFilter = (value: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || value === "all") next.delete("dept");
    else next.set("dept", value);
    setSearchParams(next, { replace: true });
  };

  const workloadByUser = useMemo(() => {
    const map = new Map<string, { working: number; open: number; p0: number; tasks: TaskRow[] }>();
    for (const t of allTasks) {
      if (t.status === "done") continue;
      for (const a of t.assignees) {
        const entry = map.get(a.user_id) || { working: 0, open: 0, p0: 0, tasks: [] };
        entry.open += 1;
        if (t.status === "in_progress" || t.status === "pending_review") entry.working += 1;
        if (taskPriorityToTier(t.priority) === "P0") entry.p0 += 1;
        entry.tasks.push(t);
        map.set(a.user_id, entry);
      }
    }
    return map;
  }, [allTasks]);

  const filtered = members.filter((m) => {
    if (
      search &&
      !m.name.toLowerCase().includes(search.toLowerCase()) &&
      !m.email.toLowerCase().includes(search.toLowerCase())
    ) {
      return false;
    }
    if (roleFilter !== "all" && !m.roles.includes(roleFilter as AppRole)) return false;
    if (deptFilter !== "all" && m.department_id !== deptFilter) return false;
    return true;
  });

  const kpis = [
    { label: "Total", value: filtered.length, tone: "text-foreground", icon: Users },
    {
      label: "Active",
      value: filtered.filter((m) => m.active).length,
      tone: "text-success",
      icon: CircleDot,
    },
    {
      label: "Managers",
      value: filtered.filter((m) => m.roles.includes("department_manager")).length,
      tone: "text-primary",
      icon: UserCog,
    },
    { label: "Departments", value: departments.length, tone: "text-foreground", icon: Building2 },
  ];

  const handleExportCSV = () => {
    const headers = ["Name", "Email", "Role", "Department", "Mobile", "Active"];
    const rows = filtered.map((m) => [
      m.name,
      m.email,
      m.roles.map((r) => roleLabels[r] || r).join("; "),
      m.department_name || "",
      m.mobile_no || "",
      m.active ? "Yes" : "No",
    ]);
    const csv = [headers, ...rows]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `team-members-${todayIST()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({ title: "Exported", description: `${filtered.length} members exported.` });
  };

  const resetForm = () => {
    setFormName("");
    setFormEmail("");
    setFormMobile("+91 ");
    setFormPassword("");
    setFormRole("employee");
    setFormDept("");
    setFormPosition("");
    setFormManagedDepts([]);
  };

  const handleMobileChange = (v: string) => {
    if (!v.startsWith("+91")) {
      setFormMobile("+91 " + v.replace(/^\+?91\s?/, ""));
    } else {
      setFormMobile(v);
    }
  };

  const openEdit = (m: ProfileWithRole) => {
    setEditMember(m);
    setFormName(m.name);
    setFormEmail(m.email);
    setFormMobile(m.mobile_no || "+91 ");
    setFormRole(m.roles[0] || "employee");
    setFormDept(m.department_id || "");
    setFormPosition(m.position || "");
    setFormManagedDepts(m.managed_departments);
    setFormPassword("");
  };

  const handleCreate = async () => {
    if (!formName || !formEmail || !formPassword) {
      toast({
        title: "Missing fields",
        description: "Name, email, and password are required.",
        variant: "destructive",
      });
      return;
    }
    const roleMeta = ROLE_OPTIONS.find((r) => r.value === formRole);
    if (roleMeta?.needsDepartment && !formDept) {
      toast({
        title: "Department required",
        description: "Create a department first, then assign Team Members or HOD to it.",
        variant: "destructive",
      });
      return;
    }
    if (departments.length === 0) {
      toast({
        title: "No departments yet",
        description: "Go to Departments and create one before adding team members.",
        variant: "destructive",
      });
      return;
    }
    setFormLoading(true);
    try {
      const cleanedMobile = formMobile && formMobile.trim() !== "+91" ? formMobile.trim() : null;
      const managedDepts =
        formRole === "department_manager" && formDept
          ? [formDept]
          : formRole === "department_manager"
            ? formManagedDepts
            : [];
      const createData = await invokeEdgeFunction<{
        userId?: string;
        emailSent?: boolean;
        emailSubject?: string;
        emailError?: string;
        error?: string;
      }>("create-team-member", {
        body: {
          name: formName,
          email: formEmail,
          password: formPassword,
          mobile_no: cleanedMobile,
          position: formPosition || null,
          department_id: formDept || null,
          role: formRole,
          managed_departments: managedDepts,
        },
      });
      const newUserId = createData?.userId;
      if (!newUserId) throw new Error("User creation failed");

      if (createData.emailSent) {
        toast({
          title: "User created",
          description: `Welcome email sent to ${formEmail} with Login ID and password.`,
        });
      } else {
        toast({
          title: "User created (email not sent)",
          description:
            createData.emailError ||
            "Email is not configured. User can still sign in with the password you set.",
          variant: "destructive",
        });
      }
      setShowAddModal(false);
      resetForm();
      void fetchData();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setFormLoading(false);
    }
  };

  const handleUpdate = async () => {
    if (!editMember) return;
    setFormLoading(true);
    try {
      await supabase
        .from("profiles")
        .update({
          name: formName,
          mobile_no: formMobile || null,
          position: formPosition || null,
          department_id: formDept || null,
        })
        .eq("id", editMember.id);

      const currentRole = editMember.roles[0];
      if (currentRole !== formRole) {
        await supabase.from("user_roles").update({ role: formRole }).eq("user_id", editMember.id);
      }

      await supabase.from("department_managers").delete().eq("user_id", editMember.id);
      if (formRole === "department_manager" && formManagedDepts.length > 0) {
        await supabase.from("department_managers").insert(
          formManagedDepts.map((dId) => ({ user_id: editMember.id, department_id: dId })),
        );
      }

      toast({ title: "User updated" });
      setEditMember(null);
      resetForm();
      void fetchData();
    } catch (err: any) {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    } finally {
      setFormLoading(false);
    }
  };

  const handleSendReset = async (m: ProfileWithRole) => {
    try {
      const result = await sendPasswordResetEmail(m.email);
      toast({
        title: "Reset email sent",
        description: result.messageId
          ? `Delivered to ${m.email}. Subject: "${result.subject || "Reset your TaskFlow Pro password"}"`
          : `Check ${m.email} for the reset email.`,
      });
    } catch (err: any) {
      toast({
        title: "Could not send reset",
        description: err.message,
        variant: "destructive",
      });
    }
  };

  const handleDelete = async () => {
    if (!deleteId) return;
    try {
      const { data, error } = await supabase.functions.invoke("delete-team-member", {
        body: { targetUserId: deleteId },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);
      toast({ title: "Member deleted", description: "All account data removed." });
      if (inspectMember?.id === deleteId) setInspectMember(null);
      setDeleteId(null);
      void fetchData();
    } catch (err: any) {
      toast({ title: "Delete failed", description: err.message, variant: "destructive" });
    }
  };

  const getInitials = (name: string) =>
    name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);

  const renderFormFields = (isEdit: boolean) => {
    const idPrefix = isEdit ? "edit-member" : "add-member";
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-name`} className="text-xs">Full Name *</Label>
            <Input
              id={`${idPrefix}-name`}
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="Full name"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-email`} className="text-xs">Email *</Label>
            <Input
              id={`${idPrefix}-email`}
              value={formEmail}
              onChange={(e) => setFormEmail(e.target.value)}
              placeholder="email@company.com"
              disabled={isEdit}
            />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-mobile`} className="text-xs">Mobile No</Label>
            <Input
              id={`${idPrefix}-mobile`}
              value={formMobile}
              onChange={(e) => handleMobileChange(e.target.value)}
              placeholder="+91 XXXXX XXXXX"
            />
          </div>
          {!isEdit ? (
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-password`} className="text-xs">Password *</Label>
              <Input
                id={`${idPrefix}-password`}
                type="password"
                value={formPassword}
                onChange={(e) => setFormPassword(e.target.value)}
                placeholder="Temporary password"
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-position`} className="text-xs">Position</Label>
              <Input
                id={`${idPrefix}-position`}
                value={formPosition}
                onChange={(e) => setFormPosition(e.target.value)}
                placeholder="Job title"
              />
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label id={`${idPrefix}-role-label`} htmlFor={`${idPrefix}-role`} className="text-xs">
              Role *
            </Label>
            <Select
              value={formRole}
              onValueChange={(v) => {
                setFormRole(v as AppRole);
                if (v === "department_manager" && formDept) setFormManagedDepts([formDept]);
              }}
            >
              <SelectTrigger id={`${idPrefix}-role`} aria-labelledby={`${idPrefix}-role-label`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ROLE_OPTIONS.filter((r) => {
                  if (r.value === "system_admin" || r.value === "managing_director") return isAdminOrMD;
                  if (r.value === "hr") return isAdminOrMD || isHR;
                  return true;
                }).map((r) => (
                  <SelectItem key={r.value} value={r.value}>
                    <span className="font-medium">{r.label}</span>
                    <span className="text-xs text-muted-foreground ml-2">({r.description})</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label id={`${idPrefix}-dept-label`} htmlFor={`${idPrefix}-dept`} className="text-xs">
              Department {formRole === "employee" || formRole === "department_manager" ? "*" : ""}
            </Label>
            <Select
              value={formDept}
              onValueChange={(v) => {
                setFormDept(v);
                if (formRole === "department_manager") setFormManagedDepts([v]);
              }}
            >
              <SelectTrigger id={`${idPrefix}-dept`} aria-labelledby={`${idPrefix}-dept-label`}>
                <SelectValue
                  placeholder={departments.length ? "Select department" : "Create a department first"}
                />
              </SelectTrigger>
              <SelectContent>
                {departments.length === 0 ? (
                  <SelectItem value="__none__" disabled>
                    No departments yet
                  </SelectItem>
                ) : (
                  departments.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </div>
        </div>
        {!isEdit && (
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-position`} className="text-xs">Position</Label>
            <Input
              id={`${idPrefix}-position`}
              value={formPosition}
              onChange={(e) => setFormPosition(e.target.value)}
              placeholder="Job title"
            />
          </div>
        )}
        {formRole === "department_manager" && formDept && (
          <p className="text-xs text-muted-foreground">
            This user will manage: {departments.find((d) => d.id === formDept)?.name}
          </p>
        )}
        {formRole === "department_manager" && !formDept && (
          <div className="space-y-2" role="group" aria-labelledby={`${idPrefix}-managed-depts-label`}>
            <Label id={`${idPrefix}-managed-depts-label`} className="text-xs">
              Manages Departments
            </Label>
            <div className="flex flex-wrap gap-2">
              {departments.map((d) => {
                const selected = formManagedDepts.includes(d.id);
                return (
                  <button
                    key={d.id}
                    type="button"
                    aria-pressed={selected}
                    className={cn(
                      "px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer",
                      selected
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-muted text-muted-foreground border-border hover:border-primary",
                    )}
                    onClick={() =>
                      setFormManagedDepts((prev) =>
                        prev.includes(d.id) ? prev.filter((x) => x !== d.id) : [...prev, d.id],
                      )
                    }
                  >
                    {d.name}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  };

  if (!accessScope.canViewTeam) {
    return (
      <div className="p-6">
        <p className="text-muted-foreground">You do not have access to this page.</p>
      </div>
    );
  }

  const inspectedWorkload = inspectMember ? workloadByUser.get(inspectMember.id) : undefined;

  return (
    <div
      className="flex-1 min-h-0 flex flex-col overflow-hidden bg-background page-enter"
      data-testid="team-directory-page"
    >
      {/* Huly SpaceHeader */}
      <header className="huly-space-header flex-wrap py-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <Users className="h-4 w-4 text-primary shrink-0" />
          <h1 className="text-[15px] font-semibold text-foreground tracking-tight">
            Team Directory
          </h1>
          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-mono-num text-muted-foreground">
            {members.length}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs cursor-pointer"
            onClick={() => navigate("/calendar")}
          >
            <CalendarClock className="h-3.5 w-3.5 mr-1" />
            Team Planner
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2.5 text-xs cursor-pointer"
            onClick={handleExportCSV}
          >
            <Download className="h-3.5 w-3.5 mr-1" />
            Export CSV
          </Button>
          <Button
            size="sm"
            className="h-7 px-2.5 text-xs cursor-pointer"
            onClick={() => {
              resetForm();
              setShowAddModal(true);
            }}
          >
            <Plus className="h-3.5 w-3.5 mr-1" />
            Add Member
          </Button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 min-w-0 overflow-y-auto p-4 md:p-6 space-y-4">
          <ScopeBanner scope={accessScope} departmentNames={departments.map((d) => d.name)} />

          {departments.length === 0 && isAdminOrMD && (
            <div className="huly-panel border-dashed px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-foreground">
                  Setup step 1: Create departments
                </p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Add departments before assigning HODs and Team Members.
                </p>
              </div>
              <Button
                size="sm"
                variant="outline"
                className="cursor-pointer shrink-0 h-7 text-xs"
                onClick={() => navigate("/departments")}
              >
                Go to Departments
              </Button>
            </div>
          )}

          {/* Compact KPI strip */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-border/70 pb-3">
            {kpis.map((k) => (
              <div key={k.label} className="inline-flex items-center gap-2">
                <k.icon className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden />
                <span
                  className={cn(
                    "font-mono-num text-base font-semibold tabular-nums leading-none",
                    k.tone,
                  )}
                >
                  {k.value}
                </span>
                <span className="text-xs text-muted-foreground">{k.label}</span>
              </div>
            ))}
          </div>

          {/* Filter toolbar */}
          <div className="huly-panel flex flex-col sm:flex-row sm:items-center gap-2 px-3 py-2">
            <div className="relative flex-1 min-w-0">
              <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search members by name or email"
                className="pl-8 h-8 text-xs bg-background/70"
                placeholder="Search members by name or email…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={roleFilter} onValueChange={setRoleFilter}>
                <SelectTrigger className="w-full sm:w-[155px] h-8 text-xs cursor-pointer">
                  <SelectValue placeholder="All Roles" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Roles</SelectItem>
                  <SelectItem value="managing_director">Managing Director</SelectItem>
                  <SelectItem value="system_admin">System Admin</SelectItem>
                  <SelectItem value="department_manager">Team Leader (HOD)</SelectItem>
                  <SelectItem value="employee">Employee</SelectItem>
                  <SelectItem value="hr">HR</SelectItem>
                </SelectContent>
              </Select>
              <Select value={deptFilter} onValueChange={setDeptFilter}>
                <SelectTrigger className="w-full sm:w-[165px] h-8 text-xs cursor-pointer">
                  <SelectValue placeholder="All Departments" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Departments</SelectItem>
                  {departments.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="text-xs text-muted-foreground whitespace-nowrap font-mono-num">
                {filtered.length} shown
              </span>
            </div>
          </div>

          {/* Huly Employee Directory Table */}
          <div className="huly-panel overflow-hidden">
            {loading ? (
              <div className="p-10 text-center text-xs text-muted-foreground">Loading team…</div>
            ) : filtered.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Users className="h-7 w-7 mx-auto text-muted-foreground/50" />
                <p className="text-sm font-medium text-foreground">No members found</p>
                <p className="text-xs text-muted-foreground">
                  Try a different search or clear filters.
                </p>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent huly-list-subheader">
                    <TableHead className="h-9 text-xs font-medium text-muted-foreground pl-4">
                      Member
                    </TableHead>
                    <TableHead className="h-9 text-xs font-medium text-muted-foreground">
                      Role
                    </TableHead>
                    <TableHead className="h-9 text-xs font-medium text-muted-foreground hidden lg:table-cell">
                      Department
                    </TableHead>
                    <TableHead className="h-9 text-xs font-medium text-muted-foreground hidden md:table-cell">
                      Live Workload
                    </TableHead>
                    <TableHead className="h-9 text-xs font-medium text-muted-foreground w-[7.5rem]">
                      Score
                    </TableHead>
                    <TableHead className="h-9 text-xs font-medium text-muted-foreground hidden sm:table-cell">
                      Status
                    </TableHead>
                    <TableHead className="h-9 w-10 pr-3">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((m) => {
                    const wl = workloadByUser.get(m.id);
                    const isSelected = inspectMember?.id === m.id;
                    return (
                      <TableRow
                        key={m.id}
                        onClick={() => setInspectMember(m)}
                        className={cn(
                          "group cursor-pointer transition-colors",
                          isSelected && "bg-primary/[0.06]",
                        )}
                      >
                        <TableCell className="pl-4 py-2.5">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={cn(
                                "w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-semibold shrink-0",
                                avatarTone(m.name),
                              )}
                            >
                              {getInitials(m.name)}
                            </div>
                            <div className="min-w-0">
                              <p className="text-[13px] font-medium text-foreground truncate leading-tight group-hover:text-primary">
                                {m.name}
                              </p>
                              <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                                {m.email}
                              </p>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="py-2.5">
                          <Badge
                            variant="outline"
                            className={cn(
                              "text-[10px] font-medium px-2 py-0.5 rounded border",
                              roleColors[m.roles[0]] || roleColors.employee,
                            )}
                          >
                            {roleLabels[m.roles[0]] || "Employee"}
                          </Badge>
                        </TableCell>
                        <TableCell className="py-2.5 hidden lg:table-cell">
                          <span className="text-xs text-muted-foreground">
                            {m.department_name || "Unassigned"}
                          </span>
                        </TableCell>
                        <TableCell className="py-2.5 hidden md:table-cell">
                          <div className="flex items-center gap-1.5 text-[11px]">
                            {(wl?.p0 || 0) > 0 && (
                              <span className="rounded huly-tier-p0 border px-1.5 py-0.5 font-mono-num font-semibold">
                                {wl?.p0} P0
                              </span>
                            )}
                            <span className="text-primary font-mono-num">
                              {wl?.working || 0} working
                            </span>
                            <span className="text-muted-foreground font-mono-num">
                              {wl?.open || 0} open
                            </span>
                          </div>
                        </TableCell>
                        <TableCell className="py-2.5">
                          {shouldShowInPerformanceLeaderboard(m.roles) ? (
                            <div className="flex items-center gap-2 min-w-[5.5rem]">
                              <div className="flex-1 h-1.5 bg-muted rounded-full overflow-hidden">
                                <div
                                  className={cn(
                                    "h-full rounded-full",
                                    performanceBarClass(m.performance_score),
                                  )}
                                  style={{
                                    width: `${Math.max(0, Math.min(100, m.performance_score))}%`,
                                  }}
                                />
                              </div>
                              <span className="text-[11px] font-mono-num tabular-nums text-muted-foreground w-8 text-right">
                                {m.performance_score}%
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-muted-foreground">N/A</span>
                          )}
                        </TableCell>
                        <TableCell className="py-2.5 hidden sm:table-cell">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1.5 text-[11px] font-medium",
                              m.active ? "text-success" : "text-muted-foreground",
                            )}
                          >
                            <span
                              className={cn(
                                "h-1.5 w-1.5 rounded-full",
                                m.active ? "bg-success" : "bg-muted-foreground/40",
                              )}
                            />
                            {m.active ? "Active" : "Inactive"}
                          </span>
                        </TableCell>
                        <TableCell
                          className="py-2.5 pr-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7 cursor-pointer"
                              >
                                <MoreHorizontal className="h-4 w-4" />
                                <span className="sr-only">Actions for {m.name}</span>
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                className="cursor-pointer"
                                onClick={() => setInspectMember(m)}
                              >
                                <Users className="h-3.5 w-3.5 mr-2" />
                                Inspect Profile
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="cursor-pointer"
                                onClick={() => openEdit(m)}
                              >
                                <Edit className="h-3.5 w-3.5 mr-2" />
                                Edit Member
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="cursor-pointer"
                                onClick={() => void handleSendReset(m)}
                              >
                                <KeyRound className="h-3.5 w-3.5 mr-2" />
                                Send Password Reset
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                className="cursor-pointer text-destructive focus:text-destructive"
                                onClick={() => setDeleteId(m.id)}
                              >
                                <Trash2 className="h-3.5 w-3.5 mr-2" />
                                Delete Member
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>
        </div>

        {/* Huly Contact / Employee Slide-Over Inspector (drawer overlay below lg, docked rail on lg+) */}
        {inspectMember && (
          <>
            <div
              className="fixed inset-0 z-40 bg-background/60 lg:hidden"
              onClick={() => setInspectMember(null)}
              aria-hidden="true"
            />
            <aside
              aria-label={`${inspectMember.name} member inspector`}
              className="fixed inset-y-0 right-0 z-50 flex w-full max-w-sm border-l border-border/70 bg-card shadow-xl flex-col overflow-hidden lg:static lg:inset-auto lg:z-auto lg:w-80 xl:w-96 lg:shrink-0 lg:bg-card/50 lg:shadow-none"
            >
            <div className="flex items-center justify-between px-4 py-3 border-b border-border/60">
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className={cn(
                    "w-9 h-9 rounded-full flex items-center justify-center text-xs font-semibold shrink-0",
                    avatarTone(inspectMember.name),
                  )}
                >
                  {getInitials(inspectMember.name)}
                </div>
                <div className="min-w-0">
                  <h2 className="text-sm font-semibold text-foreground truncate">
                    {inspectMember.name}
                  </h2>
                  <p className="text-xs text-muted-foreground truncate">
                    {inspectMember.position || roleLabels[inspectMember.roles[0]] || "Employee"}
                  </p>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 cursor-pointer"
                onClick={() => setInspectMember(null)}
                aria-label="Close member inspector"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <div className="space-y-2 text-xs">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Mail className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate text-foreground">{inspectMember.email}</span>
                </div>
                {inspectMember.mobile_no && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Phone className="h-3.5 w-3.5 shrink-0" />
                    <span className="font-mono-num text-foreground">{inspectMember.mobile_no}</span>
                  </div>
                )}
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Building2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="text-foreground">
                    {inspectMember.department_name || "No department"}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs cursor-pointer"
                  onClick={() => openEdit(inspectMember)}
                >
                  <Edit className="h-3 w-3 mr-1" />
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs cursor-pointer"
                  onClick={() => void handleSendReset(inspectMember)}
                >
                  <KeyRound className="h-3 w-3 mr-1" />
                  Reset password
                </Button>
              </div>

              <div className="border-t border-border/60 pt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="section-label">Active Assigned Tasks</p>
                  <span className="text-[11px] font-mono-num text-muted-foreground">
                    {inspectedWorkload?.open || 0} open
                  </span>
                </div>
                {!inspectedWorkload || inspectedWorkload.tasks.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-3">
                    No open tasks assigned to this member.
                  </p>
                ) : (
                  <div className="divide-y divide-border/50 border border-border/60 rounded-md overflow-hidden">
                    {inspectedWorkload.tasks.slice(0, 8).map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setEditingTask(t)}
                        className="w-full flex items-center gap-2 px-2.5 py-2 text-left huly-list-row cursor-pointer"
                      >
                        <HulyStatusIcon status={t.status} />
                        <HulyPriorityIcon priority={t.priority} />
                        <span className="flex-1 text-xs text-foreground truncate">{t.title}</span>
                        {t.due_date && (
                          <span className="text-[10px] font-mono-num text-muted-foreground shrink-0">
                            {formatDateIST(t.due_date)}
                          </span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </aside>
          </>
        )}
      </div>

      <Dialog
        open={showAddModal}
        onOpenChange={(open) => {
          if (!open) {
            setShowAddModal(false);
            resetForm();
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display">Add New Member</DialogTitle>
          </DialogHeader>
          {renderFormFields(false)}
          <DialogFooter>
            <Button
              variant="outline"
              className="cursor-pointer"
              onClick={() => {
                setShowAddModal(false);
                resetForm();
              }}
            >
              Cancel
            </Button>
            <Button
              className="cursor-pointer"
              onClick={() => void handleCreate()}
              disabled={formLoading}
            >
              {formLoading ? "Saving…" : "Create Account"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!editMember}
        onOpenChange={(open) => {
          if (!open) {
            setEditMember(null);
            resetForm();
          }
        }}
      >
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="font-display">Edit Member</DialogTitle>
          </DialogHeader>
          {renderFormFields(true)}
          <DialogFooter>
            <Button
              variant="outline"
              className="cursor-pointer"
              onClick={() => {
                setEditMember(null);
                resetForm();
              }}
            >
              Cancel
            </Button>
            <Button
              className="cursor-pointer"
              onClick={() => void handleUpdate()}
              disabled={formLoading}
            >
              {formLoading ? "Saving…" : "Update"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteId} onOpenChange={(open) => !open && setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-display">Delete this team member?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3">
                {(() => {
                  const m = members.find((x) => x.id === deleteId);
                  if (!m) return null;
                  return (
                    <div className="flex items-center gap-3 rounded-md border bg-muted/30 p-3">
                      <div
                        className={cn(
                          "w-9 h-9 rounded-full flex items-center justify-center text-xs font-semibold shrink-0",
                          avatarTone(m.name),
                        )}
                      >
                        {getInitials(m.name)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">{m.name}</p>
                        <p className="text-xs text-muted-foreground truncate">{m.email}</p>
                        {m.department_name && (
                          <p className="text-[11px] text-muted-foreground">
                            {m.department_name} ({roleLabels[m.roles[0]] || "Employee"})
                          </p>
                        )}
                      </div>
                    </div>
                  );
                })()}
                <p className="text-sm">
                  This permanently removes the account, profile, role assignments, and login access.{" "}
                  <span className="text-destructive font-medium">
                    This action cannot be undone.
                  </span>
                </p>
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="cursor-pointer">Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void handleDelete()}
              className="cursor-pointer bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Yes, delete this member
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {editingTask && (
        <EditTaskModal
          task={editingTask}
          onClose={() => setEditingTask(null)}
          onSaved={fetchTasks}
        />
      )}
    </div>
  );
};

export default TeamPage;
