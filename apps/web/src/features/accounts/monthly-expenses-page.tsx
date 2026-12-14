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
import { FormSkeleton, TableSkeleton } from "@/components/skeleton";
import { StatePanel } from "@/components/state-panel";
import { TableScroller } from "@/components/table-scroller";
import { describeError } from "@/data/ports/service-error";
import {
  useConfigList,
  useCorrectMoneyEntry,
  useDeleteMoneyEntry,
  useMoneyEntries,
  usePostMoneyEntry,
} from "@/data/queries";
import { clean } from "@/features/daily/daily-kit";
import { NavGate } from "@/features/shell/nav-gate";
import { useCurrentWorkspace } from "@/features/shell/workspace-context";
import { useToday } from "@/lib/today";

const PATH = "finance/monthly-expenses";

/**
 * D155 বেতন ও খরচ → মাসিক খরচ: গোডাউন ভাড়া, গ্যারেজ ভাড়া, বিদ্যুৎ বিল and any other category of kind
 * `monthly`, posted as `monthlyExpense`. The engine counts it in অপারেটিং খরচ and নিট প্রফিট but
 * not in the day's হাতে জমা; this page only enters and lists the rows.
 */
export function MonthlyExpensesPage() {
  const { company } = useCurrentWorkspace();
  const today = useToday();
  const current = monthOf(today);
  const [month, setMonth] = useState(current);

  return (
    <NavGate path={PATH}>
      <PageHeader
        title={t("nav.finance.monthlyExpenses")}
        description={t("monthlyExpense.description")}
        actions={
          <MonthPicker
            id="monthly-expense-month"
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
  const categories = useConfigList("expenseCategories");
  const entries = useMoneyEntries(companyId, { from, to });
  const post = usePostMoneyEntry(companyId);
  const correct = useCorrectMoneyEntry(companyId);
  const remove = useDeleteMoneyEntry(companyId);
  const [date, setDate] = useState(to);
  const [categoryId, setCategoryId] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [editing, setEditing] = useState<MoneyEntry | null>(null);
  // Super Admin and Manager (the server refuses a DSR login, D155).
  const canWrite = loginRoleKind !== "dsr" && permissions.includes("payment.post");
  const pending = post.isPending || correct.isPending || remove.isPending;
  const monthly = (categories.data ?? []).filter((c) => c.kind === "monthly");
  const choices = monthly.filter((c) => c.active || c.id === editing?.expenseCategoryId);

  function reset() {
    setEditing(null);
    setCategoryId("");
    setAmount("");
    setDate(to);
  }

  function startEdit(entry: MoneyEntry) {
    setEditing(entry);
    setDate(entry.date);
    setCategoryId(entry.expenseCategoryId ?? "");
    setAmount(entry.amount);
    setError(undefined);
  }

  async function submit() {
    setError(undefined);
    const value = clean(amount);
    if (!/^\d+(\.\d{1,2})?$/.test(value) || !/[1-9]/.test(value)) {
      setError(t("validation.amountPositive"));
      return;
    }
    if (!categoryId) {
      setError(t("validation.daily.categoryRequired"));
      return;
    }
    if (date < from || date > to) {
      setError(t("monthlyExpense.dateOutsideMonth"));
      return;
    }
    const body = {
      date,
      kind: "monthlyExpense" as const,
      amount: value,
      expenseCategoryId: categoryId,
    };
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
      message: t("monthlyExpense.deleteConfirm"),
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
    (e) => e.kind === "monthlyExpense" && e.status === "posted",
  );

  return (
    <div className="flex flex-col gap-6">
      {canWrite ? (
        <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
          {categories.isPending ? (
            <FormSkeleton fields={3} />
          ) : categories.isError ? (
            <QueryError error={categories.error} onRetry={() => void categories.refetch()} />
          ) : monthly.length === 0 ? (
            <StatePanel title={t("monthlyExpense.noCategory")} />
          ) : (
            <>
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
                <Field id={`${id}-category`} label={t("money.category")}>
                  <select
                    id={`${id}-category`}
                    value={categoryId}
                    onChange={(event) => setCategoryId(event.target.value)}
                    className={inputClass}
                  >
                    <option value="">—</option>
                    {choices.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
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
            </>
          )}
        </section>
      ) : null}
      {error ? <StatePanel tone="error" title={error} /> : null}
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">{t("monthlyExpense.entries")}</h2>
        {entries.isPending ? (
          <TableSkeleton rows={3} />
        ) : entries.isError ? (
          <QueryError error={entries.error} onRetry={() => void entries.refetch()} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-text-muted">{t("monthlyExpense.empty")}</p>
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
              {t("money.category")}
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
              <td className={tdClass}>{entry.categoryName}</td>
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
