"use client";

import { formatBusinessDate, t } from "@bsd/i18n";
import { useEffect, useRef } from "react";
import { Button } from "@/components/button";
import { QueryError } from "@/components/query-error";
import { TableSkeleton } from "@/components/skeleton";
import { StatePanel } from "@/components/state-panel";
import type { ReportRange } from "@bsd/contracts";
import { useHistoryDsrSrRange } from "@/data/queries";
import { SrProductsTable } from "@/features/history/dsr-sr-month";

/**
 * D160: dashboard এসআর অনুযায়ী → 👁 opens that SR's product table (History → ডিএসআর শিট's
 * details table) for the dashboard's own period, so its totals match the SR's row.
 */
export function SrProductsDialog({
  companyId,
  range,
  sr,
  onClose,
}: {
  companyId: string;
  range: ReportRange;
  /** The SR whose products are shown; null keeps the dialog closed. */
  sr: { id: string; name: string } | null;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const open = sr !== null;
  const query = useHistoryDsrSrRange(companyId, range, open);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const period =
    range.from === range.to
      ? formatBusinessDate(range.from)
      : `${formatBusinessDate(range.from)} – ${formatBusinessDate(range.to)}`;
  const row = sr ? query.data?.srs.find((s) => s.srId === sr.id) : undefined;

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-label={sr?.name ?? t("dashboard.section.bySr")}
      className="m-auto w-full max-w-5xl rounded-2xl border border-border bg-surface p-0 text-text shadow-raised"
    >
      {sr ? (
        <div className="flex flex-col gap-4 p-5 sm:p-6">
          {query.isPending ? (
            <TableSkeleton rows={5} columns={7} />
          ) : query.isError ? (
            <QueryError error={query.error} onRetry={() => void query.refetch()} />
          ) : row ? (
            <SrProductsTable sr={row} period={period} />
          ) : (
            <StatePanel compact title={t("history.srMonth.empty")} />
          )}
          <div className="flex justify-end">
            <Button variant="secondary" onClick={onClose}>
              {t("nav.close")}
            </Button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
