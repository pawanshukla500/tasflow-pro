import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  PROJECT_COLOR_PRESETS,
  PROJECT_ICON_PRESETS,
  PROJECT_VIEWS,
  type ProjectFlowMode,
  type ProjectRow,
  type ProjectView,
} from "@/lib/projects";
import {
  deriveProjectIdentifier,
  HEALTH_META,
  LIFECYCLE_META,
  normalizeProjectHealth,
  normalizeProjectLifecycleStatus,
  normalizeProjectTier,
  PROJECT_HEALTH_STATUSES,
  PROJECT_LIFECYCLE_STATUSES,
  PROJECT_PRIORITY_TIERS,
  TIER_META,
  type ProjectHealthStatus,
  type ProjectLifecycleStatus,
  type ProjectPriorityTier,
} from "@/lib/hulyTracker";
import { HulyPriorityIcon, ProjectGlyph, ProjectLifecycleIcon } from "@/components/HulyIcons";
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
  const [identifier, setIdentifier] = useState("");
  const [identifierTouched, setIdentifierTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [icon, setIcon] = useState("rocket");
  const [color, setColor] = useState("#3364E2");
  const [priorityTier, setPriorityTier] = useState<ProjectPriorityTier>("P1");
  const [lifecycleStatus, setLifecycleStatus] = useState<ProjectLifecycleStatus>("created");
  const [healthStatus, setHealthStatus] = useState<ProjectHealthStatus>("on_track");
  const [departmentId, setDepartmentId] = useState("");
  const [defaultView, setDefaultView] = useState<ProjectView>("overview");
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
    setIdentifier(project?.identifier || (project?.name ? deriveProjectIdentifier(project.name) : ""));
    setIdentifierTouched(Boolean(project?.identifier));
    setDescription(project?.description || "");
    setIcon(project?.icon || "rocket");
    setColor(project?.color || "#3364E2");
    setPriorityTier(normalizeProjectTier(project?.priority_tier));
    setLifecycleStatus(normalizeProjectLifecycleStatus(project?.lifecycle_status));
    setHealthStatus(normalizeProjectHealth(project?.health_status));
    setDepartmentId(project?.department_id || "");
    setDefaultView(project?.default_view || "overview");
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

  const handleNameChange = (val: string) => {
    setName(val);
    if (!identifierTouched) {
      setIdentifier(val.trim() ? deriveProjectIdentifier(val) : "");
    }
  };

  const handleSave = async () => {
    if (!name.trim()) {
      toast.error("Project name is required");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        identifier: deriveProjectIdentifier(name, identifier),
        priority_tier: priorityTier,
        lifecycle_status: lifecycleStatus,
        health_status: lifecycleStatus === "completed" ? "completed" : healthStatus,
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
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-[16px] font-semibold">
            {project ? "Edit project" : "New project"}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid grid-cols-[1fr_110px] gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="project-name" className="text-xs">Name *</Label>
              <Input
                id="project-name"
                value={name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder="e.g. Marketplace Fulfillment"
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="project-identifier" className="text-xs">Key</Label>
              <Input
                id="project-identifier"
                value={identifier}
                onChange={(e) => {
                  setIdentifierTouched(true);
                  setIdentifier(e.target.value.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 5));
                }}
                placeholder="OPS"
                className="font-mono uppercase"
              />
            </div>
          </div>

          {/* Huly P0 / P1 / P2 / P3 Priority Tier Segregation */}
          <div className="space-y-1.5">
            <Label className="text-xs">Project Priority Tier (Segregation)</Label>
            <div className="grid grid-cols-4 gap-1.5">
              {PROJECT_PRIORITY_TIERS.map((tier) => {
                const meta = TIER_META[tier];
                const selected = priorityTier === tier;
                return (
                  <button
                    key={tier}
                    type="button"
                    onClick={() => setPriorityTier(tier)}
                    className={cn(
                      "flex items-center justify-center gap-1.5 rounded-md border px-2 py-2 text-xs font-medium transition-colors cursor-pointer",
                      selected
                        ? cn(meta.bgClass, meta.textClass, meta.borderClass, "ring-1 ring-inset ring-current/25")
                        : "border-border bg-background/50 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <HulyPriorityIcon priority={tier} className="h-3.5 w-3.5" />
                    <span className="font-mono font-semibold">{tier}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-muted-foreground">{TIER_META[priorityTier].description}</p>
          </div>

          {/* Project Lifecycle Status: Created / Working / Completed */}
          <div className="space-y-1.5">
            <Label className="text-xs">Project Status</Label>
            <div className="grid grid-cols-3 gap-1.5">
              {PROJECT_LIFECYCLE_STATUSES.map((st) => {
                const meta = LIFECYCLE_META[st];
                const selected = lifecycleStatus === st;
                return (
                  <button
                    key={st}
                    type="button"
                    data-testid={`project-lifecycle-${st}`}
                    onClick={() => setLifecycleStatus(st)}
                    className={cn(
                      "flex items-center justify-center gap-1.5 rounded-md border px-2 py-2 text-xs font-medium transition-colors cursor-pointer",
                      selected
                        ? cn(meta.badgeClass, "ring-1 ring-inset ring-current/25")
                        : "border-border bg-background/50 text-muted-foreground hover:bg-muted/60 hover:text-foreground",
                    )}
                  >
                    <ProjectLifecycleIcon status={st} className="h-3.5 w-3.5" />
                    <span>{meta.label}</span>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-muted-foreground">{LIFECYCLE_META[lifecycleStatus].description}</p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="project-desc" className="text-xs">Charter / Description</Label>
            <Textarea
              id="project-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              placeholder="Scope, key outcomes, and working ownership"
              className="resize-none text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Health Status</Label>
              <Select value={healthStatus} onValueChange={(v) => setHealthStatus(v as ProjectHealthStatus)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {PROJECT_HEALTH_STATUSES.map((hs) => (
                    <SelectItem key={hs} value={hs}>
                      <span className="inline-flex items-center gap-2">
                        <span className={cn("h-2 w-2 rounded-full", HEALTH_META[hs].dotClass)} />
                        {HEALTH_META[hs].label}
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Default View</Label>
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
              <Label className="text-xs">Icon</Label>
              <div className="flex flex-wrap gap-1">
                {PROJECT_ICON_PRESETS.map((iconKey) => (
                  <button
                    key={iconKey}
                    type="button"
                    onClick={() => setIcon(iconKey)}
                    className={cn(
                      "h-8 w-8 rounded-md border flex items-center justify-center hover:bg-muted transition-colors cursor-pointer",
                      icon === iconKey ? "border-primary ring-1 ring-primary/30 bg-primary/8 text-primary" : "border-transparent bg-muted/50 text-muted-foreground",
                    )}
                    aria-label={`Icon ${iconKey}`}
                  >
                    <ProjectGlyph icon={iconKey} className="h-4 w-4" />
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Color</Label>
              <div className="flex flex-wrap gap-1.5 pt-1">
                {PROJECT_COLOR_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-label={`Color ${c}`}
                    className={cn(
                      "w-6 h-6 rounded-full border-2 transition-transform cursor-pointer",
                      color === c ? "border-foreground scale-110" : "border-transparent",
                    )}
                    style={{ backgroundColor: c }}
                    onClick={() => setColor(c)}
                  />
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Department</Label>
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
              <Label className="text-xs">Work flow</Label>
              <Select value={flowMode} onValueChange={(v) => setFlowMode(v as ProjectFlowMode)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="parallel">Parallel (any task can be next)</SelectItem>
                  <SelectItem value="sequential">Sequential (ordered milestones)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs">Start date</Label>
              <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Target due date</Label>
              <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="project-budget" className="text-xs">Budget</Label>
              <div className="flex gap-1.5">
                <Input
                  id="project-budget-currency"
                  value={budgetCurrency}
                  onChange={(e) => setBudgetCurrency(e.target.value.toUpperCase())}
                  className="w-16 font-mono text-xs"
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
              <Label htmlFor="project-allocated-hours" className="text-xs">Allocated hours</Label>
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
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button size="sm" onClick={() => void handleSave()} disabled={saving}>
            {saving ? "Saving…" : project ? "Save changes" : "Create project"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
