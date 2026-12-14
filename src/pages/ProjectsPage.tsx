import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Archive, FolderKanban, MoreHorizontal, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/PageHeader";
import { EmptyState } from "@/components/EmptyState";
import { CreateProjectDialog } from "@/components/CreateProjectDialog";
import { ProjectMark } from "@/components/project/ProjectMark";
import { useProjects, useProjectMutations } from "@/hooks/useProjects";
import { supabase } from "@/integrations/supabase/client";
import { type ProjectRow, type ProjectStatusBreakdown, type ProjectWithStats } from "@/lib/projects";
import { pipelineStatusOf } from "@/lib/projectPipeline";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";

export default function ProjectsPage() {
  const navigate = useNavigate();
  const [showArchived, setShowArchived] = useState(false);
  const { projects, loading } = useProjects(showArchived);
  const { archive } = useProjectMutations();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ProjectRow | null>(null);

  const { data: taskCounts } = useQuery({
    queryKey: ["project-task-counts"],
    queryFn: async () => {
      const { data, error } = await supabase.from("tasks").select("project_id, status");
      if (error) {
        if (/does not exist|42703|PGRST205|schema cache/i.test(error.message)) {
          return new Map<string, ProjectStatusBreakdown>();
        }
        throw error;
      }
      const empty = (): ProjectStatusBreakdown => ({
        todo: 0,
        in_progress: 0,
        pending_review: 0,
        done: 0,
        blocked: 0,
      });
      const map = new Map<string, ProjectStatusBreakdown>();
      for (const row of data || []) {
        if (!row.project_id) continue;
        const cur = map.get(row.project_id) || empty();
        cur[pipelineStatusOf(row.status)] += 1;
        map.set(row.project_id, cur);
      }
      return map;
    },
    staleTime: 60_000,
  });

  const { data: workflowCounts } = useQuery({
    queryKey: ["project-workflow-counts"],
    queryFn: async () => {
      const { data, error } = await supabase.from("workflows").select("project_id");
      if (error) {
        if (/does not exist|42703|PGRST205|schema cache/i.test(error.message)) return new Map<string, number>();
        throw error;
      }
      const map = new Map<string, number>();
      for (const row of data || []) {
        if (!row.project_id) continue;
        map.set(row.project_id, (map.get(row.project_id) || 0) + 1);
      }
      return map;
    },
    staleTime: 60_000,
  });

  const cards: ProjectWithStats[] = useMemo(() => {
    return projects.map((p) => {
      const statusCounts = taskCounts?.get(p.id) || {
        todo: 0,
        in_progress: 0,
        pending_review: 0,
        done: 0,
        blocked: 0,
      };
      const doneTaskCount = statusCounts.done;
      const openTaskCount =
        statusCounts.todo + statusCounts.in_progress + statusCounts.pending_review + statusCounts.blocked;
      return {
        ...p,
        statusCounts,
        openTaskCount,
        doneTaskCount,
        workflowCount: workflowCounts?.get(p.id) || 0,
      };
    });
  }, [projects, taskCounts, workflowCounts]);

  const visible = showArchived ? cards : cards.filter((c) => c.status === "active");

  return (
    <div className="p-4 md:p-6 page-enter">
      <PageHeader
        title="Projects"
        description="Open a space to see its process, people, and tasks."
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant={showArchived ? "secondary" : "outline"}
              size="sm"
              onClick={() => setShowArchived((v) => !v)}
            >
              <Archive className="h-3.5 w-3.5 mr-1.5" />
              {showArchived ? "Hiding archive" : "Show archived"}
            </Button>
            <Button
              size="sm"
              onClick={() => {
                setEditing(null);
                setDialogOpen(true);
              }}
            >
              <Plus className="h-4 w-4 mr-1" />New project
            </Button>
          </div>
        }
      />

      {loading ? (
        <div className="flex flex-col items-center justify-center min-h-[40vh] gap-3 text-muted-foreground">
          <div className="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin" />
          <p className="text-sm">Loading projects…</p>
        </div>
      ) : visible.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title={showArchived ? "No archived projects" : "No projects yet"}
          description="Create a project to group tasks and workflows. Each project has Board, List, Calendar, and Workflows views of the same work."
          action={{
            label: "Create project",
            onClick: () => {
              setEditing(null);
              setDialogOpen(true);
            },
          }}
        />
      ) : (
        <ul className="max-w-3xl divide-y divide-border/60">
          {visible.map((project) => {
            const summary = projectSummary(project);
            return (
              <li key={project.id}>
                <div className="group flex items-center gap-1 rounded-lg hover:bg-muted/50">
                  <button
                    type="button"
                    onClick={() => navigate(`/projects/${project.id}`)}
                    className="flex min-h-14 flex-1 items-center gap-3 px-2 py-2 text-left min-w-0"
                  >
                    <ProjectMark icon={project.icon} color={project.color} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="truncate text-[15px] font-medium text-foreground">{project.name}</span>
                        {project.status === "archived" && (
                          <span className="shrink-0 text-[12px] text-muted-foreground">Archived</span>
                        )}
                      </span>
                      {project.description ? (
                        <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">
                          {project.description}
                        </span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-[12px] text-muted-foreground">{summary}</span>
                  </button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-11 w-11 shrink-0"
                        aria-label={`Project actions for ${project.name}`}
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        onClick={() => {
                          setEditing(project);
                          setDialogOpen(true);
                        }}
                      >
                        Edit
                      </DropdownMenuItem>
                      {project.status === "active" && (
                        <DropdownMenuItem
                          className="text-destructive"
                          onClick={async () => {
                            try {
                              await archive(project.id);
                              toast.success("Project archived");
                            } catch (err) {
                              toast.error(err instanceof Error ? err.message : "Could not archive");
                            }
                          }}
                        >
                          Archive
                        </DropdownMenuItem>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <CreateProjectDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) setEditing(null);
        }}
        project={editing}
        onSaved={(saved) => {
          if (!editing) navigate(`/projects/${saved.id}`);
        }}
      />
    </div>
  );
}

function projectSummary(project: ProjectWithStats): string {
  const open = project.openTaskCount;
  const done = project.doneTaskCount;
  const bits: string[] = [];
  if (open === 0 && done === 0) bits.push("No tasks");
  else if (open === 0) bits.push("All done");
  else bits.push(`${open} open`);
  if (project.workflowCount > 0) {
    bits.push(`${project.workflowCount} workflow${project.workflowCount === 1 ? "" : "s"}`);
  }
  return bits.join(", ");
}
