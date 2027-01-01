import { useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  listProjectGitHubRepos,
  listTaskGitHubPrs,
  type ProjectGitHubRepo,
  type ProjectPrStats,
  type TaskGitHubPr,
} from "@/lib/githubApi";

export function summarizePrStates(prs: TaskGitHubPr[]): ProjectPrStats {
  const stats: ProjectPrStats = { open: 0, draft: 0, merged: 0, closed: 0, total: prs.length };
  for (const pr of prs) {
    if (pr.pr_state === "open") stats.open += 1;
    else if (pr.pr_state === "draft") stats.draft += 1;
    else if (pr.pr_state === "merged") stats.merged += 1;
    else if (pr.pr_state === "closed") stats.closed += 1;
  }
  return stats;
}

export function useProjectGitHubRepos(projectId?: string, enabled = true) {
  const query = useQuery({
    queryKey: ["project-github-repos", projectId || "all"],
    queryFn: () => listProjectGitHubRepos(projectId),
    enabled,
    staleTime: 30_000,
  });

  const reposByProjectId = useMemo(() => {
    const map = new Map<string, ProjectGitHubRepo[]>();
    for (const r of query.data || []) {
      const list = map.get(r.project_id) || [];
      list.push(r);
      map.set(r.project_id, list);
    }
    return map;
  }, [query.data]);

  return {
    repos: query.data || [],
    reposByProjectId,
    loading: query.isLoading,
    refetch: query.refetch,
  };
}

export function useTaskGitHubPrs(
  filter?: { projectId?: string; taskId?: string },
  enabled = true,
) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["task-github-prs", filter?.projectId || "all", filter?.taskId || "all"],
    queryFn: () => listTaskGitHubPrs(filter),
    enabled,
    staleTime: 30_000,
  });

  const prsByTaskId = useMemo(() => {
    const map = new Map<string, TaskGitHubPr[]>();
    for (const pr of query.data || []) {
      const list = map.get(pr.task_id) || [];
      list.push(pr);
      map.set(pr.task_id, list);
    }
    return map;
  }, [query.data]);

  const prStatsByProjectId = useMemo(() => {
    const byProject = new Map<string, TaskGitHubPr[]>();
    for (const pr of query.data || []) {
      if (!pr.project_id) continue;
      const list = byProject.get(pr.project_id) || [];
      list.push(pr);
      byProject.set(pr.project_id, list);
    }
    const statsMap = new Map<string, ProjectPrStats>();
    for (const [pid, list] of byProject.entries()) {
      statsMap.set(pid, summarizePrStates(list));
    }
    return statsMap;
  }, [query.data]);

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ["task-github-prs"] });
    void queryClient.invalidateQueries({ queryKey: ["project-github-repos"] });
  };

  return {
    prs: query.data || [],
    prsByTaskId,
    prStatsByProjectId,
    loading: query.isLoading,
    refetch: query.refetch,
    invalidate,
  };
}
