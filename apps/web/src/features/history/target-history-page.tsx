"use client";

import type {
  OrderTarget,
  OrderTargetHistoryAction,
  OrderTargetHistoryEntry,
} from "@bsd/contracts";
import { businessDateOf } from "@bsd/domain";
import { formatBusinessDate, formatAmount, formatCount, t, type TranslationKey } from "@bsd/i18n";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { StatePanel } from "@/components/state-panel";
import { StatusBadge } from "@/components/status-badge";
import { TableScroller } from "@/components/table-scroller";
import { tableClass, theadClass, thClass, tdClass, tdNum, thNum } from "@/components/data-table";
import { TableSkeleton } from "@/components/skeleton";
import { useEndedOrderTargets, useOrderTargetHistory } from "@/data/queries";
import { NavGate } from "@/features/shell/nav-gate";
import { useCurrentWorkspace } from "@/features/shell/workspace-context";
import { TargetProgressBlock, targetLabel } from "@/features/targets/target-progress";

const PATH = "history/targets";

const ACTION_KEYS: Record<OrderTargetHistoryAction, TranslationKey> = {
  create: "target.history.action.create",
  update: "target.history.action.update",
  archive: "target.history.action.archive",
  delete: "target.history.action.delete",
};

/** Same wording as the targets page: one product name, several names joined, or the overall label. */
function entryLabel(entry: OrderTargetHistoryEntry): string {
  if (entry.kind === "overall") return t("target.kind.overall");
  if (entry.products.length === 0) return t("target.kind.product");
  if (entry.products.length === 1) {
    const [product] = entry.products;
    if (product) return `${product.name}${product.sku ? ` (${product.sku})` : ""}`;
  }
  return entry.products.map((p) => p.name).join(" · ");
}

/** D156: one ended (past end date) or archived target with its final progress for that window. */
function EndedTargetCard({ target }: { target: OrderTarget }) {
  const archived = target.status === "archived";
  return (
    <li className="rounded-xl border border-border bg-surface p-4 shadow-card sm:p-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold text-text">{targetLabel(target)}</h3>
          <p className="text-sm text-text-muted">
            {formatBusinessDate(target.startDate)} – {formatBusinessDate(target.endDate)}
          </p>
        </div>
        <StatusBadge tone={archived ? "muted" : "error"}>
          {t(archived ? "target.history.state.archived" : "target.history.state.expired")}
        </StatusBadge>
      </div>
      <TargetProgressBlock target={target} />
    </li>
  );
}

function EndedTargets() {
  const { company } = useCurrentWorkspace();
  const ended = useEndedOrderTargets(company.id);

  return (
    <section className="flex flex-col gap-3" aria-labelledby="ended-targets-title">
      <div>
        <h2 id="ended-targets-title" className="text-base font-semibold text-text">
          {t("target.history.ended")}
        </h2>
        <p className="text-sm text-text-muted">{t("target.history.endedHint")}</p>
      </div>
      {ended.isPending ? (
        <TableSkeleton rows={3} columns={3} />
      ) : ended.isError ? (
        <QueryError error={ended.error} onRetry={() => void ended.refetch()} />
      ) : ended.data.items.length === 0 ? (
        <StatePanel compact title={t("target.history.endedEmpty")} />
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {ended.data.items.map((target) => (
            <EndedTargetCard key={target.id} target={target} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ChangeLog() {
  const { company } = useCurrentWorkspace();
  const history = useOrderTargetHistory(company.id);

  let body: React.ReactNode;
  if (history.isPending) body = <TableSkeleton rows={6} columns={6} />;
  else if (history.isError) {
    body = <QueryError error={history.error} onRetry={() => void history.refetch()} />;
  } else if (history.data.items.length === 0) {
    body = <StatePanel compact title={t("target.history.empty")} />;
  } else {
    body = (
      <TableScroller>
        <table className={tableClass}>
          <thead className={theadClass}>
            <tr>
              <th className={thClass}>{t("target.history.when")}</th>
              <th className={thClass}>{t("target.history.action")}</th>
              <th className={thClass}>{t("target.history.target")}</th>
              <th className={thNum}>
                {t("target.amount")} / {t("target.cartons")}
              </th>
              <th className={thClass}>{t("target.history.period")}</th>
              <th className={thClass}>{t("target.history.by")}</th>
            </tr>
          </thead>
          <tbody>
            {history.data.items.map((entry) => (
              <tr key={entry.id} className="border-t border-border">
                <td className={tdClass}>
                  {formatBusinessDate(businessDateOf(new Date(entry.createdAt)))}
                </td>
                <td className={tdClass}>{t(ACTION_KEYS[entry.action])}</td>
                <td className={tdClass}>{entryLabel(entry)}</td>
                <td className={tdNum}>
                  {entry.kind === "overall"
                    ? formatAmount(entry.amount ?? "0")
                    : formatCount(entry.quantityCartons ?? "0")}
                </td>
                <td className={tdClass}>
                  {formatBusinessDate(entry.startDate)} – {formatBusinessDate(entry.endDate)}
                </td>
                <td className={tdClass}>{entry.actorName}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroller>
    );
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="target-changes-title">
      <h2 id="target-changes-title" className="text-base font-semibold text-text">
        {t("target.history.changes")}
      </h2>
      {body}
    </section>
  );
}

export function TargetHistoryPage() {
  return (
    <NavGate path={PATH}>
      <PageHeader title={t("nav.history.targets")} description={t("target.history.description")} />
      <div className="flex flex-col gap-8">
        <EndedTargets />
        <ChangeLog />
      </div>
    </NavGate>
  );
}
