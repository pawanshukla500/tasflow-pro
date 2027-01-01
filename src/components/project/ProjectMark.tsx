import {
  BarChart3,
  Box,
  Briefcase,
  Compass,
  Folder,
  Globe,
  Layers,
  Package,
  Rocket,
  Target,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { PROJECT_ICON_PRESETS, type ProjectIconKey } from "@/lib/projects";
import { cn } from "@/lib/utils";

export type { ProjectIconKey };

const ICONS: Record<ProjectIconKey, LucideIcon> = {
  folder: Folder,
  rocket: Rocket,
  target: Target,
  briefcase: Briefcase,
  box: Box,
  compass: Compass,
  layers: Layers,
  zap: Zap,
  chart: BarChart3,
  wrench: Wrench,
  globe: Globe,
  package: Package,
};

export function isProjectIcon(value: string | null | undefined): value is ProjectIconKey {
  return !!value && (PROJECT_ICON_PRESETS as readonly string[]).includes(value);
}

/** Project mark. Stored emoji from older projects render as a folder, never as an emoji. */
export function ProjectMark({
  icon,
  color,
  className,
}: {
  icon?: string | null;
  color?: string | null;
  className?: string;
}) {
  const Icon = ICONS[isProjectIcon(icon) ? icon : "folder"];
  return (
    <span
      className={cn("inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg", className)}
      style={{ backgroundColor: `${color || "#0D9488"}18`, color: color || "#0D9488" }}
      aria-hidden
    >
      <Icon className="h-4 w-4" />
    </span>
  );
}
