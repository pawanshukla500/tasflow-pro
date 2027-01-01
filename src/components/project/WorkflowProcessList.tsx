import { ArrowDown, GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDateIST } from "@/lib/time";
import { cn } from "@/lib/utils";

export type WorkflowProcessStage = {
  id: string;
  workflow_id: string;
  position: number;
  name: string;
  status: string;
  tat_hours: number | null;
  is_decision: boolean;
  yes_next_position: number | null;
  no_next_position: number | null;
  is_terminal: boolean;
  outcome_label: string | null;
};

export type WorkflowProcessItem = {
  id: string;
  title: string;
  status: string;
  priority: string;
  current_stage_position: number;
  created_at: string;
  outcome_label: string | null;
};

/**
 * One workflow drawn as a Huly-style process: states in a narrow column,
 * with the transition written between them.
 */
export function WorkflowProcessList({
  workflows,
  stages,
  onOpen,
  onRaise,
}: {
  workflows: WorkflowProcessItem[];
  stages: WorkflowProcessStage[];
  onOpen: (workflowId: string) => void;
  onRaise: () => void;
}) {
  return (
    <div className="flex-1 overflow-auto min-h-0" data-testid="project-workflows-view">
      <div className="flex w-full max-w-3xl flex-col gap-8 pb-8">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[13px] text-muted-foreground">Processes</p>
          <Button size="sm" className="h-11" onClick={onRaise}>
            <GitBranch className="h-3.5 w-3.5 mr-1.5" />Raise workflow
          </Button>
        </div>
        {workflows.map((workflow) => {
          const steps = stages
            .filter((stage) => stage.workflow_id === workflow.id)
            .sort((a, b) => a.position - b.position);
          return (
            <article key={workflow.id} className="space-y-3">
              <button
                type="button"
                className="w-full min-h-11 text-left"
                onClick={() => onOpen(workflow.id)}
              >
                <h2 className="text-xl font-semibold leading-tight tracking-tight">{workflow.title}</h2>
                <p className="mt-1 text-[12px] text-muted-foreground">
                  Stage {workflow.current_stage_position}
                  {workflow.outcome_label ? `, ${workflow.outcome_label}` : ""}
                  {", "}
                  {formatDateIST(workflow.created_at)}
                </p>
              </button>
              {steps.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">Stages have not loaded for this process.</p>
              ) : (
                <ol className="flex flex-col">
                  {steps.map((stage, index) => {
                    const current = stage.position === workflow.current_stage_position;
                    const following = steps[index + 1];
                    return (
                      <li key={stage.id}>
                        <div
                          className={cn(
                            "rounded-2xl border px-4 py-3",
                            current ? "border-foreground bg-card" : "border-border/80 bg-card/60",
                          )}
                        >
                          <div className="flex items-baseline justify-between gap-3">
                            <p className="text-[14px] font-semibold leading-snug">{stage.name}</p>
                            <span className="shrink-0 text-[11px] capitalize text-muted-foreground">{stage.status.replaceAll("_", " ")}</span>
                          </div>
                          <p className="mt-1 text-[12px] text-muted-foreground">
                            {current ? "Current state" : `Step ${stage.position}`}
                            {stage.tat_hours ? `, ${stage.tat_hours}h` : ""}
                            {stage.is_terminal && stage.outcome_label ? `, ${stage.outcome_label}` : ""}
                          </p>
                        </div>
                        {following && (
                          <div className="flex items-center gap-2 px-4 py-3 text-[12px] text-muted-foreground">
                            <ArrowDown className="h-3.5 w-3.5 shrink-0" aria-hidden />
                            <span>
                              {stage.is_decision
                                ? `Yes to step ${stage.yes_next_position ?? "end"}, no to step ${stage.no_next_position ?? "end"}`
                                : `Then ${following.name}`}
                            </span>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
