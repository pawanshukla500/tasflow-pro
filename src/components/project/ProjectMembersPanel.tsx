import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { summarizeProjectMembers, type WorkloadTask } from "@/lib/taskWorkload";
import { getInitials } from "@/lib/utils";

type MemberProfile = { id: string; name: string; position: string | null };

export function ProjectMembersPanel({
  tasks,
  ownerId,
  today,
}: {
  tasks: WorkloadTask[];
  ownerId: string | null;
  today: string;
}) {
  const members = useMemo(
    () => summarizeProjectMembers(tasks, ownerId, today),
    [tasks, ownerId, today],
  );
  const ids = members.map((member) => member.userId);

  const { data: profiles } = useQuery({
    queryKey: ["project-member-profiles", ids],
    enabled: ids.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("profiles")
        .select("id, name, position")
        .in("id", ids);
      if (error) return [] as MemberProfile[];
      return (data || []) as MemberProfile[];
    },
  });

  const profileById = useMemo(() => {
    const map = new Map<string, MemberProfile>();
    for (const profile of profiles || []) map.set(profile.id, profile);
    return map;
  }, [profiles]);

  if (members.length === 0) {
    return (
      <div className="w-full max-w-3xl flex-1 overflow-auto min-h-0" data-testid="project-members">
        <p className="text-[13px] text-muted-foreground py-8 text-center">
          No one is on this project yet. People appear here when they are assigned a task, or when they assign one.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full max-w-3xl flex-1 overflow-auto min-h-0 pb-8" data-testid="project-members">
      <p className="text-[13px] text-muted-foreground mb-3">
        Who is working on this project, and who assigned the work.
      </p>
      <ul className="space-y-2">
        {members.map((member) => {
          const profile = profileById.get(member.userId);
          const name = profile?.name?.trim() || member.name;
          const detail = [
            member.isOwner ? "Owner" : null,
            member.assignedBy > 0 ? `Assigned ${member.assignedBy}` : null,
            `${member.open} open`,
            `${member.done} done`,
            member.overdue > 0 ? `${member.overdue} overdue` : null,
          ].filter(Boolean).join(", ");
          return (
            <li key={member.userId} className="rounded-xl border bg-card px-3 py-2.5 flex items-center gap-3 min-h-11">
              <span className="w-8 h-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center text-[10px] font-bold shrink-0" aria-hidden>
                {getInitials(name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium text-foreground truncate">{name}</span>
                {profile?.position ? (
                  <span className="block text-[11px] text-muted-foreground truncate">{profile.position}</span>
                ) : null}
                <span className="block text-[11px] text-muted-foreground">{detail}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
