import { useState, useEffect, useMemo, useRef } from "react";
import { addDays, format, startOfDay } from "date-fns";
import { X, CalendarIcon, ShieldCheck, Send, CheckCircle, XCircle, Clock, Loader2, Search, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { invokeEdgeFunction } from "@/lib/edgeFunctions";
import { SEND_EMAIL_ON_TASK_CREATE } from "@/lib/taskAssignmentNotify";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import type { TaskRow } from "@/hooks/useTasks";
import TaskAttachments from "@/components/TaskAttachments";
import TaskDiscussion from "@/components/TaskDiscussion";
import SubtaskEditor, { type SubtaskDraft } from "@/components/SubtaskEditor";
import TaskReviewDialog from "@/components/TaskReviewDialog";
import { ExtendTaskDueDateDialog } from "@/components/ExtendTaskDueDateDialog";
import { EntityLookupField, EntityLinkPreview } from "@/components/EntityLookupField";
import { HulyPriorityIcon, HulyStatusIcon, ProjectGlyph } from "@/components/HulyIcons";
import { TaskLinkedPrsSection } from "@/components/github/TaskLinkedPrsSection";
import { deriveProjectIdentifier, formatIssueKey } from "@/lib/hulyTracker";
import { useProjectSections } from "@/hooks/useProjectSections";
import { resolveTaskContainerAssignment, sectionIdForProject } from "@/lib/projectLookup";
import { isUnknownColumnError, omitTaskHourColumns, parseNonNegativeNumber } from "@/lib/projectBudget";
import { assistTask } from "@/lib/taskAi";
import {
  allowedStatusesForUser,
  canApproveOrRejectReview,
  canEditTaskMetadata,
  canExtendTaskDueDate,
  canSubmitForReview,
  TASK_STATUS_LABELS,
} from "@/lib/taskPermissions";

interface EditTaskModalProps {
  task: TaskRow;
  onClose: () => void;
  onSaved?: () => void;
}

type Priority = "critical" | "high" | "medium" | "low";
const priorities: { value: Priority; tier: "P0" | "P1" | "P2" | "P3"; label: string }[] = [
  { value: "critical", tier: "P0", label: "P0 Critical" },
  { value: "high", tier: "P1", label: "P1 High" },
  { value: "medium", tier: "P2", label: "P2 Standard" },
  { value: "low", tier: "P3", label: "P3 Low" },
];
const priorityColorMap: Record<Priority, string> = {
  critical: "huly-tier-p0 border font-semibold",
  high: "huly-tier-p1 border font-semibold",
  medium: "huly-tier-p2 border font-semibold",
  low: "huly-tier-p3 border font-semibold",
};

const EditTaskModal = ({ task, onClose, onSaved }: EditTaskModalProps) => {
  const { user, isAdminOrMD, isHR, managedDepartments } = useAuth();
  const canEdit = canEditTaskMetadata(task, user?.id, isAdminOrMD, { isHR, managedDepartments: managedDepartments || [] });
  const canExtendDue = canExtendTaskDueDate(task, user?.id, isAdminOrMD);
  const statusOptions = allowedStatusesForUser(task, user?.id, isAdminOrMD, managedDepartments || [], { isHR });

  const [title, setTitle] = useState(task.title);
  const [pane, setPane] = useState<"details" | "discussion">("details");
  const [description, setDescription] = useState(task.description || "");
  const [priority, setPriority] = useState<Priority>((task.priority as Priority) || "medium");
  const [status, setStatus] = useState(task.status);
  const [deptId, setDeptId] = useState(task.department_id || "");
  const [projectId, setProjectId] = useState(task.project_id || "");
  const [sectionId, setSectionId] = useState(task.section_id || "");
  const [estimatedHours, setEstimatedHours] = useState(
    task.estimated_hours != null ? String(task.estimated_hours) : "",
  );
  const [loggedHours, setLoggedHours] = useState(
    task.logged_hours != null ? String(task.logged_hours) : "",
  );
  const [assignees, setAssignees] = useState<string[]>(task.assignees.map((a) => a.user_id));
  const [dueDate, setDueDate] = useState<Date | undefined>(task.due_date ? new Date(task.due_date) : undefined);
  const [frequency, setFrequency] = useState(task.frequency || "none");
  const [requiresReview, setRequiresReview] = useState(!!task.requires_review);
  const [reviewerUserId, setReviewerUserId] = useState(task.reviewer_user_id || "");
  const [saving, setSaving] = useState(false);
  const [reviewMode, setReviewMode] = useState<"submit" | "approve" | "reject" | null>(null);
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [projects, setProjects] = useState<
    { id: string; name: string; icon: string; color?: string; identifier?: string | null }[]
  >([]);
  const [users, setUsers] = useState<{ id: string; name: string; department_id: string | null }[]>([]);
  const [assigneeSearch, setAssigneeSearch] = useState("");
  const { sections, loading: sectionsLoading } = useProjectSections(projectId || undefined);
  const [subtasks, setSubtasks] = useState<SubtaskDraft[]>([]);
  const [showExtendDue, setShowExtendDue] = useState(false);
  const [aiBusy, setAiBusy] = useState<"description" | "subtasks" | null>(null);
  const subtasksDirty = useRef(false);
  const [displayDueDate, setDisplayDueDate] = useState(task.due_date);
  const [extensionHistory, setExtensionHistory] = useState<
    { old_due_date: string | null; new_due_date: string; reason: string; created_at: string }[]
  >([]);

  useEffect(() => {
    setTitle(task.title);
    setDescription(task.description || "");
    setPriority((task.priority as Priority) || "medium");
    setStatus(task.status);
    setDeptId(task.department_id || "");
    setProjectId(task.project_id || "");
    setSectionId(task.section_id || "");
    setEstimatedHours(task.estimated_hours != null ? String(task.estimated_hours) : "");
    setLoggedHours(task.logged_hours != null ? String(task.logged_hours) : "");
    setAssignees(task.assignees.map((a) => a.user_id));
    setDueDate(task.due_date ? new Date(task.due_date) : undefined);
    setFrequency(task.frequency || "none");
    setRequiresReview(!!task.requires_review);
    setReviewerUserId(task.reviewer_user_id || "");
    setDisplayDueDate(task.due_date);
    subtasksDirty.current = false;
  }, [task.id]);

  useEffect(() => {
    Promise.all([
      supabase.from("departments").select("id, name").order("name"),
      supabase.from("profiles").select("id, name, department_id").eq("active", true).order("name"),
      supabase.from("projects").select("id, name, icon, color, identifier").eq("status", "active").order("name"),
      supabase.from("task_subtasks").select("id, title, completed, position").eq("task_id", task.id).order("position"),
      supabase.from("task_due_date_events").select("old_due_date, new_due_date, reason, created_at").eq("task_id", task.id).order("created_at", { ascending: false }).limit(5),
    ]).then(async ([d, u, p, st, ext]) => {
      setDepartments(d.data || []);
      setUsers(u.data || []);
      const list = [
        ...((p.data || []) as {
          id: string;
          name: string;
          icon: string;
          color?: string;
          identifier?: string | null;
        }[]),
      ];
      if (task.project_id && !list.some((row) => row.id === task.project_id)) {
        const { data: current } = await supabase
          .from("projects")
          .select("id, name, icon, color, identifier")
          .eq("id", task.project_id)
          .maybeSingle();
        if (current) {
          list.push(
            current as {
              id: string;
              name: string;
              icon: string;
              color?: string;
              identifier?: string | null;
            },
          );
        }
      }
      setProjects(list);
      if (!subtasksDirty.current) {
        setSubtasks((st.data || []).map((s) => ({ id: s.id, title: s.title, completed: s.completed })));
      }
      setExtensionHistory(ext.data || []);
    });
  }, [task.id, displayDueDate, task.project_id]);

  const handleSave = async () => {
    if (!canEdit) {
      if (status === task.status) {
        onClose();
        return;
      }
      setSaving(true);
      try {
        const { error } = await supabase.from("tasks").update({ status }).eq("id", task.id);
        if (error) throw error;
        toast.success("Status updated");
        onSaved?.();
        onClose();
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : "Failed to update status");
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!title.trim()) {
      toast.error("Title is required");
      return;
    }
    if (assignees.length === 0) {
      toast.error("Please select at least one doer");
      return;
    }
    setSaving(true);
    try {
      const updates: Record<string, unknown> = {
        title: title.trim(),
        description: description || null,
        priority,
        status,
        department_id: deptId || null,
        due_date: dueDate ? format(dueDate, "yyyy-MM-dd") : null,
        frequency,
        requires_review: requiresReview,
        reviewer_user_id: requiresReview && reviewerUserId ? reviewerUserId : null,
        estimated_hours: parseNonNegativeNumber(estimatedHours),
        logged_hours: parseNonNegativeNumber(loggedHours) ?? 0,
      };
      if (projects.length > 0 || projectId || task.project_id) {
        updates.project_id = projectId || null;
      }
      const container = resolveTaskContainerAssignment({
        projectId: projectId || null,
        sectionId: sectionId || null,
        projects,
        sections,
        projectsLoaded: projects.length > 0 || !projectId,
        sectionsLoaded: !sectionsLoading,
      });
      if (!container.ok) {
        toast.error(container.error);
        setSaving(false);
        return;
      }
      if (projects.length > 0 || projectId || task.project_id || task.section_id) {
        updates.section_id = container.sectionId;
      }
      if (status === "done" && !task.completed_at) updates.completed_at = new Date().toISOString();
      if (status !== "done") updates.completed_at = null;

      let { error } = await supabase.from("tasks").update(updates).eq("id", task.id);
      if (error && isUnknownColumnError(error.message)) {
        ({ error } = await supabase.from("tasks").update(omitTaskHourColumns(updates)).eq("id", task.id));
      }
      if (error) throw error;

      const current = new Set(task.assignees.map((a) => a.user_id));
      const next = new Set(assignees);
      const toRemove = [...current].filter((id) => !next.has(id));
      const toAdd = [...next].filter((id) => !current.has(id));
      if (toRemove.length > 0) {
        const { error: delErr } = await supabase.from("task_assignees").delete().eq("task_id", task.id).in("user_id", toRemove);
        if (delErr) throw delErr;
      }
      if (toAdd.length > 0) {
        const rows = toAdd.map((uid) => ({ task_id: task.id, user_id: uid }));
        const { error: insErr } = await supabase.from("task_assignees").insert(rows);
        if (insErr) throw insErr;
        // Notify newly added assignees via email, WhatsApp, and in-app notification.
        try {
          await invokeEdgeFunction("notify-task-assigned", {
            body: {
              taskId: task.id,
              assigneeUserIds: toAdd,
              assignedByName: user?.profile?.name || user?.email || "A teammate",
              sendEmail: SEND_EMAIL_ON_TASK_CREATE,
            },
          });
        } catch (notifyErr) {
          console.warn("notify-task-assigned on reassignment failed", notifyErr);
        }
      }

      const existingIds = new Set(subtasks.filter((s) => s.id).map((s) => s.id as string));
      const originalIds = (task.subtasks || []).map((s) => s.id);
      const toDelete = originalIds.filter((id) => !existingIds.has(id));
      if (toDelete.length > 0) {
        await supabase.from("task_subtasks").delete().in("id", toDelete);
      }
      for (let i = 0; i < subtasks.length; i++) {
        const st = subtasks[i];
        const stTitle = st.title.trim();
        if (!stTitle) continue;
        if (st.id) {
          await supabase.from("task_subtasks").update({
            title: stTitle,
            completed: !!st.completed,
            position: i,
          }).eq("id", st.id);
        } else {
          await supabase.from("task_subtasks").insert({
            task_id: task.id,
            title: stTitle,
            completed: !!st.completed,
            position: i,
          });
        }
      }

      toast.success(
        toAdd.length > 0
          ? `Task updated and ${toAdd.length} new assignee${toAdd.length === 1 ? "" : "s"} notified`
          : "Task updated",
      );
      onSaved?.();
      onClose();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to update task");
    } finally {
      setSaving(false);
    }
  };

  const showSubmitReview = canSubmitForReview(task, user?.id);
  const showReviewActions = canApproveOrRejectReview(task, user?.id, isAdminOrMD, managedDepartments || []);
  const fallbackParticipants = useMemo(() => {
    const people: { id: string; name: string; avatarUrl: string | null }[] = task.assignees.map((assignee) => ({
      id: assignee.user_id,
      name: assignee.name,
      avatarUrl: null,
    }));
    if (task.created_by && task.creator_name) {
      people.push({ id: task.created_by, name: task.creator_name, avatarUrl: null });
    }
    if (task.reviewer_user_id) {
      const reviewer = users.find((person) => person.id === task.reviewer_user_id);
      people.push({ id: task.reviewer_user_id, name: reviewer?.name || "Reviewer", avatarUrl: null });
    }
    return people.filter((person) => person.id !== user?.id);
  }, [task.assignees, task.created_by, task.creator_name, task.reviewer_user_id, users, user?.id]);

  const assigneeName = (id: string) =>
    users.find((person) => person.id === id)?.name
    || task.assignees.find((assignee) => assignee.user_id === id)?.name
    || "Teammate";

  const runAssist = async (kind: "description" | "subtasks") => {
    if (!title.trim() && !description.trim()) {
      toast.error("Add a title or description first");
      return;
    }
    const startedDescription = description;
    setAiBusy(kind);
    try {
      const result = await assistTask({
        action: kind === "description" ? "improve_description" : "suggest_subtasks",
        title: title.trim() || task.title,
        description,
      });
      if (kind === "description" && result.description) {
        let applied = false;
        setDescription((current) => {
          if (current !== startedDescription) return current;
          applied = true;
          return result.description!;
        });
        if (applied) toast.success("Description updated. Save the task to keep it.");
      }
      if (kind === "subtasks" && result.subtasks?.length) {
        subtasksDirty.current = true;
        setSubtasks((current) => {
          const existing = new Set(current.map((item) => item.title.trim().toLowerCase()));
          const added = result.subtasks!
            .filter((item) => !existing.has(item.toLowerCase()))
            .map((item) => ({ title: item, completed: false }));
          return added.length ? [...current, ...added] : current;
        });
        toast.success("Subtasks added. Save the task to keep them.");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "AI suggestion failed");
    } finally {
      setAiBusy(null);
    }
  };

  return (
    <>
      <div className="modal-scrim" onClick={onClose} />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <div className="bg-card rounded-xl border border-border w-full max-w-6xl h-[min(92vh,52rem)] max-h-[92vh] flex flex-col animate-fade-in overflow-hidden">
          <div className="flex items-start justify-between gap-3 border-b px-4 py-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                <span className="font-medium">{canEdit ? "Edit task" : "View task"}</span>
                <span className="opacity-40">·</span>
                <span data-testid="edit-task-assigned-by">
                  Assigned by{" "}
                  <span className="font-medium text-foreground">
                    {task.creator_name ||
                      (task.created_by ? users.find((u) => u.id === task.created_by)?.name : null) ||
                      "Unknown"}
                  </span>
                </span>
                {task.created_at && (
                  <>
                    <span className="opacity-40">·</span>
                    <span className="font-mono-num">{format(new Date(task.created_at), "d MMM yyyy")}</span>
                  </>
                )}
              </div>
              <h2 className="truncate text-lg font-semibold text-foreground mt-0.5">{title.trim() || "Untitled task"}</h2>
              {!canEdit && (
                <p className="text-xs text-muted-foreground mt-0.5">You can update progress and status only.</p>
              )}
            </div>
            <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></Button>
          </div>

          {/* 1-click quick status bar for fast task updates */}
          <div className="flex flex-wrap items-center gap-1.5 border-b bg-muted/25 px-4 py-2">
            <span className="text-xs text-muted-foreground mr-1">Status:</span>
            {statusOptions.map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={status === s}
                onClick={() => setStatus(s)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                  status === s
                    ? "border-primary bg-primary/12 text-primary"
                    : "border-border bg-background text-muted-foreground hover:text-foreground",
                )}
              >
                <HulyStatusIcon status={s} />
                <span>{TASK_STATUS_LABELS[s] || s}</span>
              </button>
            ))}
          </div>

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(18.5rem,24rem)]">
            <div className="flex gap-1 border-b px-4 py-2 lg:hidden" role="tablist" aria-label="Task sections">
              {([
                ["details", "Details"],
                ["discussion", "Discussion"],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={pane === id}
                  onClick={() => setPane(id)}
                  className={cn(
                    "min-h-11 flex-1 rounded-lg px-3 text-sm font-semibold",
                    pane === id ? "bg-muted text-foreground" : "text-muted-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          <div className={cn("min-h-0 flex-1 space-y-4 overflow-y-auto p-4", pane === "discussion" && "hidden lg:block")}>
            {task.requires_review && (
              <div className="flex items-center gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
                <ShieldCheck className="h-4 w-4 shrink-0" />
                Audit/review required before this task can be marked complete.
              </div>
            )}
            {task.status === "pending_review" && (
              <Badge variant="outline" className="text-warning border-warning/40">
                Pending Review
              </Badge>
            )}
            {task.review_note && (
              <p className="text-xs text-muted-foreground border rounded-md p-2 bg-muted/30">
                Review feedback: {task.review_note}
              </p>
            )}

            <div className="space-y-2">
              <Label>Title *</Label>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} autoFocus disabled={!canEdit} />
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label>Description</Label>
                {canEdit && (
                  <div className="flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 rounded-full px-2.5 text-xs"
                      disabled={aiBusy !== null}
                      onClick={() => void runAssist("description")}
                    >
                      {aiBusy === "description" ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                      Improve writing
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8 rounded-full px-2.5 text-xs"
                      disabled={aiBusy !== null}
                      onClick={() => void runAssist("subtasks")}
                    >
                      {aiBusy === "subtasks" ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                      Suggest subtasks
                    </Button>
                  </div>
                )}
              </div>
              {canEdit ? (
                <>
                  <EntityLookupField
                    value={description}
                    onChange={setDescription}
                    rows={5}
                    excludeTaskId={task.id}
                    disabled={aiBusy === "description"}
                  />
                  <p className="text-[12px] leading-snug text-muted-foreground">
                    Writing help may be used to train Meta models.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm whitespace-pre-wrap rounded-md border bg-muted/30 px-3 py-2 min-h-[4.5rem]">
                    {description || "—"}
                  </p>
                  <EntityLinkPreview text={description} className="mt-1" />
                </>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <Label>Assign To *</Label>
                  {canEdit && user?.id && users.some((u) => u.id === user.id) && !assignees.includes(user.id) && (
                    <button
                      type="button"
                      onClick={() => setAssignees((prev) => [...prev, user.id])}
                      className="text-[11px] font-medium text-primary hover:underline cursor-pointer"
                    >
                      + Assign to me
                    </button>
                  )}
                </div>
                {canEdit ? (
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button variant="outline" className="w-full justify-start font-normal h-auto min-h-10 py-2">
                        {assignees.length === 0 ? (
                          <span className="text-muted-foreground">Select doer</span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {assignees.map((id) => (
                              <Badge key={id} variant="secondary" className="text-xs gap-1 pr-1">
                                <span>{assigneeName(id)}</span>
                                <span
                                  role="button"
                                  tabIndex={0}
                                  aria-label={`Remove ${assigneeName(id)}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setAssignees((prev) => prev.filter((x) => x !== id));
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === " ") {
                                      e.preventDefault();
                                      e.stopPropagation();
                                      setAssignees((prev) => prev.filter((x) => x !== id));
                                    }
                                  }}
                                  className="rounded hover:bg-muted-foreground/20 p-0.5 cursor-pointer"
                                >
                                  <X className="h-2.5 w-2.5" />
                                </span>
                              </Badge>
                            ))}
                          </div>
                        )}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[--radix-popover-trigger-width] p-0 max-h-72 overflow-hidden flex flex-col" align="start">
                      <div className="p-2 border-b">
                        <div className="relative">
                          <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                          <Input
                            placeholder="Search team members…"
                            value={assigneeSearch}
                            onChange={(e) => setAssigneeSearch(e.target.value)}
                            className="pl-8 h-8 text-xs"
                          />
                        </div>
                      </div>
                      <div className="p-2 space-y-1 overflow-y-auto flex-1">
                        {users
                          .filter((u) => u.name.toLowerCase().includes(assigneeSearch.toLowerCase()))
                          .map((u) => {
                            const checked = assignees.includes(u.id);
                            return (
                              <label key={u.id} className="flex items-center gap-2 px-2 py-1.5 rounded hover:bg-muted cursor-pointer">
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={(c) => {
                                    setAssignees((prev) => {
                                      const nextSel = c ? [...prev, u.id] : prev.filter((x) => x !== u.id);
                                      if (c && u.department_id) setDeptId(u.department_id);
                                      return nextSel;
                                    });
                                  }}
                                />
                                <span className="text-sm">{u.name}</span>
                                {checked && <Check className="h-3.5 w-3.5 ml-auto text-primary" />}
                              </label>
                            );
                          })}
                      </div>
                    </PopoverContent>
                  </Popover>
                ) : (
                  <div className="flex flex-wrap gap-1 min-h-10 items-center">
                    {task.assignees.map((a) => (
                      <Badge key={a.user_id} variant="secondary" className="text-xs">{a.name}</Badge>
                    ))}
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <Label>Department</Label>
                {canEdit ? (
                  <Select value={deptId} onValueChange={setDeptId}>
                    <SelectTrigger><SelectValue placeholder="Select department" /></SelectTrigger>
                    <SelectContent>
                      {departments.map((d) => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input value={task.department_name || "—"} disabled />
                )}
              </div>
              <div className="space-y-2">
                <Label>Project</Label>
                {canEdit ? (
                  <Select
                    value={projectId || "none"}
                    onValueChange={(v) => {
                      const next = v === "none" ? "" : v;
                      setProjectId(next);
                      setSectionId((prev) => sectionIdForProject(prev, next || null, sections) || "");
                    }}
                  >
                    <SelectTrigger><SelectValue placeholder="No project" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No project</SelectItem>
                      {projects.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          <span className="inline-flex items-center gap-2">
                            <ProjectGlyph icon={p.icon} color={p.color} className="h-3.5 w-3.5 shrink-0" />
                            <span>{p.name}</span>
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input value={task.project_name || "—"} disabled />
                )}
              </div>
              {projectId && (
                <div className="space-y-2">
                  <Label>Section</Label>
                  {canEdit ? (
                    <Select value={sectionId || "none"} onValueChange={(v) => setSectionId(v === "none" ? "" : v)}>
                      <SelectTrigger><SelectValue placeholder="No section" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">No section</SelectItem>
                        {sections.map((s) => (
                          <SelectItem key={s.id} value={s.id}>{s.title}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input value={task.section_name || "—"} disabled />
                  )}
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="edit-estimated-hours">Estimated hours</Label>
                {canEdit ? (
                  <Input
                    id="edit-estimated-hours"
                    type="number"
                    min="0"
                    step="0.5"
                    value={estimatedHours}
                    onChange={(e) => setEstimatedHours(e.target.value)}
                  />
                ) : (
                  <Input value={task.estimated_hours != null ? String(task.estimated_hours) : "—"} disabled />
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="edit-logged-hours">Logged hours</Label>
                {canEdit ? (
                  <Input
                    id="edit-logged-hours"
                    type="number"
                    min="0"
                    step="0.5"
                    value={loggedHours}
                    onChange={(e) => setLoggedHours(e.target.value)}
                  />
                ) : (
                  <Input value={task.logged_hours != null ? String(task.logged_hours) : "—"} disabled />
                )}
              </div>
            </div>

            <div className="space-y-2">
              <Label>Priority (P0 to P3)</Label>
              {canEdit ? (
                <div className="flex flex-wrap gap-2">
                  {priorities.map((p) => (
                    <button
                      key={p.value}
                      type="button"
                      onClick={() => setPriority(p.value)}
                      className={cn(
                        "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs transition-colors cursor-pointer",
                        priority === p.value
                          ? priorityColorMap[p.value]
                          : "bg-muted text-muted-foreground hover:bg-muted/80 hover:text-foreground",
                      )}
                    >
                      <HulyPriorityIcon priority={p.tier} />
                      <span>{p.label}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <Input value={task.priority} disabled className="capitalize" />
              )}
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Due Date</Label>
                {canEdit ? (
                  <div className="space-y-1.5">
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button variant="outline" className={cn("w-full justify-start text-left font-normal", !dueDate && "text-muted-foreground")}>
                          <CalendarIcon className="mr-2 h-4 w-4" />
                          {dueDate ? format(dueDate, "PPP") : <span>Pick a date</span>}
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto p-0" align="start">
                        <Calendar mode="single" selected={dueDate} onSelect={setDueDate} initialFocus className={cn("p-3 pointer-events-auto")} />
                      </PopoverContent>
                    </Popover>
                    <div className="flex flex-wrap gap-1">
                      {[
                        { label: "Today", offset: 0 },
                        { label: "Tomorrow", offset: 1 },
                        { label: "+7d", offset: 7 },
                      ].map((chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          onClick={() => setDueDate(addDays(startOfDay(new Date()), chip.offset))}
                          className="rounded border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors cursor-pointer"
                        >
                          {chip.label}
                        </button>
                      ))}
                      {dueDate && (
                        <button
                          type="button"
                          onClick={() => setDueDate(undefined)}
                          className="rounded border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <Input value={displayDueDate || "—"} disabled />
                    {canExtendDue && task.status !== "done" && (
                      <Button type="button" variant="outline" size="sm" className="w-full" onClick={() => setShowExtendDue(true)}>
                        <Clock className="h-3.5 w-3.5 mr-1.5" />
                        Extend due date
                      </Button>
                    )}
                  </div>
                )}
              </div>
              <div className="space-y-2">
                <Label>Status</Label>
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {statusOptions.map((s) => (
                      <SelectItem key={s} value={s}>{TASK_STATUS_LABELS[s] || s}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {extensionHistory.length > 0 && (
              <div className="rounded-lg border bg-muted/20 p-3 space-y-2">
                <p className="text-xs font-medium text-foreground">Due date extension history</p>
                {extensionHistory.map((e, i) => (
                  <div key={i} className="text-[11px] text-muted-foreground border-t first:border-t-0 pt-2 first:pt-0">
                    <span className="font-mono-num">{e.old_due_date || "—"}</span>
                    {" → "}
                    <span className="font-mono-num text-foreground">{e.new_due_date}</span>
                    <span className="ml-1">· {e.reason}</span>
                  </div>
                ))}
              </div>
            )}

            {canEdit && (
              <>
                <div className="space-y-2">
                  <Label>Frequency</Label>
                  <Select value={frequency} onValueChange={setFrequency}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">One-time</SelectItem>
                      <SelectItem value="daily">Daily</SelectItem>
                      <SelectItem value="weekly">Weekly</SelectItem>
                      <SelectItem value="biweekly">Bi-Weekly</SelectItem>
                      <SelectItem value="monthly">Monthly</SelectItem>
                      <SelectItem value="quarterly">Quarterly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="rounded-lg border p-3 space-y-3">
                  <label className="flex items-start gap-2.5 cursor-pointer">
                    <Checkbox
                      checked={requiresReview}
                      onCheckedChange={(c) => {
                        const on = !!c;
                        setRequiresReview(on);
                        if (!on) setReviewerUserId("");
                        else if (!reviewerUserId && user?.id) setReviewerUserId(user.id);
                      }}
                      className="mt-0.5"
                    />
                    <div>
                      <p className="text-sm font-medium">Requires Audit / Review Before Completion</p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Assignee submits for review; you or the reviewer approves before completion.
                      </p>
                    </div>
                  </label>
                  {requiresReview && (
                    <div className="space-y-1.5 pl-6">
                      <Label>Reviewer</Label>
                      <Select value={reviewerUserId || user?.id || ""} onValueChange={setReviewerUserId}>
                        <SelectTrigger><SelectValue placeholder="Select reviewer" /></SelectTrigger>
                        <SelectContent>
                          {users.map((u) => (
                            <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>
              </>
            )}

            {(showSubmitReview || showReviewActions) && (
              <div className="flex flex-wrap gap-2 pt-2 border-t">
                {showSubmitReview && (
                  <Button type="button" variant="secondary" size="sm" onClick={() => setReviewMode("submit")}>
                    <Send className="h-3.5 w-3.5 mr-1.5" /> Submit for Review
                  </Button>
                )}
                {showReviewActions && (
                  <>
                    <Button type="button" size="sm" onClick={() => setReviewMode("approve")}>
                      <CheckCircle className="h-3.5 w-3.5 mr-1.5" /> Approve
                    </Button>
                    <Button type="button" variant="destructive" size="sm" onClick={() => setReviewMode("reject")}>
                      <XCircle className="h-3.5 w-3.5 mr-1.5" /> Reject
                    </Button>
                  </>
                )}
              </div>
            )}

            <SubtaskEditor
              subtasks={subtasks}
              onChange={(next) => {
                subtasksDirty.current = true;
                setSubtasks(next);
              }}
              disabled={saving || aiBusy === "subtasks"}
              showCompleted
            />

            <div className="pt-2 border-t">
              <TaskLinkedPrsSection
                taskId={task.id}
                issueKey={formatIssueKey(
                  (() => {
                    const matched = projects.find((p) => p.id === (projectId || task.project_id));
                    if (matched) return deriveProjectIdentifier(matched.name, matched.identifier);
                    return task.project_name ? deriveProjectIdentifier(task.project_name) : "TSK";
                  })(),
                  task.id,
                )}
                className="border-t-0 pt-0"
              />
            </div>

            <div className="pt-2 border-t">
              <TaskAttachments taskId={task.id} />
            </div>
          </div>
            <div className={cn(
              "min-h-0 flex-1 flex-col bg-muted/20 lg:flex lg:border-l",
              pane === "details" ? "hidden" : "flex",
            )}>
              <TaskDiscussion
                taskId={task.id}
                currentUserId={user?.id ?? null}
                currentUserName={user?.profile?.name ?? null}
                fallbackParticipants={fallbackParticipants}
                taskTitle={title}
                taskDescription={description}
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
            <Button variant="outline" className="h-11" onClick={onClose}>Cancel</Button>
            <Button className="h-11" onClick={handleSave} disabled={saving || (canEdit && assignees.length === 0)}>
              {saving ? "Saving…" : canEdit ? "Save changes" : "Update status"}
            </Button>
          </div>
        </div>
      </div>

      {reviewMode && (
        <TaskReviewDialog
          open={!!reviewMode}
          onOpenChange={(o) => { if (!o) setReviewMode(null); }}
          task={task}
          mode={reviewMode}
          onDone={() => {
            setReviewMode(null);
            onSaved?.();
            onClose();
          }}
        />
      )}

      <ExtendTaskDueDateDialog
        task={{ ...task, due_date: displayDueDate }}
        open={showExtendDue}
        onOpenChange={setShowExtendDue}
        onExtended={(newDueDate) => {
          setDisplayDueDate(newDueDate);
          onSaved?.();
        }}
      />
    </>
  );
};

export default EditTaskModal;
