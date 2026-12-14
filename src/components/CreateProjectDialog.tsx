import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { isProjectIcon, ProjectMark } from "@/components/project/ProjectMark";
import { cn } from "@/lib/utils";
import {
  PROJECT_COLOR_PRESETS,
  PROJECT_ICON_PRESETS,
  PROJECT_VIEWS,
  type ProjectFlowMode,
  type ProjectRow,
  type ProjectView,
} from "@/lib/projects";
import { useProjectMutations } from "@/hooks/useProjects";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { parseNonNegativeNumber } from "@/lib/projectBudget";
import { toast } from "sonner";

interface CreateProjectDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project?: ProjectRow | null;
  onSaved?: (project: ProjectRow) => void;
}

export function CreateProjectDialog({ open, onOpenChange, project, onSaved }: CreateProjectDialogProps) {
  const { user } = useAuth();
  const { create, update } = useProjectMutations();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [icon, setIcon] = useState("folder");
  const [color, setColor] = useState("#0D9488");
  const [departmentId, setDepartmentId] = useState("");
  const [defaultView, setDefaultView] = useState<ProjectView>("board");
  const [flowMode, setFlowMode] = useState<ProjectFlowMode>("parallel");
  const [startDate, setStartDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [budgetAmount, setBudgetAmount] = useState("");
  const [budgetCurrency, setBudgetCurrency] = useState("INR");
  const [allocatedHours, setAllocatedHours] = useState("");
  const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(project?.name || "");
    setDescription(project?.description || "");
    setIcon(isProjectIcon(project?.icon) ? project.icon : "folder");
    setColor(project?.color || "#0D9488");
    setDepartmentId(project?.department_id || "");
    setDefaultView(project?.default_view || "board");
    setFlowMode(project?.flow_mode || "parallel");
    setStartDate(project?.start_date || "");
    setDueDate(project?.due_date || "");
    setBudgetAmount(project?.budget_amount != null ? String(project.budget_amount) : "");
    setBudgetCurrency(project?.budget_currency || "INR");
    setAllocatedHours(project?.allocated_hours != null ? String(project.allocated_hours) : "");
    supabase.from("departments").select("id, name").order("name").then(({ data }) => {
      setDepartments(data || []);
    });
  }, [open, project]);

  const handleSave = async () => {
    if (!name.trim()) {
      toast.error("Project name is required");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        description: description.trim() || null,
        icon,
        color,
        department_id: departmentId || null,
        default_view: defaultView,
        flow_mode: flowMode,
        start_date: startDate || null,
        due_date: dueDate || null,
        budget_amount: parseNonNegativeNumber(budgetAmount),
        budget_currency: budgetCurrency.trim() || "INR",
        allocated_hours: parseNonNegativeNumber(allocatedHours),
      };
      const saved = project
        ? await update(project.id, payload)
        : await create({
            ...payload,
            organization_id: user?.profile?.organization_id || user?.organization?.id || null,
            created_by: user?.id || null,
          });
      toast.success(project ? "Project updated" : "Project created");
      onSaved?.(saved);
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save project");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{project ? "Edit project" : "New project"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="project-name">Name *</Label>
            <Input
              id="project-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Website redesign"
              autoFocus
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="project-desc">Description</Label>
            <Textarea
              id="project-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              placeholder="What this space is for"
              className="resize-none"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Icon</Label>
            <div className="flex flex-wrap gap-1.5">
              {PROJECT_ICON_PRESETS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setIcon(key)}
                  className={cn(
                    "h-11 w-11 rounded-lg border hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    icon === key ? "border-primary bg-primary/5" : "border-transparent bg-muted/50",
                  )}
                  aria-label={`${key} icon`}
                  aria-pressed={icon === key}
                >
                  <ProjectMark icon={key} color={color} className="mx-auto h-8 w-8" />
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Color</Label>
            <div className="flex flex-wrap gap-2">
              {PROJECT_COLOR_PRESETS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`Color ${c}`}
                  className={cn(
                    "w-7 h-7 rounded-full border-2 transition-all",
                    color === c ? "border-foreground scale-110" : "border-transparent",
                  )}
                  style={{ backgroundColor: c }}
                  onClick={() => setColor(c)}
                />
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Department</Label>
              <Select value={departmentId || "none"} onValueChange={(v) => setDepartmentId(v === "none" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="Optional" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">None</SelectItem>
                  {departments.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Default view</Label>
              <Select value={defaultView} onValueChange={(v) => setDefaultView(v as ProjectView)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PROJECT_VIEWS.map((v) => (
                    <SelectItem key={v} value={v} className="capitalize">{v}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label>Start date</Label>
              <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Due date</Label>
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="project-budget">Budget</Label>
              <div className="flex gap-1.5">
                <Input
                  id="project-budget-currency"
                  value={budgetCurrency}
                  onChange={(e) => setBudgetCurrency(e.target.value.toUpperCase())}
                  className="w-16"
                  aria-label="Budget currency"
                />
                <Input
                  id="project-budget"
                  type="number"
                  min="0"
                  step="0.01"
                  value={budgetAmount}
                  onChange={(e) => setBudgetAmount(e.target.value)}
                  placeholder="0"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="project-allocated-hours">Allocated hours</Label>
              <Input
                id="project-allocated-hours"
                type="number"
                min="0"
                step="0.5"
                value={allocatedHours}
                onChange={(e) => setAllocatedHours(e.target.value)}
                placeholder="0"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Work flow</Label>
            <Select value={flowMode} onValueChange={(v) => setFlowMode(v as ProjectFlowMode)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="parallel">Parallel — any task can be next</SelectItem>
                <SelectItem value="sequential">Sequential — first incomplete section is current</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={() => void handleSave()} disabled={saving}>
            {saving ? "Saving…" : project ? "Update" : "Create"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
