import { useState } from "react";
import { Link } from "react-router-dom";
import { Check, Copy, FileText, Plug, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { deriveProjectIdentifier } from "@/lib/hulyTracker";
import {
  buildProjectMcpSnippet,
  downloadProjectDocx,
  shortProjectId,
  type ProjectDocSection,
  type ProjectDocWorkflow,
} from "@/lib/projectDocx";
import type { ProjectRow } from "@/lib/projects";
import type { TaskRow } from "@/hooks/useTasks";
import { toast } from "sonner";

interface ProjectMcpPopoverProps {
  project: ProjectRow;
  sections: ProjectDocSection[];
  tasks: TaskRow[];
  workflows?: ProjectDocWorkflow[];
}

/**
 * Compact, minimal Project ID & MCP connection trigger for any project header.
 * Keeps the header clean while exposing:
 *  - Full Project ID (UUID) for MCP recognition
 *  - Ready-to-copy MCP agent prompt (get_project_document, list_project_tasks, create_task)
 *  - One-click Word (.docx) Project Document export
 */
export function ProjectMcpPopover({
  project,
  sections,
  tasks,
  workflows = [],
}: ProjectMcpPopoverProps) {
  const [copiedId, setCopiedId] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const key = deriveProjectIdentifier(project.name, project.identifier);

  const copyProjectId = async () => {
    try {
      await navigator.clipboard.writeText(project.id);
      setCopiedId(true);
      toast.success("Project ID copied for MCP");
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  const copyMcpPrompt = async () => {
    try {
      await navigator.clipboard.writeText(buildProjectMcpSnippet(project));
      setCopiedPrompt(true);
      toast.success("MCP project prompt copied");
      window.setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      toast.error("Could not copy to clipboard");
    }
  };

  const handleExportDocx = () => {
    try {
      const filename = downloadProjectDocx({ project, sections, tasks, workflows });
      toast.success(`Exported ${filename}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not export .docx");
    }
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="project-mcp-id-pill"
          className="inline-flex items-center gap-1.5 h-8 rounded-md border border-border/80 bg-background/70 px-2.5 text-xs text-muted-foreground hover:text-foreground hover:border-primary/40 transition-colors cursor-pointer"
          title={`Project ID: ${project.id}`}
        >
          <Plug className="h-3.5 w-3.5 text-primary shrink-0" />
          <span className="font-mono text-[11px] text-foreground/90">
            {shortProjectId(project.id)}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[340px] p-3.5 space-y-3">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-foreground">
              MCP Project Recognition
            </span>
            <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
              {key}
            </span>
          </div>
          <p className="text-[11px] text-muted-foreground leading-relaxed">
            Use this Project ID in ChatGPT, Claude, Grok, Cursor, or Antigravity to read this project doc, list tasks, or create tasks.
          </p>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-muted-foreground">Project ID</span>
            <button
              type="button"
              onClick={() => void copyProjectId()}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:underline cursor-pointer"
            >
              {copiedId ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {copiedId ? "Copied" : "Copy ID"}
            </button>
          </div>
          <code
            data-testid="project-mcp-uuid"
            className="block w-full rounded-md border border-border bg-muted/40 px-2.5 py-1.5 font-mono text-[11px] text-foreground select-all break-all"
          >
            {project.id}
          </code>
        </div>

        <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
          <code className="rounded border border-border/70 bg-muted/30 px-1.5 py-0.5 font-mono">
            get_project_document
          </code>
          <code className="rounded border border-border/70 bg-muted/30 px-1.5 py-0.5 font-mono">
            list_project_tasks
          </code>
          <code className="rounded border border-border/70 bg-muted/30 px-1.5 py-0.5 font-mono">
            create_task
          </code>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-1 border-t border-border/60">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs cursor-pointer"
            onClick={() => void copyMcpPrompt()}
          >
            {copiedPrompt ? (
              <Check className="h-3.5 w-3.5 mr-1 text-success" />
            ) : (
              <Terminal className="h-3.5 w-3.5 mr-1" />
            )}
            Copy prompt
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs cursor-pointer"
            onClick={handleExportDocx}
          >
            <FileText className="h-3.5 w-3.5 mr-1" />
            Export .docx
          </Button>
        </div>

        <div className="flex items-center justify-between text-[11px] pt-0.5">
          <span className="text-muted-foreground">Need an OAuth or PAT token?</span>
          <Link to="/integrations" className="font-medium text-primary hover:underline">
            MCP & Integrations
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
