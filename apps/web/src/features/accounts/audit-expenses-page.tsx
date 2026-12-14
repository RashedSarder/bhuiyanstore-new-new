"use client";

import type { MoneyEntry } from "@bsd/contracts";
import { firstOfMonth, lastOfMonth, monthOf, sumAmounts } from "@bsd/domain";
import { formatShortDate, t } from "@bsd/i18n";
import { useId, useState } from "react";
import { Button } from "@/components/button";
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
import { DatePicker, MonthPicker } from "@/components/date-picker";
import { Field, inputClass } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { TableSkeleton } from "@/components/skeleton";
import { StatePanel } from "@/components/state-panel";
import { TableScroller } from "@/components/table-scroller";
import { describeError } from "@/data/ports/service-error";
import {
  useCorrectMoneyEntry,
  useDeleteMoneyEntry,
  useMoneyEntries,
  usePostMoneyEntry,
} from "@/data/queries";
import { clean } from "@/features/daily/daily-kit";
import { NavGate } from "@/features/shell/nav-gate";
import { useCurrentWorkspace } from "@/features/shell/workspace-context";
import { useToday } from "@/lib/today";

const PATH = "finance/audit";

/**
 * D162 বেতন ও খরচ → অডিট: date, reason and amount, posted as `auditExpense` (reason in the note).
 * Like মাসিক খরচ it lowers that month's নিট প্রফিট and never the day's হাতে জমা; মাসিক সারসংক্ষেপ
 * shows it on its own line. This page only enters and lists the rows.
 */
export function AuditExpensesPage() {
  const { company } = useCurrentWorkspace();
  const today = useToday();
  const current = monthOf(today);
  const [month, setMonth] = useState(current);

  return (
    <NavGate path={PATH}>
      <PageHeader
        title={t("nav.finance.audit")}
        description={t("audit.description")}
        actions={
          <MonthPicker
            id="audit-month"
            value={month}
            max={current}
            label={t("monthlyExpense.month")}
            onChange={setMonth}
          />
        }
      />
      {/* Remount per month so the form's date resets to that month. */}
      <MonthBody key={month} companyId={company.id} month={month} today={today} />
    </NavGate>
  );
}

