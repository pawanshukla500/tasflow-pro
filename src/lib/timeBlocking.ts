import { addDaysIST, todayIST } from "@/lib/time";
import { taskPriorityToTier, type ProjectPriorityTier } from "@/lib/hulyTracker";

/**
 * Huly Time-Blocking & Team Planner data model.
 * Adapted from hcengineering/platform plugins/time-resources
 * (PlanView.svelte, PlanningCalendar.svelte, Team.svelte, DayPlan.svelte).
 */

export interface WorkSlot {
  id: string;
  taskId: string | null;
  title: string;
  projectKey?: string;
  priority: ProjectPriorityTier;
  assigneeId: string;
  assigneeName: string;
  /** YYYY-MM-DD in IST */
  date: string;
  /** Decimal hour in [8, 20), e.g. 9, 10.5, 14 */
  startHour: number;
  /** Duration in hours: 0.5, 1, 1.5, 2, 3 */
  durationHours: number;
  done: boolean;
}

export const WORK_HOURS = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18] as const;
export const DAILY_CAPACITY_HOURS = 8;
const STORAGE_KEY = "taskflow.huly.workSlots.v1";

export function formatHourLabel(hour: number): string {
  const whole = Math.floor(hour);
  const mins = Math.round((hour - whole) * 60);
  return `${String(whole).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

export function formatSlotRange(startHour: number, durationHours: number): string {
  return `${formatHourLabel(startHour)} to ${formatHourLabel(startHour + durationHours)}`;
}

/** Return Mon–Fri YYYY-MM-DD dates for the week containing anchorIso. */
export function getWorkWeekDates(anchorIso: string = todayIST()): string[] {
  const [y, m, d] = anchorIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0));
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon...6=Sat
  const offsetToMonday = dow === 0 ? -6 : 1 - dow;
  const monday = addDaysIST(anchorIso, offsetToMonday);
  return [0, 1, 2, 3, 4].map((i) => addDaysIST(monday, i));
}

export function readWorkSlots(): WorkSlot[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WorkSlot[]) : [];
  } catch {
    return [];
  }
}

export function saveWorkSlots(slots: WorkSlot[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(slots));
    window.dispatchEvent(new CustomEvent("taskflow:workslots-updated"));
  } catch {
    /* ignore storage quota errors */
  }
}

export function createWorkSlotId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `slot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function nextAvailableHour(
  slots: WorkSlot[],
  assigneeId: string | null,
  date: string,
  preferredStart = 10,
  duration = 1,
): number {
  const daySlots = slots.filter(
    (s) => s.date === date && (assigneeId === null || s.assigneeId === assigneeId),
  );
  // Check full interval overlap [h, h + duration) vs [s.startHour, s.startHour + s.durationHours)
  const overlaps = (h: number) =>
    daySlots.some((s) => {
      const sDuration = Number.isFinite(s.durationHours) && s.durationHours > 0 ? s.durationHours : 1;
      return h < s.startHour + sDuration && h + duration > s.startHour;
    });

  // First try integer hours starting from preferredStart, then earlier hours
  for (let h = preferredStart; h <= 17; h++) {
    if (!overlaps(h)) return h;
  }
  for (let h = 9; h < preferredStart; h++) {
    if (!overlaps(h)) return h;
  }
  // Then try half-hour increments during standard work hours, then later evening slots up to 23:00
  for (let h = 9; h <= 17.5; h += 0.5) {
    if (!overlaps(h)) return h;
  }
  for (let h = 18; h <= 23 - duration; h += 0.5) {
    if (!overlaps(h)) return h;
  }
  // Never clamp backward onto an occupied late slot; return the next boundary after the latest slot.
  const latestEnd = daySlots.reduce(
    (max, s) => {
      const sDuration = Number.isFinite(s.durationHours) && s.durationHours > 0 ? s.durationHours : 1;
      return Math.max(max, s.startHour + sDuration);
    },
    preferredStart,
  );
  return Math.min(23, Math.max(preferredStart, latestEnd));
}

export function cycleSlotDuration(current: number): number {
  const steps = [0.5, 1, 1.5, 2, 3];
  const idx = steps.findIndex((v) => Math.abs(v - current) < 0.05);
  return steps[(idx + 1) % steps.length];
}

export function computeMemberDayHours(
  slots: WorkSlot[],
  assigneeId: string,
  date: string,
): number {
  return slots
    .filter((s) => s.assigneeId === assigneeId && s.date === date)
    .reduce((sum, s) => sum + (Number.isFinite(s.durationHours) ? s.durationHours : 1), 0);
}

export function buildWorkSlotFromTask(input: {
  taskId: string;
  title: string;
  priority?: string | null;
  projectKey?: string;
  assigneeId: string;
  assigneeName: string;
  date: string;
  startHour: number;
  durationHours?: number;
}): WorkSlot {
  return {
    id: createWorkSlotId(),
    taskId: input.taskId,
    title: input.title,
    projectKey: input.projectKey,
    priority: taskPriorityToTier(input.priority),
    assigneeId: input.assigneeId,
    assigneeName: input.assigneeName,
    date: input.date,
    startHour: input.startHour,
    durationHours: input.durationHours ?? 1,
    done: false,
  };
}
