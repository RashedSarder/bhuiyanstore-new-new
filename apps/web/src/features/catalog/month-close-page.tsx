"use client";

import type { MonthCloseRow } from "@bsd/contracts";
import { formatBusinessDate, formatDateTime, formatMonth, t, type TranslationKey } from "@bsd/i18n";
import { useState } from "react";
import { Button } from "@/components/button";
import { useConfirm } from "@/components/confirm-dialog";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { TableSkeleton } from "@/components/skeleton";
import { StatePanel } from "@/components/state-panel";
import { StatusBadge } from "@/components/status-badge";
import { describeError } from "@/data/ports/service-error";
import { useMonthCloses, useMonthCommand } from "@/data/queries";
import { NavGate } from "@/features/shell/nav-gate";
import { useCurrentWorkspace } from "@/features/shell/workspace-context";

const PATH = "masters/month-close";

/**
 * D169: close or reopen a month from সেটআপ. A closed month stays fully viewable; only new or
 * changed entries dated in it are refused. Months close oldest first and reopen newest first.
 */
function MonthRow({
  row,
  pending,
  onCommand,
}: {
  row: MonthCloseRow;
  pending: boolean;
  onCommand: (row: MonthCloseRow, action: "close" | "reopen") => void;
}) {
  const closed = row.status === "closed";
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface p-3">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="font-medium">{formatMonth(row.month)}</span>
          <StatusBadge tone={closed ? "success" : "brand"}>
            {t(`month.status.${row.status}` as TranslationKey)}
          </StatusBadge>
        </div>
        {closed && row.closedAt ? (
          <p className="mt-1 text-sm text-text-muted">
            {t("month.closedBy")} {row.closedByName ?? ""} · {formatDateTime(row.closedAt)}
          </p>
        ) : null}
        {row.status === "open" && row.closeBlockedBy ? (
          <p className="mt-1 text-sm text-text-muted">{t(row.closeBlockedBy as TranslationKey)}</p>
        ) : null}
      </div>
      {row.canClose ? (
        <Button variant="primary" disabled={pending} onClick={() => onCommand(row, "close")}>
          {t("month.close")}
        </Button>
      ) : null}
      {row.canReopen ? (
        <Button variant="danger" disabled={pending} onClick={() => onCommand(row, "reopen")}>
          {t("month.reopen")}
        </Button>
      ) : null}
    </li>
  );
}

function MonthClose() {
  const { company } = useCurrentWorkspace();
  const list = useMonthCloses(company.id);
  const command = useMonthCommand(company.id);
  const confirm = useConfirm();
  const [error, setError] = useState<string | undefined>();

  async function run(row: MonthCloseRow, action: "close" | "reopen") {
    const ok = await confirm({
      title: `${formatMonth(row.month)} — ${t(action === "close" ? "month.close" : "month.reopen")}`,
      message: t(action === "close" ? "month.closeConfirm" : "month.reopenConfirm"),
      detail: t("monthClose.viewStays"),
      confirmLabel: t(action === "close" ? "month.close" : "month.reopen"),
    });
    if (!ok) return;
    setError(undefined);
    try {
      await command.mutateAsync({ action, month: row.month });
    } catch (failure) {
      const described = describeError(failure, ["month"]);
      setError(described.fields.month ?? described.form);
    }
  }

  let body: React.ReactNode;
  if (list.isPending) body = <TableSkeleton rows={3} columns={2} />;
  else if (list.isError) {
    body = <QueryError error={list.error} onRetry={() => void list.refetch()} />;
  } else if (list.data.months.length === 0) {
    body = <StatePanel title={t("monthClose.empty")} />;
  } else {
    body = (
      <ul className="grid max-w-3xl gap-3">
        {list.data.months.map((row) => (
          <MonthRow key={row.month} row={row} pending={command.isPending} onCommand={run} />
        ))}
      </ul>
    );
  }

  return (
    <>
      <PageHeader title={t("nav.masters.monthClose")} />
      <p className="mb-2 max-w-3xl text-sm text-text-muted">{t("monthClose.intro")}</p>
      {list.data?.cutoffDate ? (
        <p className="mb-4 text-sm text-text-muted">
          {t("monthClose.cutoff")} {formatBusinessDate(list.data.cutoffDate)}
        </p>
      ) : null}
      {error ? (
        <p className="mb-3 text-sm text-error" role="alert">
          {error}
        </p>
      ) : null}
      {body}
    </>
  );
}

export function MonthClosePage() {
  return (
    <NavGate path={PATH}>
      <MonthClose />
    </NavGate>
  );
}