function MonthBody({
  companyId,
  month,
  today,
}: {
  companyId: string;
  month: string;
  today: string;
}) {
  const id = useId();
  const confirm = useConfirm();
  const { permissions, loginRoleKind } = useCurrentWorkspace();
  const from = firstOfMonth(month);
  const monthEnd = lastOfMonth(month);
  const to = monthEnd > today ? today : monthEnd;
  const entries = useMoneyEntries(companyId, { from, to });
  const post = usePostMoneyEntry(companyId);
  const correct = useCorrectMoneyEntry(companyId);
  const remove = useDeleteMoneyEntry(companyId);
  const [date, setDate] = useState(to);
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [editing, setEditing] = useState<MoneyEntry | null>(null);
  // Super Admin and Manager (the server refuses a DSR login, D162).
  const canWrite = loginRoleKind !== "dsr" && permissions.includes("payment.post");
  const pending = post.isPending || correct.isPending || remove.isPending;

  function reset() {
    setEditing(null);
    setReason("");
    setAmount("");
    setDate(to);
  }

  function startEdit(entry: MoneyEntry) {
    setEditing(entry);
    setDate(entry.date);
    setReason(entry.note);
    setAmount(entry.amount);
    setError(undefined);
  }

  async function submit() {
    setError(undefined);
    const value = clean(amount);
    const note = reason.trim();
    if (date < from || date > to) {
      setError(t("monthlyExpense.dateOutsideMonth"));
      return;
    }
    if (!note) {
      setError(t("validation.audit.reasonRequired"));
      return;
    }
    if (!/^\d+(\.\d{1,2})?$/.test(value) || !/[1-9]/.test(value)) {
      setError(t("validation.amountPositive"));
      return;
    }
    const body = { date, kind: "auditExpense" as const, amount: value, note };
    try {
      if (editing) {
        const ok = await confirm({
          title: t("common.confirmTitle"),
          message: t("money.correctConfirm"),
          confirmLabel: t("common.confirm"),
        });
        if (!ok) return;
        await correct.mutateAsync({ entryId: editing.id, body });
      } else {
        await post.mutateAsync(body);
      }
      reset();
    } catch (e) {
      setError(describeError(e, []).form);
    }
  }

  async function deleteEntry(entry: MoneyEntry) {
    const ok = await confirm({
      title: t("common.confirmTitle"),
      message: t("audit.deleteConfirm"),
      confirmLabel: t("common.delete"),
    });
    if (!ok) return;
    setError(undefined);
    try {
      await remove.mutateAsync(entry.id);
      if (editing?.id === entry.id) reset();
    } catch (e) {
      setError(describeError(e, []).form);
    }
  }

  const rows = (entries.data ?? []).filter(
    (e) => e.kind === "auditExpense" && e.status === "posted",
  );

  return (
    <div className="flex flex-col gap-6">
      {canWrite ? (
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field id={`${id}-date`} label={t("common.date")}>
              <DatePicker
                id={`${id}-date`}
                value={date}
                min={from}
                max={to}
                disabled={editing !== null}
                onChange={setDate}
              />
            </Field>
            <Field id={`${id}-reason`} label={t("audit.reason")}>
              <input
                id={`${id}-reason`}
                value={reason}
                maxLength={200}
                onChange={(event) => setReason(event.target.value)}
                className={inputClass}
              />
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
              {pending ? t("common.posting") : editing ? t("money.correct") : t("common.post")}
            </Button>
            {editing ? (
              <Button disabled={pending} onClick={reset}>
                {t("common.cancel")}
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}
      {error ? <StatePanel tone="error" title={error} /> : null}
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("audit.entries")}</h2>
        {entries.isPending ? (
          <TableSkeleton rows={3} />
        ) : entries.isError ? (
          <QueryError error={entries.error} onRetry={() => void entries.refetch()} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-text-muted">{t("audit.empty")}</p>
        ) : (
          <EntriesTable
            rows={rows}
            canWrite={canWrite}
            pending={pending}
            onEdit={startEdit}
            onDelete={(entry) => void deleteEntry(entry)}
          />
        )}
      </section>
    </div>
  );
}

function EntriesTable({
  rows,
  canWrite,
  pending,
  onEdit,
  onDelete,
}: {
  rows: MoneyEntry[];
  canWrite: boolean;
  pending: boolean;
  onEdit: (entry: MoneyEntry) => void;
  onDelete: (entry: MoneyEntry) => void;
}) {
  return (
    <TableScroller>
      <table className={tableClass}>
        <thead className={theadClass}>
          <tr>
            <th scope="col" className={thClass}>
              {t("common.date")}
            </th>
            <th scope="col" className={thClass}>
              {t("audit.reason")}
            </th>
            <th scope="col" className={thNum}>
              {t("common.amount")}
            </th>
            {canWrite ? (
              <th scope="col" className={thClass}>
                <span className="sr-only">{t("common.edit")}</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((entry) => (
            <tr key={entry.id} className="border-t border-border">
              <td className={tdClass}>{formatShortDate(entry.date)}</td>
              <td className={tdClass}>{entry.note}</td>
              <td className={tdNum}>{money(entry.amount)}</td>
              {canWrite ? (
                <td className={`${tdClass} text-right`}>
                  <div className="flex justify-end gap-2">
                    <Button disabled={pending} onClick={() => onEdit(entry)}>
                      {t("common.edit")}
                    </Button>
                    <Button variant="danger" disabled={pending} onClick={() => onDelete(entry)}>
                      {t("common.delete")}
                    </Button>
                  </div>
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
            <td className={tdNum}>{money(sumAmounts(["0", ...rows.map((e) => e.amount)]))}</td>
            {canWrite ? <td className={tdClass} /> : null}
          </tr>
        </tfoot>
      </table>
    </TableScroller>
  );
}
