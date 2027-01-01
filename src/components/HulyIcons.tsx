import {
  BarChart3,
  CheckCircle2,
  CircleDashed,
  Compass,
  Folder,
  Globe,
  Layers,
  Package,
  Play,
  Rocket,
  Target,
  Wrench,
  Zap,
  type LucideIcon,
} from "lucide-react";
import {
  HEALTH_META,
  LIFECYCLE_META,
  TIER_META,
  normalizeProjectHealth,
  normalizeProjectLifecycleStatus,
  normalizeProjectTier,
  taskPriorityToTier,
  type ProjectHealthStatus,
  type ProjectLifecycleStatus,
  type ProjectPriorityTier,
} from "@/lib/hulyTracker";
import { pipelineStatusOf, type ProjectPipelineStatus } from "@/lib/projectPipeline";
import { cn } from "@/lib/utils";

const PROJECT_GLYPH_MAP: Record<string, LucideIcon> = {
  rocket: Rocket,
  folder: Folder,
  target: Target,
  layers: Layers,
  zap: Zap,
  chart: BarChart3,
  wrench: Wrench,
  globe: Globe,
  package: Package,
  compass: Compass,
  // Legacy emoji keys stored in existing DB rows map cleanly to Lucide SVG glyphs
  "\u{1F680}": Rocket,
  "\u{1F4C1}": Folder,
  "\u{1F3AF}": Target,
  "\u{1F3D7}\uFE0F": Layers,
  "\u26A1": Zap,
  "\u{1F4CA}": BarChart3,
  "\u{1F6E0}\uFE0F": Wrench,
  "\u{1F310}": Globe,
  "\u{1F4E6}": Package,
  "\u{1F9ED}": Compass,
};

/**
 * Monochrome Lucide project icon glyph — replaces emoji-as-icon across Projects & Headers.
 */
export function ProjectGlyph({
  icon,
  className,
  color,
}: {
  icon: string | null | undefined;
  className?: string;
  color?: string;
}) {
  const Icon = (icon && PROJECT_GLYPH_MAP[icon]) || Folder;
  return (
    <Icon
      className={cn("h-4 w-4 shrink-0", className)}
      style={color ? { color } : undefined}
      aria-hidden="true"
    />
  );
}

/**
 * Huly Tracker Priority SVG icons
 */
export function HulyPriorityIcon({
  priority,
  className,
}: {
  priority: string | null | undefined;
  className?: string;
}) {
  const tier = taskPriorityToTier(priority);
  const color = TIER_META[tier].color;

  if (tier === "P0") {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        className={cn("h-3.5 w-3.5 shrink-0", className)}
        aria-hidden="true"
      >
        <rect x="1.5" y="1.5" width="13" height="13" rx="3" fill={color} />
        <path d="M8 4.4V8.9" stroke="currentColor" className="text-primary-foreground" strokeWidth="1.65" strokeLinecap="round" />
        <circle cx="8" cy="11.4" r="0.95" fill="currentColor" className="text-primary-foreground" />
      </svg>
    );
  }

  const activeBars = tier === "P1" ? 3 : tier === "P2" ? 2 : 1;
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      className={cn("h-3.5 w-3.5 shrink-0", className)}
      aria-hidden="true"
    >
      <rect
        x="2"
        y="9.5"
        width="2.75"
        height="4.5"
        rx="0.75"
        fill={activeBars >= 1 ? color : "currentColor"}
        opacity={activeBars >= 1 ? 1 : 0.22}
      />
      <rect
        x="6.6"
        y="6.25"
        width="2.75"
        height="7.75"
        rx="0.75"
        fill={activeBars >= 2 ? color : "currentColor"}
        opacity={activeBars >= 2 ? 1 : 0.22}
      />
      <rect
        x="11.2"
        y="3"
        width="2.75"
        height="11"
        rx="0.75"
        fill={activeBars >= 3 ? color : "currentColor"}
        opacity={activeBars >= 3 ? 1 : 0.22}
      />
    </svg>
  );
}

/**
 * Huly Tracker Workflow Status SVG icons (token-driven stroke/fill)
 */
export function HulyStatusIcon({
  status,
  className,
}: {
  status: string | null | undefined;
  className?: string;
}) {
  const normalized: ProjectPipelineStatus = pipelineStatusOf(status || "todo");

  switch (normalized) {
    case "todo":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={cn("h-3.5 w-3.5 shrink-0 text-muted-foreground", className)} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      );
    case "in_progress":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={cn("h-3.5 w-3.5 shrink-0 text-primary", className)} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 4.25A3.75 3.75 0 0 1 8 11.75V4.25Z" fill="currentColor" />
        </svg>
      );
    case "pending_review":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={cn("h-3.5 w-3.5 shrink-0 text-warning", className)} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M8 4.25A3.75 3.75 0 1 1 4.25 8H8V4.25Z" fill="currentColor" />
        </svg>
      );
    case "done":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={cn("h-3.5 w-3.5 shrink-0 text-success", className)} aria-hidden="true">
          <circle cx="8" cy="8" r="6" fill="currentColor" />
          <path
            d="M5.4 8.15L7.15 9.9L10.75 6.2"
            stroke="currentColor"
            className="text-success-foreground"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "blocked":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={cn("h-3.5 w-3.5 shrink-0 text-destructive", className)} aria-hidden="true">
          <circle cx="8" cy="8" r="6" fill="currentColor" />
          <path d="M5.25 8H10.75" stroke="currentColor" className="text-destructive-foreground" strokeWidth="1.65" strokeLinecap="round" />
        </svg>
      );
  }
}

