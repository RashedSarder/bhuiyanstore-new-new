"use client";

import type { DashboardSummary } from "@bsd/contracts";
import { formatBusinessDate, t } from "@bsd/i18n";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { Button } from "@/components/button";
import {
  money,
  stickyCell,
  stickyHead,
  tableClass,
  tdClass,
  tdNum,
  thClass,
  thNum,
  theadClass,
} from "@/components/data-table";
import { TableScroller } from "@/components/table-scroller";
import { companyHref } from "@/features/shell/navigation";

type PendingDay = NonNullable<DashboardSummary["cashInHandHandover"]>["pendingDays"][number];

/** The daily sheet (দৈনিক হিসাব) of one date. */
export function dailySheetHref(companyId: string, date: string): string {
  return `${companyHref(companyId, "sales/daily-summaries")}?date=${date}`;
}

/**
 * Every date that still has হাতে জমা waiting for approval. A date opens its daily sheet; with
 * `onApproveDay` / `onApproveAll` (Super Admin) the dates can also be approved right here.
 */
export function PendingHandoverDialog({
  open,
  companyId,
  days,
  pendingAmount,
  approving,
  onApproveDay,
  onApproveAll,
  onClose,
}: {
  open: boolean;
  companyId: string;
  days: PendingDay[];
  pendingAmount: string;
  approving: boolean;
  onApproveDay?: ((date: string) => void) | undefined;
  onApproveAll?: (() => void) | undefined;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const canApproveAll = onApproveAll !== undefined && days.some((day) => day.approvable);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      aria-label={t("dashboard.pending.title")}
      className="m-auto w-full max-w-2xl rounded-2xl border border-border bg-surface p-0 text-text shadow-raised"
    >
      {open ? (
        <div className="flex flex-col gap-4 p-5 sm:p-6">
          <h2 className="text-lg font-semibold tracking-tight">{t("dashboard.pending.title")}</h2>
          <TableScroller>
            <table className={tableClass}>
              <thead className={theadClass}>
                <tr>
                  <th scope="col" className={`${thClass} ${stickyHead}`}>
                    {t("common.date")}
                  </th>
                  <th scope="col" className={thNum}>
                    {t("common.amount")}
                  </th>
                  <th scope="col" className={thClass}>
                    {t("common.actions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {days.map((day) => (
                  <tr key={day.date} className="border-t border-border">
                    <th scope="row" className={`${tdClass} ${stickyCell} text-left font-medium`}>
                      {formatBusinessDate(day.date)}
                    </th>
                    <td className={`${tdNum} font-semibold`}>{money(day.amount)}</td>
                    <td className={tdClass}>
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={dailySheetHref(companyId, day.date)}
                          className="text-sm font-medium text-brand underline-offset-2 hover:underline"
                        >
                          {t("dashboard.pending.openDay")}
                        </Link>
                        {onApproveDay && day.approvable ? (
                          <Button
                            variant="success"
                            disabled={approving}
                            className="min-h-0 px-3 py-1"
                            onClick={() => onApproveDay(day.date)}
                          >
                            {t("dsr.handover.approveSuperAdmin")}
                          </Button>
                        ) : null}
                        {onApproveDay && !day.approvable ? (
                          <span className="text-xs text-text-muted">
                            {t("dashboard.pending.notSubmitted")}
                          </span>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-border-strong">
                  <th scope="row" className={`${tdClass} ${stickyCell} text-left font-semibold`}>
                    {t("dashboard.pending.total")}
                  </th>
                  <td className={`${tdNum} font-semibold`}>{money(pendingAmount)}</td>
                  <td className={tdClass} />
                </tr>
              </tfoot>
            </table>
          </TableScroller>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              {t("nav.close")}
            </Button>
            {canApproveAll ? (
              <Button variant="success" disabled={approving} onClick={onApproveAll}>
                {t("dashboard.pending.approveAll")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
