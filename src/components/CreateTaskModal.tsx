import { useState, useEffect, useRef, useMemo } from "react";
import { addDays, format, startOfDay } from "date-fns";
import {
  X, CalendarIcon, Paperclip, FileIcon, Loader2,
  Users, Search, ChevronDown, Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { invokeEdgeFunction } from "@/lib/edgeFunctions";
import { SEND_EMAIL_ON_TASK_CREATE } from "@/lib/taskAssignmentNotify";
import { useAuth } from "@/contexts/AuthContext";
import { toast } from "sonner";
import SubtaskEditor, { type SubtaskDraft } from "@/components/SubtaskEditor";
import { EntityLookupField } from "@/components/EntityLookupField";
import { HulyPriorityIcon, ProjectGlyph } from "@/components/HulyIcons";
import { useProjectSections } from "@/hooks/useProjectSections";
import { resolveTaskContainerAssignment, sectionIdForProject } from "@/lib/projectLookup";
import { isUnknownColumnError, omitTaskHourColumns, parseNonNegativeNumber } from "@/lib/projectBudget";

interface CreateTaskModalProps {
  onClose: () => void;
  onCreated?: (createdTaskId?: string) => void;
  initialStatus?: string;
  initialProjectId?: string | null;
  initialTitle?: string;
  initialDescription?: string;
  initialDueDate?: Date;
  initialDueTime?: string;
  initialPriority?: Priority;
  initialAssignees?: string[];
  previewUsers?: UserOption[];
  previewProjects?: ProjectOption[];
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

interface DeptOption { id: string; name: string; }
interface UserOption { id: string; name: string; department_id: string | null; }
interface ProjectOption { id: string; name: string; icon: string; color: string; }

const CreateTaskModal = ({
  onClose,
  onCreated,
  initialStatus,
  initialProjectId,
  initialTitle,
  initialDescription,
  initialDueDate,
  initialDueTime,
  initialPriority,
  initialAssignees,
  previewUsers,
  previewProjects,
}: CreateTaskModalProps) => {
  const { user } = useAuth();
  const [priority, setPriority] = useState<Priority>(initialPriority || "medium");
  const [title, setTitle] = useState(initialTitle || "");
  const [description, setDescription] = useState(initialDescription || "");
  const [assignees, setAssignees] = useState<string[]>(initialAssignees || []);
  const [deptId, setDeptId] = useState("");
  const [projectId, setProjectId] = useState(initialProjectId || "");
  const [sectionId, setSectionId] = useState("");
  const [estimatedHours, setEstimatedHours] = useState("");
  const [loggedHours, setLoggedHours] = useState("");
  const [dueDate, setDueDate] = useState<Date | undefined>(initialDueDate);
  const [dueTime, setDueTime] = useState<string>(initialDueTime || "");
  const [status, setStatus] = useState(initialStatus || "todo");
  const [frequency, setFrequency] = useState<string>("none");
  const [saving, setSaving] = useState(false);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [subtasks, setSubtasks] = useState<SubtaskDraft[]>([]);
  const [assigneeSearch, setAssigneeSearch] = useState("");
  const [requiresReview, setRequiresReview] = useState(false);
  const [reviewerUserId, setReviewerUserId] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const [departments, setDepartments] = useState<DeptOption[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>(previewProjects || []);
  const [users, setUsers] = useState<UserOption[]>(previewUsers || []);
  const { sections } = useProjectSections(projectId || undefined);
  const projectLocked = !!initialProjectId;

  useEffect(() => {
    if (!projectLocked || sectionId || sections.length === 0) return;
    setSectionId(sections[0].id);
  }, [projectLocked, sections, sectionId]);

  useEffect(() => {
    Promise.all([
      supabase.from("departments").select("id, name").order("name"),
      supabase.from("profiles").select("id, name, department_id").eq("active", true).order("name"),
      supabase.from("projects").select("id, name, icon, color").eq("status", "active").order("name"),
    ]).then(([d, u, p]) => {
      setDepartments(d.data || []);
      setUsers((u.data && u.data.length > 0 ? u.data : previewUsers) || []);
      setProjects(((p.data && p.data.length > 0 ? p.data : previewProjects) || []) as ProjectOption[]);
    });
  }, []);

  useEffect(() => {
    setProjectId(initialProjectId || "");
  }, [initialProjectId]);

  const assignableUsers = users;

  useEffect(() => {
    if (assignees.length === 0) return;
    const primary = assignableUsers.find((u) => u.id === assignees[0]);
    if (primary?.department_id) setDeptId(primary.department_id);
  }, [assignees, assignableUsers]);

  const filteredUsers = assignableUsers.filter((u) =>
    u.name.toLowerCase().includes(assigneeSearch.toLowerCase()),
  );

  const today = useMemo(() => startOfDay(new Date()), []);
  const tomorrow = useMemo(() => addDays(today, 1), [today]);
  const nextWeek = useMemo(() => addDays(today, 7), [today]);

  const isSameDay = (a?: Date, b?: Date) =>
    !!a && !!b && format(a, "yyyy-MM-dd") === format(b, "yyyy-MM-dd");

  const duePreset = isSameDay(dueDate, today)
    ? "today"
    : isSameDay(dueDate, tomorrow)
      ? "tomorrow"
      : isSameDay(dueDate, nextWeek)
        ? "week"
        : dueDate
          ? "custom"
          : "none";

  const extrasCount = useMemo(() => {
    let n = 0;
    if (status !== (initialStatus || "todo")) n += 1;
    if (deptId) n += 1;
    if (frequency !== "none") n += 1;
    if (requiresReview) n += 1;
    if (subtasks.some((s) => s.title.trim())) n += 1;
    if (pendingFiles.length > 0) n += 1;
    if (dueTime) n += 1;
    return n;
  }, [status, initialStatus, deptId, frequency, requiresReview, subtasks, pendingFiles, dueTime]);

  const canCreate = title.trim().length > 0 && assignees.length > 0 && !saving;

  const handleCreate = async () => {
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
      const orgId = (user?.profile as { organization_id?: string | null } | undefined)?.organization_id;
      const insertRow: Record<string, unknown> = {
        title: title.trim(),
        description: description || null,
        priority,
        status,
        department_id: deptId || null,
        organization_id: orgId || null,
        due_date: dueDate ? format(dueDate, "yyyy-MM-dd") : null,
        due_time: dueTime || null,
        created_by: user?.id || null,
        frequency,
        requires_review: requiresReview,
        reviewer_user_id: requiresReview && reviewerUserId ? reviewerUserId : null,
      };
      if (initialProjectId) insertRow.project_id = initialProjectId;
      else if (projectId) insertRow.project_id = projectId;
      const estimated = parseNonNegativeNumber(estimatedHours);
      const logged = parseNonNegativeNumber(loggedHours);
      if (estimated != null) insertRow.estimated_hours = estimated;
      if (logged != null) insertRow.logged_hours = logged;
      const assignedProjectId = initialProjectId || projectId || null;
      const container = resolveTaskContainerAssignment({
        projectId: assignedProjectId,
        sectionId: sectionId || null,
        projects,
        sections,
        projectsLoaded: projects.length > 0 || !assignedProjectId,
      });
      if (!container.ok) {
        toast.error(container.error);
        setSaving(false);
        return;
      }
      if (container.sectionId) insertRow.section_id = container.sectionId;
      let { data: task, error } = await supabase.from("tasks").insert(insertRow as never).select("id").single();
      if (error && isUnknownColumnError(error.message) && ("estimated_hours" in insertRow || "logged_hours" in insertRow)) {
        ({ data: task, error } = await supabase
          .from("tasks")
          .insert(omitTaskHourColumns(insertRow) as never)
          .select("id")
          .single());
      }

      if (error) throw error;

      if (assignees.length > 0 && task) {
        const rows = assignees.map(uid => ({ task_id: task.id, user_id: uid }));
        const { error: assigneeError } = await supabase.from("task_assignees").insert(rows);
        if (assigneeError) {
          await supabase.from("tasks").delete().eq("id", task.id);
          throw assigneeError;
        }
        try {
          await invokeEdgeFunction("notify-task-assigned", {
            body: {
              taskId: task.id,
              assigneeUserIds: assignees,
              assignedByName: user?.profile?.name || user?.email || "A teammate",
              sendEmail: SEND_EMAIL_ON_TASK_CREATE,
            },
          });
        } catch (notifyErr) {
          console.warn("notify-task-assigned failed", notifyErr);
        }
      }

      const subtaskRows = subtasks
        .map((s) => s.title.trim())
        .filter(Boolean)
        .map((stTitle, position) => ({ task_id: task!.id, title: stTitle, position }));
      if (subtaskRows.length > 0) {
        const { error: subErr } = await supabase.from("task_subtasks").insert(subtaskRows);
        if (subErr) console.warn("Subtasks insert failed:", subErr.message);
      }

      if (pendingFiles.length > 0 && task) {
        const files = pendingFiles;
        const taskId = task.id;
        (async () => {
          for (const file of files) {
            try {
              const form = new FormData();
              form.append("file", file);
              form.append("folder", "task-attachments");
              const up = await invokeEdgeFunction<{ url?: string; path?: string }>("firebase-upload", { body: form });
              await supabase.from("task_attachments").insert({
                task_id: taskId,
                uploaded_by: user?.id,
                file_name: file.name,
                file_url: up.url,
                file_path: up.path,
                mime_type: file.type || null,
                size_bytes: file.size,
              });
            } catch (e: unknown) {
              const message = e instanceof Error ? e.message : String(e);
              toast.error(`Attachment "${file.name}" failed: ${message}`);
            }
          }
          window.dispatchEvent(new CustomEvent("task:created", { detail: { taskId } }));
        })();
      }

      toast.success(
        assignees.length > 0
          ? `Task created and ${assignees.length} assignee${assignees.length === 1 ? "" : "s"} notified`
          : "Task created",
      );
      onCreated?.(task?.id);
      onClose();
      if (!pendingFiles.length) {
        window.dispatchEvent(new CustomEvent("task:created", { detail: { taskId: task?.id } }));
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to create task";
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleEsc);
    return () => window.removeEventListener("keydown", handleEsc);
  }, [onClose]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canCreate) {
      e.preventDefault();
      void handleCreate();
    }
  };

  return (
    <>
      <div className="modal-scrim" onClick={onClose} />
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4">
        <div
          className="bg-card rounded-xl border border-border w-full max-w-lg max-h-[92vh] flex flex-col animate-fade-in overflow-hidden"
          onKeyDown={onKeyDown}
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-task-title"
        >
          <div className="flex items-start justify-between gap-3 px-5 py-4 border-b">
            <div className="min-w-0">
              <h2 id="create-task-title" className="text-lg font-bold text-foreground tracking-tight">
                New Task
              </h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Title and assignee required. Press Ctrl+Enter to create.
              </p>
            </div>
            <Button variant="ghost" size="icon" className="shrink-0" onClick={onClose} aria-label="Close">
              <X className="h-4 w-4" />
            </Button>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            {/* Essentials */}
            <div className="space-y-1.5">
              <Label htmlFor="title">Title *</Label>
              <Input
                id="title"
                placeholder="What needs to be done?"
                value={title}
                onChange={e => setTitle(e.target.value)}
                autoFocus
                className="h-11 text-base font-medium"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="description">Description</Label>
              <EntityLookupField
                id="description"
                value={description}
                onChange={setDescription}
                rows={2}
                placeholder="Optional context. Type [[ to look up a task or project."
                className="resize-none min-h-[64px]"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label>Assign to *</Label>
                {user?.id && assignableUsers.some((u) => u.id === user.id) && (
                  <button
                    type="button"
                    onClick={() => {
                      const selfUser = assignableUsers.find((u) => u.id === user.id);
                      setAssignees((prev) =>
                        prev.includes(user.id) ? prev.filter((id) => id !== user.id) : [...prev, user.id],
                      );
                      if (selfUser?.department_id) setDeptId(selfUser.department_id);
                    }}
                    className={cn(
                      "rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors cursor-pointer",
                      assignees.includes(user.id)
                        ? "border-primary/40 bg-primary/12 text-primary"
                        : "border-border bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {assignees.includes(user.id) ? "Assigned to me" : "+ Assign to me"}
                  </button>
                )}
              </div>

              {/* 1-click quick-pick chips for fast single-task assignment */}
              {assignableUsers.length > 0 && (
                <div className="flex flex-wrap gap-1.5" aria-label="Quick assign teammates">
                  {assignableUsers.slice(0, 6).map((u) => {
                    const selected = assignees.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setAssignees((prev) => {
                            const next = selected ? prev.filter((id) => id !== u.id) : [...prev, u.id];
                            if (!selected && u.department_id) setDeptId(u.department_id);
                            return next;
                          });
                        }}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs transition-colors cursor-pointer",
                          selected
                            ? "border-primary bg-primary/12 text-primary font-medium"
                            : "border-border bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground",
                        )}
                      >
                        {selected && <Check className="h-3 w-3" />}
                        <span className="truncate max-w-[120px]">
                          {u.name}
                          {u.id === user?.id ? " (you)" : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="w-full justify-start font-normal h-auto min-h-10 py-2">
                    {assignees.length === 0 ? (
                      <span className="text-muted-foreground flex items-center gap-2 text-xs">
                        <Users className="h-3.5 w-3.5" />
                        Search or select from all teammates
                      </span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {assignees.map(id => {
                          const u = users.find(x => x.id === id);
                          return (
                            <Badge key={id} variant="secondary" className="text-xs gap-1 pr-1">
                              <span>{u?.name || "Unknown"}</span>
                              <span
                                role="button"
                                tabIndex={0}
                                aria-label={`Remove ${u?.name || "assignee"}`}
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
                          );
                        })}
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
                        className="pl-8 h-8 text-sm"
                      />
                    </div>
                  </div>
                  <div className="overflow-y-auto p-2 space-y-0.5 flex-1">
                    {filteredUsers.length === 0 ? (
                      <p className="text-xs text-muted-foreground px-2 py-3 text-center">No members found</p>
                    ) : filteredUsers.map(u => {
                      const checked = assignees.includes(u.id);
                      return (
                        <label key={u.id} className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-muted cursor-pointer">
                          <Checkbox checked={checked} onCheckedChange={(c) => {
                            setAssignees(prev => {
                              const next = c ? [...prev, u.id] : prev.filter(x => x !== u.id);
                              if (c && u.department_id) setDeptId(u.department_id);
                              return next;
                            });
                          }} />
                          <span className="text-sm">{u.name}</span>
                          {checked && <Check className="h-3.5 w-3.5 ml-auto text-primary" />}
                        </label>
                      );
                    })}
                  </div>
                </PopoverContent>
              </Popover>
              <p className="text-[11px] text-muted-foreground">
                Assignees receive instant email, WhatsApp, and in-app alerts.
              </p>
            </div>

            <div className="space-y-1.5">
              <Label>Project</Label>
              <Select
                value={projectId || "none"}
                onValueChange={(v) => {
                  const next = v === "none" ? "" : v;
                  setProjectId(next);
                  setSectionId((prev) => sectionIdForProject(prev, next || null, sections) || "");
                }}
                disabled={projectLocked}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Optional space for this work" />
                </SelectTrigger>
                <SelectContent>
                  {!projectLocked && <SelectItem value="none">No project</SelectItem>}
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
            </div>

            {projectId && sections.length > 0 && (
              <div className="space-y-1.5">
                <Label>Section</Label>
                <Select value={sectionId || "none"} onValueChange={(v) => setSectionId(v === "none" ? "" : v)}>
                  <SelectTrigger>
                    <SelectValue placeholder="Optional section" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No section</SelectItem>
                    {sections.map((s) => (
                      <SelectItem key={s.id} value={s.id}>{s.title}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Due date</Label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: "today", label: "Today", date: today },
                    { id: "tomorrow", label: "Tomorrow", date: tomorrow },
                    { id: "week", label: "Next week", date: nextWeek },
                  ].map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      aria-pressed={duePreset === preset.id}
                      onClick={() => setDueDate(duePreset === preset.id ? undefined : preset.date)}
                      className={cn(
                        "min-h-11 px-3 rounded-lg text-xs font-medium border transition-colors",
                        duePreset === preset.id
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground",
                      )}
                    >
                      {preset.label}
                    </button>
                  ))}
                  <Popover>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        aria-pressed={duePreset === "custom"}
                        className={cn(
                          "inline-flex min-h-11 items-center gap-1 px-3 rounded-lg text-xs font-medium border transition-colors",
                          duePreset === "custom"
                            ? "bg-primary text-primary-foreground border-primary"
                            : "bg-background text-muted-foreground hover:border-primary/40 hover:text-foreground",
                        )}
                      >
                        <CalendarIcon className="h-3 w-3" />
                        {duePreset === "custom" && dueDate ? format(dueDate, "MMM d") : "Pick"}
                      </button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" align="start">
                      <Calendar
                        mode="single"
                        selected={dueDate}
                        onSelect={setDueDate}
                        initialFocus
                        className={cn("p-3 pointer-events-auto")}
                      />
                      {dueDate && (
                        <div className="border-t p-2">
                          <Button type="button" variant="ghost" size="sm" className="w-full" onClick={() => { setDueDate(undefined); setDueTime(""); }}>
                            Clear due date
                          </Button>
                        </div>
                      )}
                    </PopoverContent>
                  </Popover>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label>Priority (P0 to P3)</Label>
                <div className="grid grid-cols-2 gap-1.5">
                  {priorities.map(p => (
                    <button
                      key={p.value}
                      type="button"
                      aria-pressed={priority === p.value}
                      onClick={() => setPriority(p.value)}
                      className={cn(
                        "min-h-10 px-2.5 rounded-lg text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer",
                        priority === p.value
                          ? priorityColorMap[p.value]
                          : "bg-background border border-border text-muted-foreground hover:border-primary/30 hover:text-foreground",
                      )}
                    >
                      <HulyPriorityIcon priority={p.tier} />
                      <span>{p.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Progressive disclosure for secondary fields */}
            <Collapsible open={moreOpen} onOpenChange={setMoreOpen}>
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center justify-between rounded-xl border bg-muted/20 px-3.5 text-left hover:bg-muted/40 transition-colors"
                >
                  <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                    More options
                    {extrasCount > 0 && (
                      <Badge variant="secondary" className="h-5 px-1.5 text-[10px]">{extrasCount}</Badge>
                    )}
                  </span>
                  <ChevronDown className={cn("h-4 w-4 text-muted-foreground transition-transform", moreOpen && "rotate-180")} />
                </button>
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-4 pt-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Department</Label>
                    <Select value={deptId} onValueChange={setDeptId}>
                      <SelectTrigger><SelectValue placeholder="Auto from assignee" /></SelectTrigger>
                      <SelectContent>
                        {departments.map(d => (
                          <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Status</Label>
                    <Select value={status} onValueChange={setStatus}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="todo">To Do</SelectItem>
                        <SelectItem value="in_progress">In Progress</SelectItem>
                        <SelectItem value="pending_review">Pending Review</SelectItem>
                        <SelectItem value="done">Done</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Time</Label>
                    <Input type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="create-estimated-hours">Estimated hours</Label>
                    <Input
                      id="create-estimated-hours"
                      type="number"
                      min="0"
                      step="0.5"
                      value={estimatedHours}
                      onChange={(e) => setEstimatedHours(e.target.value)}
                      placeholder="0"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="create-logged-hours">Logged hours</Label>
                    <Input
                      id="create-logged-hours"
                      type="number"
                      min="0"
                      step="0.5"
                      value={loggedHours}
                      onChange={(e) => setLoggedHours(e.target.value)}
                      placeholder="0"
                    />
                  </div>
                  <div className="space-y-1.5">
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
                </div>
                {frequency !== "none" && (
                  <p className="text-[11px] text-muted-foreground -mt-2">
                    A new task auto-creates each time this one is completed.
                  </p>
                )}

                <div className="rounded-lg border bg-background p-3 space-y-3">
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
                      <p className="text-sm font-medium">Requires review before completion</p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Assignee submits for review; only the reviewer or creator can mark it done.
                      </p>
                    </div>
                  </label>
                  {requiresReview && (
                    <div className="space-y-1.5 pl-6">
                      <Label>Reviewer</Label>
                      <Select
                        value={reviewerUserId || user?.id || ""}
                        onValueChange={setReviewerUserId}
                      >
                        <SelectTrigger><SelectValue placeholder="Defaults to you" /></SelectTrigger>
                        <SelectContent>
                          {assignableUsers.map((u) => (
                            <SelectItem key={u.id} value={u.id}>{u.name}{u.id === user?.id ? " (you)" : ""}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}
                </div>

                <div className="rounded-lg border bg-background p-3">
                  <SubtaskEditor subtasks={subtasks} onChange={setSubtasks} disabled={saving} />
                </div>

                <div className="space-y-2 rounded-lg border bg-background p-3">
                  <div className="flex items-center justify-between">
                    <Label>Attachments</Label>
                    <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
                      <Paperclip className="h-3.5 w-3.5 mr-1.5" /> Add files
                    </Button>
                    <input
                      ref={fileRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files) setPendingFiles((prev) => [...prev, ...Array.from(e.target.files!)]);
                        if (fileRef.current) fileRef.current.value = "";
                      }}
                    />
                  </div>
                  {pendingFiles.length > 0 && (
                    <ul className="space-y-1.5">
                      {pendingFiles.map((f, i) => (
                        <li key={i} className="flex items-center gap-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-sm">
                          <FileIcon className="h-4 w-4 text-muted-foreground shrink-0" />
                          <span className="flex-1 truncate">{f.name}</span>
                          <span className="text-xs text-muted-foreground">{(f.size / 1024).toFixed(1)} KB</span>
                          <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => setPendingFiles(prev => prev.filter((_, idx) => idx !== i))}>
                            <X className="h-3.5 w-3.5" />
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-[11px] text-muted-foreground">Files upload after the task is created.</p>
                </div>
              </CollapsibleContent>
            </Collapsible>
          </div>

          <div className="flex items-center justify-end gap-2 px-5 py-3.5 border-t bg-muted/30">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button onClick={handleCreate} disabled={!canCreate} className="min-w-[120px]">
              {saving ? (<><Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> Creating…</>) : "Create Task"}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
};

export default CreateTaskModal;
