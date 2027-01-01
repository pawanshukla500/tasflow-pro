import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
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
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { deriveProjectIdentifier } from "@/lib/hulyTracker";
import type { ProjectRow } from "@/lib/projects";

interface DeleteProjectDialogProps {
  project: Pick<ProjectRow, "id" | "name" | "identifier"> | null;
  taskCount?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (options: { deleteTasks: boolean }) => Promise<void>;
}

/**
 * Permanent project deletion confirmation dialog.
 * Keeps tasks safely unlinked by default (matching `tasks.project_id ON DELETE SET NULL`),
 * with an opt-in checkbox when the user wants to remove tasks inside the project too.
 */
export function DeleteProjectDialog({
  project,
  taskCount = 0,
  open,
  onOpenChange,
  onConfirm,
}: DeleteProjectDialogProps) {
  const [deleteTasks, setDeleteTasks] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!open) {
      setDeleteTasks(false);
      setDeleting(false);
    }
  }, [open]);

  if (!project) return null;
  const key = deriveProjectIdentifier(project.name, project.identifier);

  const handleConfirm = async () => {
    setDeleting(true);
    try {
      await onConfirm({ deleteTasks });
      onOpenChange(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!deleting) onOpenChange(next); }}>
      <AlertDialogContent className="max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2 text-base">
            <Trash2 className="h-4 w-4 text-destructive shrink-0" />
            <span>Delete project permanently?</span>
          </AlertDialogTitle>
          <AlertDialogDescription className="space-y-2 text-xs leading-relaxed">
            <span className="block">
              This permanently removes <strong className="text-foreground">{project.name}</strong>{" "}
              (<span className="font-mono">{key}</span>) and its sections. This action cannot be undone.
            </span>
            <span className="block rounded-md border border-border/70 bg-muted/40 px-2.5 py-1.5 text-[11px] text-foreground/85 break-all">
              Project ID: <code className="font-mono">{project.id}</code>
            </span>
          </AlertDialogDescription>
        </AlertDialogHeader>

        {taskCount > 0 ? (
          <div className="flex items-start gap-2.5 rounded-md border border-border/70 bg-muted/30 p-3">
            <Checkbox
              id="delete-project-tasks-checkbox"
              checked={deleteTasks}
              onCheckedChange={(checked) => setDeleteTasks(checked === true)}
              disabled={deleting}
              className="mt-0.5"
            />
            <Label
              htmlFor="delete-project-tasks-checkbox"
              className="text-xs font-normal leading-relaxed text-foreground cursor-pointer"
            >
              Also permanently delete all{" "}
              <span className="font-mono-num font-semibold">{taskCount}</span>{" "}
              task{taskCount === 1 ? "" : "s"} inside this project. Leave unchecked to keep tasks unlinked in My Tasks.
            </Label>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Any linked workflows remain intact with their project link cleared.
          </p>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting} className="h-8 text-xs">
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            disabled={deleting}
            onClick={(e) => {
              e.preventDefault();
              void handleConfirm();
            }}
            className="h-8 text-xs bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {deleting ? "Deleting..." : "Delete permanently"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
