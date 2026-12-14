import { ProjectMark } from "@/components/project/ProjectMark";
import { cn } from "@/lib/utils";

interface ProjectBadgeProps {
  name: string;
  color?: string | null;
  icon?: string | null;
  className?: string;
}

export function ProjectBadge({ name, color, icon, className }: ProjectBadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 max-w-[140px] truncate text-[10px] font-medium h-5 px-1.5 rounded-md border bg-background",
        className,
      )}
      title={name}
    >
      <ProjectMark icon={icon} color={color} className="h-4 w-4 rounded bg-transparent" />
      <span className="truncate">{name}</span>
    </span>
  );
}
