"use client";

import type { MoneyEntry, ReportRange } from "@bsd/contracts";
import { sumAmounts } from "@bsd/domain";
import { formatShortDate, t } from "@bsd/i18n";
import { useId, useState } from "react";
import { Button } from "@/components/button";
import { presetRange } from "@/components/calendar-math";
import { useConfirm } from "@/components/confirm-dialog";
import {
  money,
  tableClass,
  tdClass,
  tdNum,
  thClass,
  thNum,
  theadClass,
} from "@/components/data-table";
import { DatePicker, DateRangePicker } from "@/components/date-picker";
import { Field, inputClass } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { TableSkeleton } from "@/components/skeleton";
import { StatePanel } from "@/components/state-panel";
import { StatusBadge } from "@/components/status-badge";
import { TableScroller } from "@/components/table-scroller";
import { describeError } from "@/data/ports/service-error";
import { useDeleteMoneyEntry, useMoneyEntries, usePostMoneyEntry } from "@/data/queries";
import { clean } from "@/features/daily/daily-kit";
import { NavGate } from "@/features/shell/nav-gate";
import { useCurrentWorkspace } from "@/features/shell/workspace-context";
import { useToday } from "@/lib/today";

const PATH = "opening/old-rebate";

/**
 * প্রারম্ভিক তথ্য → পুরোনো রিবেট: a rebate claim from before the software started, entered by
 * date and taka only (no cartons, pieces or rate). It posts as a plain `rebateClaim`, so it adds
 * to the incentive part (ইনসেনটিভ ব্যালান্স) exactly like a rebate entered on কোম্পানিতে জমা.
 */
export function OldRebatePage() {
  const { company, permissions, loginRoleKind } = useCurrentWorkspace();
  const id = useId();
  const confirm = useConfirm();
  const today = useToday();
  const [range, setRange] = useState<ReportRange>(() => presetRange("thisMonth", today));
  const entries = useMoneyEntries(company.id, range);
  const post = usePostMoneyEntry(company.id);
  const remove = useDeleteMoneyEntry(company.id);
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  // Super Admin and Manager can write; a DSR login is refused by the server.
  const canWrite = loginRoleKind !== "dsr" && permissions.includes("payment.post");
  const pending = post.isPending || remove.isPending;

  async function submit() {
    setError(undefined);
    setNotice(undefined);
    const value = clean(amount);
    if (!/^\d+(\.\d{1,2})?$/.test(value) || !/[1-9]/.test(value)) {
      setError(t("validation.amountPositive"));
      return;
    }
    try {
      await post.mutateAsync({ date, kind: "rebateClaim", amount: value });
      setAmount("");
      setNotice(t("oldRebate.posted"));
    } catch (e) {
      setError(describeError(e, []).form);
    }
  }

  async function deleteEntry(entry: MoneyEntry) {
    const ok = await confirm({
      title: t("common.confirmTitle"),
      message: t("oldRebate.deleteConfirm"),
      confirmLabel: t("common.delete"),
    });
    if (!ok) return;
    setError(undefined);
    setNotice(undefined);
    try {
      await remove.mutateAsync(entry.id);
    } catch (e) {
      setError(describeError(e, []).form);
    }
  }

  // Only the amount-only rows: a rebate with pieces and rate stays on কোম্পানিতে জমা.
  const rows = (entries.data ?? [])
    .filter((e) => e.kind === "rebateClaim" && e.pieces === null && e.status === "posted")
    .sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1));

  return (
    <NavGate path={PATH}>
      <PageHeader title={t("oldRebate.title")} description={t("oldRebate.description")} />
      <div className="flex flex-col gap-6">
        {canWrite ? (
          <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:max-w-xl">
              <Field id={`${id}-date`} label={t("common.date")}>
                <DatePicker id={`${id}-date`} value={date} max={today} onChange={setDate} />
              </Field>
              <Field id={`${id}-amount`} label={t("common.amount")}>
                <input
                  id={`${id}-amount`}
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void submit();
                  }}
                  className={inputClass}
                />
              </Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={pending} onClick={() => void submit()}>
                {pending ? t("common.posting") : t("common.post")}
              </Button>
            </div>
          </section>
        ) : null}
        {error ? <StatePanel tone="error" title={error} /> : null}
        {notice ? <StatePanel title={notice} /> : null}
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-lg font-semibold">{t("oldRebate.entries")}</h2>
            <DateRangePicker value={range} onChange={setRange} max={today} />
          </div>
          {range.from > range.to ? (
            <StatePanel tone="error" title={t("validation.period.endBeforeStart")} />
          ) : entries.isPending ? (
            <TableSkeleton rows={3} />
          ) : entries.isError ? (
            <QueryError error={entries.error} onRetry={() => void entries.refetch()} />
          ) : rows.length === 0 ? (
            <p className="text-sm text-text-muted">{t("oldRebate.empty")}</p>
          ) : (
            <TableScroller>
              <table className={tableClass}>
                <thead className={theadClass}>
                  <tr>
                    <th scope="col" className={thClass}>
                      {t("common.date")}
                    </th>
                    <th scope="col" className={thClass}>
                      {t("common.kind")}
                    </th>
                    <th scope="col" className={thNum}>
                      {t("common.amount")}
                    </th>
                    {canWrite ? (
                      <th scope="col" className={thClass}>
                        <span className="sr-only">{t("common.delete")}</span>
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((entry) => (
                    <tr key={entry.id} className="border-t border-border">
                      <td className={tdClass}>{formatShortDate(entry.date)}</td>
                      <td className={tdClass}>
                        <StatusBadge tone="success">{t("oldRebate.label")}</StatusBadge>
                      </td>
                      <td className={tdNum}>{money(entry.amount)}</td>
                      {canWrite ? (
                        <td className={`${tdClass} text-right`}>
                          <Button
                            variant="danger"
                            disabled={pending}
                            onClick={() => void deleteEntry(entry)}
                          >
                            {t("common.delete")}
                          </Button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-border font-semibold">
                    <th scope="row" colSpan={2} className={`${tdClass} text-left`}>
                      {t("common.total")}
                    </th>
                    <td className={tdNum}>
                      {money(sumAmounts(["0", ...rows.map((e) => e.amount)]))}
                    </td>
                    {canWrite ? <td className={tdClass} /> : null}
                  </tr>
                </tfoot>
              </table>
            </TableScroller>
          )}
        </section>
      </div>
    </NavGate>
  );
}
