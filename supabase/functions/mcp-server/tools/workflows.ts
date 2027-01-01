import { type McpTool, objectSchema } from "./types.ts";
import { resolveProjectRef } from "./projects.ts";
import { canAdvanceWorkflowStage, canViewWorkflow } from "./rbac.ts";

export const workflowTools: McpTool[] = [
  {
    name: "list_workflows",
    description:
      "List workflows visible under your role (Admin/MD/HR: all org workflows; Department Manager: managed department(s) & team workflows; Team Member: ONLY workflows you raised or have a stage assigned in).",
    inputSchema: objectSchema({
      status: { type: "string", description: "Filter by workflow status (e.g. active, completed)." },
      project_id: { type: "string", description: "Filter by project UUID." },
      limit: { type: "number", description: "Max rows (default 50, max 200)." },
    }),
    handler: async ({ client, access }, args) => {
      const limit = Math.min(Math.max(1, Number(args.limit) || 50), 200);
      let projectId: string | null = null;
      if (args.project_id) {
        const proj = await resolveProjectRef(client, { project_id: args.project_id }, access);
        projectId = String(proj.id);
      }

      const fetchLimit = access.hasFullAccess || access.isHR ? limit : 300;
      let q = client
        .from("workflows")
        .select("id, title, description, status, priority, current_stage_position, raised_by, raised_by_department_id, project_id, created_at, completed_at")
        .order("created_at", { ascending: false })
        .limit(fetchLimit);
      if (args.status) q = q.eq("status", String(args.status));
      if (projectId) q = q.eq("project_id", projectId);

      const { data, error } = await q;
      if (error) throw new Error(error.message);
      const rows = data || [];
      if (access.hasFullAccess || access.isHR || rows.length === 0) {
        return rows.slice(0, limit);
      }

      const wfIds = rows.map((w) => w.id);
      const { data: stages } = await client
        .from("workflow_stages")
        .select("workflow_id, assignee_user_id")
        .in("workflow_id", wfIds);
      const assigneesByWf = new Map<string, string[]>();
      for (const s of stages || []) {
        if (!s.assignee_user_id) continue;
        const list = assigneesByWf.get(s.workflow_id) || [];
        list.push(s.assignee_user_id);
        assigneesByWf.set(s.workflow_id, list);
      }

      return rows
        .filter((w) => canViewWorkflow(access, w, assigneesByWf.get(w.id) || []))
        .slice(0, limit);
    },
  },
  {
    name: "get_workflow",
    description: "Get a workflow with its ordered stages (strictly verified against your role).",
    inputSchema: objectSchema({ workflow_id: { type: "string" } }, ["workflow_id"]),
    handler: async ({ client, access }, args) => {
      const wfId = String(args.workflow_id);
      const { data: wf, error } = await client
        .from("workflows")
        .select("*")
        .eq("id", wfId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!wf) throw new Error("Workflow not found or not accessible");

      const { data: stages, error: sErr } = await client
        .from("workflow_stages")
        .select("id, name, position, status, assignee_user_id, is_decision, is_terminal, decision, tat_hours, started_at, completed_at, notes")
        .eq("workflow_id", wfId)
        .order("position");
      if (sErr) throw new Error(sErr.message);

      const stageAssignees = (stages || [])
        .map((s) => s.assignee_user_id)
        .filter((id): id is string => Boolean(id));
      if (!canViewWorkflow(access, wf, stageAssignees)) {
        throw new Error("Workflow not found or not accessible under your role.");
      }
      return { ...wf, stages: stages || [] };
    },
  },
  {
    name: "advance_workflow_stage",
    description:
      "Complete the current stage of a workflow and move it forward (requires stage assignee, Department Manager of the workflow/stage, or Admin/MD). For decision stages, provide 'yes' or 'no'.",
    inputSchema: objectSchema(
      {
        workflow_id: { type: "string" },
        decision: { type: "string", enum: ["yes", "no"], description: "Required for decision stages." },
        note: { type: "string" },
      },
      ["workflow_id"],
    ),
    handler: async ({ client, userId, access }, args) => {
      const { data: wf, error: wfErr } = await client
        .from("workflows")
        .select("id, current_stage_position, status, raised_by, raised_by_department_id")
        .eq("id", String(args.workflow_id))
        .maybeSingle();
      if (wfErr) throw new Error(wfErr.message);
      if (!wf) throw new Error("Workflow not found or not accessible");

      const { data: stage, error: stErr } = await client
        .from("workflow_stages")
        .select("*")
        .eq("workflow_id", wf.id)
        .eq("position", wf.current_stage_position)
        .maybeSingle();
      if (stErr) throw new Error(stErr.message);
      if (!stage) throw new Error("Current stage not found");

      if (!canAdvanceWorkflowStage(access, wf, stage)) {
        throw new Error(
          `Access denied: your role (${access.primaryRoleLabel}) is not authorized to advance this workflow stage.`,
        );
      }

      const now = new Date().toISOString();
      const decision = args.decision ? String(args.decision) : null;
      if (stage.is_decision && !decision) throw new Error("This stage requires a decision ('yes' or 'no')");

      const { data: updatedStage, error: updStageErr } = await client
        .from("workflow_stages")
        .update({
          status: "completed",
          completed_at: now,
          completed_by: userId,
          decision,
          notes: args.note ? String(args.note).slice(0, 5000) : stage.notes,
        })
        .eq("id", stage.id)
        .select("id")
        .maybeSingle();
      if (updStageErr) throw new Error(updStageErr.message);
      if (!updatedStage) throw new Error("Not authorized to complete the current stage");

      await client
        .from("workflow_stage_events")
        .insert({
          workflow_id: wf.id,
          stage_id: stage.id,
          actor_id: userId,
          event_type: "completed",
          to_value: decision,
          note: args.note ? String(args.note).slice(0, 2000) : null,
        })
        .then(() => {}, () => {});

      let nextPosition: number | null;
      if (stage.is_terminal) {
        nextPosition = null;
      } else if (stage.is_decision) {
        nextPosition = decision === "yes" ? stage.yes_next_position : stage.no_next_position;
        if (nextPosition == null) nextPosition = stage.position + 1;
      } else {
        nextPosition = stage.position + 1;
      }

      let workflowStatus = wf.status;
      if (nextPosition == null) {
        workflowStatus = "completed";
        await client
          .from("workflows")
          .update({ status: "completed", completed_at: now })
          .eq("id", wf.id);
      } else {
        const { data: next } = await client
          .from("workflow_stages")
          .select("id")
          .eq("workflow_id", wf.id)
          .eq("position", nextPosition)
          .maybeSingle();
        await client
          .from("workflows")
          .update({ current_stage_position: nextPosition })
          .eq("id", wf.id);
        if (next) {
          await client
            .from("workflow_stages")
            .update({ status: "in_progress", started_at: now })
            .eq("id", next.id);
        }
      }

      return {
        workflow_id: wf.id,
        completed_stage: stage.name,
        decision,
        next_stage_position: nextPosition,
        workflow_status: workflowStatus,
      };
    },
  },
];