export function ProjectTierBadge({
  tier,
  showLabel = false,
  className,
}: {
  tier: ProjectPriorityTier | string | null | undefined;
  showLabel?: boolean;
  className?: string;
}) {
  const norm = normalizeProjectTier(tier);
  const meta = TIER_META[norm];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-mono font-medium leading-none border shrink-0",
        meta.bgClass,
        meta.textClass,
        meta.borderClass,
        className,
      )}
    >
      <HulyPriorityIcon priority={norm} className="h-3 w-3" />
      <span>{showLabel ? meta.label : meta.shortLabel}</span>
    </span>
  );
}

export function ProjectHealthBadge({
  health,
  className,
}: {
  health: ProjectHealthStatus | string | null | undefined;
  className?: string;
}) {
  const norm = normalizeProjectHealth(health);
  const meta = HEALTH_META[norm];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-[11px] font-medium leading-none border shrink-0",
        meta.badgeClass,
        className,
      )}
    >
      <span>{meta.label}</span>
    </span>
  );
}

export function ProjectLifecycleIcon({
  status,
  className,
}: {
  status: ProjectLifecycleStatus | string | null | undefined;
  className?: string;
}) {
  const norm = normalizeProjectLifecycleStatus(status);
  if (norm === "working") {
    return <Play className={cn("h-3 w-3 shrink-0 fill-current", className)} aria-hidden="true" />;
  }
  if (norm === "completed") {
    return <CheckCircle2 className={cn("h-3 w-3 shrink-0", className)} aria-hidden="true" />;
  }
  return <CircleDashed className={cn("h-3 w-3 shrink-0", className)} aria-hidden="true" />;
}

export function ProjectLifecycleBadge({
  status,
  className,
}: {
  status: ProjectLifecycleStatus | string | null | undefined;
  className?: string;
}) {
  const norm = normalizeProjectLifecycleStatus(status);
  const meta = LIFECYCLE_META[norm];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium leading-none border shrink-0",
        meta.badgeClass,
        className,
      )}
    >
      <ProjectLifecycleIcon status={norm} className="h-3 w-3" />
      <span>{meta.label}</span>
    </span>
  );
}

/**
 * Huly geometric project space shape markers (diamond, circle, triangle, square)
 * used in the Secondary Sidebar project tree.
 */
export function ProjectShapeIcon({
  index,
  color,
  className,
}: {
  index: number;
  color?: string | null;
  className?: string;
}) {
  const shape = ((index % 4) + 4) % 4;
  const stroke = color || "hsl(var(--primary))";
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      className={cn("h-3.5 w-3.5 shrink-0", className)}
      aria-hidden="true"
    >
      {shape === 0 && (
        <path
          d="M8 2.2L13.8 8L8 13.8L2.2 8L8 2.2Z"
          stroke={stroke}
          strokeWidth="1.65"
          strokeLinejoin="round"
        />
      )}
      {shape === 1 && (
        <circle cx="8" cy="8" r="5.3" stroke={stroke} strokeWidth="1.65" />
      )}
      {shape === 2 && (
        <path
          d="M8 2.5L13.7 12.8H2.3L8 2.5Z"
          stroke={stroke}
          strokeWidth="1.65"
          strokeLinejoin="round"
        />
      )}
      {shape === 3 && (
        <rect
          x="2.8"
          y="2.8"
          width="10.4"
          height="10.4"
          rx="1.8"
          stroke={stroke}
          strokeWidth="1.65"
        />
      )}
    </svg>
  );
}

/**
 * Compact circular progress ring used on Huly Kanban issue cards (e.g. 20%, 50%, 90%).
 */
export function MiniProgressRing({
  pct,
  className,
}: {
  pct: number;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  const r = 5.2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - clamped / 100);
  const strokeClass =
    clamped >= 100
      ? "text-success"
      : clamped >= 50
        ? "text-warning"
        : clamped > 0
          ? "text-primary"
          : "text-muted-foreground/40";

  return (
    <svg
      viewBox="0 0 14 14"
      fill="none"
      className={cn("h-3.5 w-3.5 shrink-0", className)}
      aria-hidden="true"
    >
      <circle
        cx="7"
        cy="7"
        r={r}
        stroke="currentColor"
        className="text-muted-foreground/25"
        strokeWidth="1.6"
      />
      {clamped > 0 && (
        <circle
          cx="7"
          cy="7"
          r={r}
          stroke="currentColor"
          className={strokeClass}
          strokeWidth="1.7"
          strokeDasharray={c}
          strokeDashoffset={offset}
          strokeLinecap="round"
          transform="rotate(-90 7 7)"
        />
      )}
    </svg>
  );
}
