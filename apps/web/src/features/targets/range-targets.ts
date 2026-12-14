import type { OrderTarget } from "@bsd/contracts";

export type TargetRange = { from: string; to: string };

/** The most order-target widgets the dashboard shows (D111/D115). */
export const DASHBOARD_TARGET_SLOTS = 2;

/** A dashboard range that ends before today shows the targets of that time, not today's (D161). */
export function isPastRange(range: TargetRange, today: string): boolean {
  return range.to < today;
}

/**
 * D161: for a past range, the dashboard-pinned targets that ran on any day of it (live ones
 * first, then ended ones latest end first), up to two. Archived targets are left out. Progress is
 * each target's own, over its whole start–end window (D156).
 */
export function targetsForRange(
  live: readonly OrderTarget[],
  ended: readonly OrderTarget[],
  range: TargetRange,
): OrderTarget[] {
  return [...live, ...ended]
    .filter(
      (target) =>
        target.status === "active" &&
        target.showOnDashboard &&
        target.startDate <= range.to &&
        target.endDate >= range.from,
    )
    .slice(0, DASHBOARD_TARGET_SLOTS);
}
