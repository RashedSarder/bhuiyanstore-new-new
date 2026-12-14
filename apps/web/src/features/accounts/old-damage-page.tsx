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

const PATH = "finance/old-damage";

/**
 * D163 কোম্পানির হিসাব → পুরোনো ড্যামেজ: date and amount only, posted as `companyDamage`. The
 * engine adds it to the damage part (ড্যামেজ ব্যালান্স) and lowers what we owe the company, like a
 * damage money return; this page only enters and lists the rows (labelled «ড্যামেজ»).
 */
export function OldDamagePage() {
  const { company, permissions, loginRoleKind } = useCurrentWorkspace();
  const id = useId();
  const confirm = useConfirm();
  const today = useToday();
  const [range, setRange] = useState<ReportRange>(() => presetRange("thisMonth", today));
  const entries = useMoneyEntries(company.id, range);
  const post = usePostMoneyEntry(company.id);
  const correct = useCorrectMoneyEntry(company.id);
  const remove = useDeleteMoneyEntry(company.id);
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [editing, setEditing] = useState<MoneyEntry | null>(null);
  // Super Admin and Manager (the server refuses a DSR login, D163).
  const canWrite = loginRoleKind !== "dsr" && permissions.includes("payment.post");
  const pending = post.isPending || correct.isPending || remove.isPending;

  function reset() {
    setEditing(null);
    setAmount("");
  }

  function startEdit(entry: MoneyEntry) {
    setEditing(entry);
    setDate(entry.date);
    setAmount(entry.amount);
    setError(undefined);
    setNotice(undefined);
  }

  async function submit() {
    setError(undefined);
    setNotice(undefined);
    const value = clean(amount);
    if (!/^\d+(\.\d{1,2})?$/.test(value) || !/[1-9]/.test(value)) {
      setError(t("validation.amountPositive"));
      return;
    }
    const body = { date, kind: "companyDamage" as const, amount: value };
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
      setNotice(t("oldDamage.posted"));
    } catch (e) {
      setError(describeError(e, []).form);
    }
  }

  async function deleteEntry(entry: MoneyEntry) {
    const ok = await confirm({
      title: t("common.confirmTitle"),
      message: t("oldDamage.deleteConfirm"),
      confirmLabel: t("common.delete"),
    });
    if (!ok) return;
    setError(undefined);
    setNotice(undefined);
    try {
      await remove.mutateAsync(entry.id);
      if (editing?.id === entry.id) reset();
    } catch (e) {
      setError(describeError(e, []).form);
    }
  }

  const rows = (entries.data ?? [])
    .filter((e) => e.kind === "companyDamage" && e.status === "posted")
    .sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? -1 : 1));

  return (
    <NavGate path={PATH}>
      <PageHeader title={t("nav.finance.oldDamage")} description={t("oldDamage.description")} />
      <div className="flex flex-col gap-6">
        {canWrite ? (
          <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:max-w-xl">
              <Field id={`${id}-date`} label={t("common.date")}>
                <DatePicker
                  id={`${id}-date`}
                  value={date}
                  max={today}
                  disabled={editing !== null}
                  onChange={setDate}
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
        {notice ? <StatePanel title={notice} /> : null}
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-lg font-semibold">{t("oldDamage.entries")}</h2>
            <DateRangePicker value={range} onChange={setRange} max={today} />
          </div>
          {range.from > range.to ? (
            <StatePanel tone="error" title={t("validation.period.endBeforeStart")} />
          ) : entries.isPending ? (
            <TableSkeleton rows={3} />
          ) : entries.isError ? (
            <QueryError error={entries.error} onRetry={() => void entries.refetch()} />
          ) : rows.length === 0 ? (
            <p className="text-sm text-text-muted">{t("oldDamage.empty")}</p>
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
    </NavGate>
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
              {t("common.kind")}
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
              <td className={tdClass}>
                <StatusBadge tone="error">{t("oldDamage.label")}</StatusBadge>
              </td>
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
