"use client";

import Link from "next/link";
import type { OrderTarget } from "@bsd/contracts";
import { t } from "@bsd/i18n";
import { QueryError } from "@/components/query-error";
import { StatusBadge } from "@/components/status-badge";
import { useEndedOrderTargets, useOrderTargets } from "@/data/queries";
import { companyHref } from "@/features/shell/navigation";
import { useCurrentWorkspace } from "@/features/shell/workspace-context";
import {
  DASHBOARD_TARGET_SLOTS,
  isPastRange,
  targetsForRange,
  type TargetRange,
} from "./range-targets";
import { TargetProgressBlock, TargetProgressCompact, targetLabel } from "./target-progress";

/** A card that links when the viewer may open the page behind it, else a plain block. */
function TargetLink({
  href,
  className,
  children,
}: {
  href: string | null;
  className: string;
  children: React.ReactNode;
}) {
  if (!href) return <div className={className}>{children}</div>;
  return (
    <Link href={href} className={`${className} no-underline`}>
      {children}
    </Link>
  );
}

/**
 * Up to two pinned order-target widgets (D111/D115). `column` sits beside the sales chart. With a
 * `range` that ends before `today`, the targets that ran in that range (D161).
 */
export function DashboardTargetStrip({
  layout = "row",
  range,
  today,
}: {
  layout?: "row" | "column";
  range?: TargetRange;
  today?: string;
}) {
  const { company, permissions } = useCurrentWorkspace();
  const canView = permissions.includes("company.view");
  const past = range !== undefined && today !== undefined && isPastRange(range, today);
  const targets = useOrderTargets(company.id, true);
  const ended = useEndedOrderTargets(company.id, canView && past);
  const setupHref = companyHref(company.id, "masters/targets");
  // An ended target cannot be edited (D156); it is shown under History → টার্গেট.
  const historyHref = permissions.includes("company.manage")
    ? companyHref(company.id, "history/targets")
    : null;
  const column = layout === "column";

  if (!canView) return null;

  if (targets.isPending || (past && ended.isPending)) {
    return (
      <div
        className={`flex min-w-0 gap-2 print:hidden ${column ? "h-full flex-col" : "flex-1"}`}
        aria-hidden
      >
        <div
          className={`animate-pulse rounded-xl bg-surface-muted ${column ? "min-h-28 flex-1" : "h-16 flex-1"}`}
        />
        <div
          className={`animate-pulse rounded-xl bg-surface-muted ${column ? "min-h-28 flex-1" : "hidden h-16 flex-1 sm:block"}`}
        />
      </div>
    );
  }

  const failed = targets.isError ? targets : past && ended.isError ? ended : null;
  if (failed) {
    return (
      <div className={`min-w-0 print:hidden ${column ? "" : "flex-1"}`}>
        <QueryError error={failed.error} onRetry={() => void failed.refetch()} />
      </div>
    );
  }

  const live = targets.data?.items ?? [];
  const items =
    past && range
      ? targetsForRange(live, ended.data?.items ?? [], range)
      : live.slice(0, DASHBOARD_TARGET_SLOTS);
  const isEnded = (target: OrderTarget) => today !== undefined && target.endDate < today;
  const hrefFor = (target: OrderTarget) => (isEnded(target) ? historyHref : setupHref);

  if (items.length === 0) {
    const emptyClass = `flex items-center rounded-xl border border-dashed border-border px-3 py-2 text-sm text-text-muted ${
      column ? "h-full min-h-40 justify-center text-center" : "min-h-(--touch-target)"
    }`;
    return (
      <div className={`min-w-0 print:hidden ${column ? "h-full" : "flex-1"}`}>
        {past ? (
          <p className={emptyClass}>{t("target.dashboard.nonePast")}</p>
        ) : (
          <Link
            href={setupHref}
            className={`${emptyClass} hover:border-border-strong hover:bg-surface-hover hover:text-text`}
          >
            {t("target.dashboard.cta")}
          </Link>
        )}
      </div>
    );
  }

  if (column) {
    return (
      <div className="flex h-full min-w-0 flex-col gap-3 print:hidden">
        {items.map((target) => (
          <TargetLink
            key={target.id}
            href={hrefFor(target)}
            className="flex min-h-0 flex-1 flex-col"
          >
            <div className="flex h-full flex-col rounded-xl border border-border bg-surface p-3 shadow-card">
              <div className="mb-2 flex items-start justify-between gap-2">
                <p className="truncate text-sm font-semibold text-text">{targetLabel(target)}</p>
                {isEnded(target) ? (
                  <StatusBadge tone="error">{t("target.history.state.expired")}</StatusBadge>
                ) : null}
              </div>
              <TargetProgressBlock target={target} compact />
            </div>
          </TargetLink>
        ))}
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-stretch gap-2 print:hidden">
      {items.map((target) => (
        <TargetLink key={target.id} href={hrefFor(target)} className="min-w-[10rem] flex-1">
          <TargetProgressCompact target={target} />
        </TargetLink>
      ))}
    </div>
  );
}
