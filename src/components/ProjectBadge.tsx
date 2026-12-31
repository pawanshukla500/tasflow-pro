import { cn } from "@/lib/utils";
import { ProjectGlyph } from "@/components/HulyIcons";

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
        "inline-flex items-center gap-1 max-w-[140px] truncate text-[11px] font-medium h-5 px-1.5 rounded-md border bg-background",
        className,
      )}
      title={name}
    >
      {icon ? (
        <ProjectGlyph icon={icon} color={color || undefined} className="h-3 w-3 shrink-0" />
      ) : (
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ backgroundColor: color || "hsl(var(--primary))" }}
          aria-hidden="true"
        />
      )}
      <span className="truncate">{name}</span>
    </span>
  );
}
