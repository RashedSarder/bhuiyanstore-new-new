"use client";

import type { PreviousDueList, PreviousDueRecord } from "@bsd/contracts";
import { monthOf, toDecimal } from "@bsd/domain";
import { formatDateTime, formatMoney, formatMonth, normalizeDigits, t } from "@bsd/i18n";
import { useState } from "react";
import { Button } from "@/components/button";
import { useConfirm } from "@/components/confirm-dialog";
import { tableClass, tdClass, tdNum, thClass, thNum, theadClass } from "@/components/data-table";
import { MonthPicker } from "@/components/date-picker";
import { Field, inputClass } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { Skeleton, TableSkeleton } from "@/components/skeleton";
import { StatePanel } from "@/components/state-panel";
import { TableScroller } from "@/components/table-scroller";
import { describeError } from "@/data/ports/service-error";
import {
  useApplyPreviousDueReduction,
  useCancelPreviousDueReduction,
  useCreatePreviousDue,
  useDeletePreviousDue,
  usePreviousDueMonth,
  usePreviousDues,
  useUpdatePreviousDue,
} from "@/data/queries";
import { NavGate } from "@/features/shell/nav-gate";
import { useCurrentWorkspace } from "@/features/shell/workspace-context";
import { useToday } from "@/lib/today";

export function PreviousDuePage() {
  const { company } = useCurrentWorkspace();
  const query = usePreviousDues(company.id);

  return (
    <NavGate path="master/previous-due">
      <PageHeader title={t("nav.master.previousDue")} description={t("previousDue.description")} />
      {query.isPending ? (
        <TableSkeleton rows={4} columns={5} />
      ) : query.isError ? (
        <QueryError error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <div className="flex flex-col gap-8">
          <Roster companyId={company.id} view={query.data} />
          <PayForm companyId={company.id} view={query.data} />
          <Payments companyId={company.id} view={query.data} />
        </div>
      )}
    </NavGate>
  );
}

function Roster({ companyId, view }: { companyId: string; view: PreviousDueList }) {
  const create = useCreatePreviousDue(companyId);
  const update = useUpdatePreviousDue(companyId);
  const remove = useDeletePreviousDue(companyId);
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draftReason, setDraftReason] = useState("");
  const [draftAmount, setDraftAmount] = useState("");
  const [error, setError] = useState<string | undefined>();
  const busy = create.isPending || update.isPending || remove.isPending;

  const run = async (action: () => Promise<unknown>) => {
    setError(undefined);
    try {
      await action();
      return true;
    } catch (caught) {
      setError(describeError(caught, []).form);
      return false;
    }
  };

  const startEdit = (row: PreviousDueRecord) => {
    setEditing(row.id);
    setDraftReason(row.reason);
    setDraftAmount(row.amount);
  };

  return (
    <div className="flex flex-col gap-6">
      {error ? <StatePanel tone="error" title={error} /> : null}

      <p className="text-sm text-text-muted">
        {t("previousDue.openTotal")}:{" "}
        <span className="font-medium text-text">{formatMoney(view.openTotal)}</span>
      </p>

      <section className="flex flex-col gap-3">
        <form
          className="flex flex-wrap items-end gap-2 print:hidden"
          onSubmit={(event) => {
            event.preventDefault();
            const nextReason = reason.trim();
            const nextAmount = amount.trim();
            if (!nextReason || !nextAmount) return;
            void run(async () => {
              await create.mutateAsync({ reason: nextReason, amount: nextAmount });
              setReason("");
              setAmount("");
            });
          }}
        >
          <Field id="previous-due-reason" label={t("previousDue.reason")} className="w-72">
            <input
              id="previous-due-reason"
              className={inputClass}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          <Field id="previous-due-amount" label={t("previousDue.amount")} className="w-36">
            <input
              id="previous-due-amount"
              className={`${inputClass} text-right`}
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(normalizeDigits(event.target.value))}
            />
          </Field>
          <Button
            variant="primary"
            type="submit"
            disabled={busy || reason.trim() === "" || amount.trim() === ""}
          >
            {t("previousDue.add")}
          </Button>
        </form>

        <TableScroller>
          <table className={tableClass}>
            <thead className={theadClass}>
              <tr>
                <th scope="col" className={thClass}>
                  {t("previousDue.reason")}
                </th>
                <th scope="col" className={thNum}>
                  {t("previousDue.total")}
                </th>
                <th scope="col" className={thNum}>
                  {t("previousDue.paid")}
                </th>
                <th scope="col" className={thNum}>
                  {t("previousDue.remaining")}
                </th>
                <th scope="col" className={`${thClass} print:hidden`}>
                  {t("common.edit")}
                </th>
              </tr>
            </thead>
            <tbody>
              {view.items.length === 0 ? (
                <tr>
                  <td className={tdClass} colSpan={5}>
                    {t("previousDue.empty")}
                  </td>
                </tr>
              ) : (
                view.items.map((row) => {
                  const isEditing = editing === row.id;
                  return (
                    <tr key={row.id} className="border-t border-border">
                      <td className={tdClass}>
                        {isEditing ? (
                          <input
                            className={inputClass}
                            aria-label={t("previousDue.reason")}
                            value={draftReason}
                            onChange={(event) => setDraftReason(event.target.value)}
                          />
                        ) : (
                          <span className={row.amount === "0.00" ? "text-text-muted" : ""}>
                            {row.reason}
                          </span>
                        )}
                      </td>
                      <td className={tdNum}>{formatMoney(row.total)}</td>
                      <td className={`${tdNum} text-success`}>{formatMoney(row.paid)}</td>
                      <td className={tdNum}>
                        {isEditing ? (
                          <input
                            className={`${inputClass} w-32 text-right`}
                            inputMode="decimal"
                            aria-label={t("previousDue.remaining")}
                            value={draftAmount}
                            onChange={(event) =>
                              setDraftAmount(normalizeDigits(event.target.value))
                            }
                          />
                        ) : (
                          <span className="font-medium">{formatMoney(row.amount)}</span>
                        )}
                      </td>
                      <td className={`${tdClass} print:hidden`}>
                        {isEditing ? (
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="primary"
                              type="button"
                              disabled={
                                busy || draftReason.trim() === "" || draftAmount.trim() === ""
                              }
                              onClick={() => {
                                void run(async () => {
                                  await update.mutateAsync({
                                    previousDueId: row.id,
                                    input: {
                                      reason: draftReason.trim(),
                                      amount: draftAmount.trim(),
                                    },
                                  });
                                  setEditing(null);
                                });
                              }}
                            >
                              {t("common.save")}
                            </Button>
                            <Button type="button" disabled={busy} onClick={() => setEditing(null)}>
                              {t("common.cancel")}
                            </Button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-2">
                            <Button type="button" disabled={busy} onClick={() => startEdit(row)}>
                              {t("common.edit")}
                            </Button>
                            <Button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                if (!window.confirm(t("previousDue.deleteConfirm"))) return;
                                void run(async () => {
                                  await remove.mutateAsync(row.id);
                                });
                              }}
                            >
                              {t("common.delete")}
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableScroller>
      </section>
    </div>
  );
}

/**
 * D167: পরিশোধ করুন — pay an amount off one open due against a month's net profit (default this
 * month). Shows that month's net profit, what it already paid and what may still be paid.
 */
function PayForm({ companyId, view }: { companyId: string; view: PreviousDueList }) {
  const today = useToday();
  const [month, setMonth] = useState(monthOf(today));
  const info = usePreviousDueMonth(companyId, month);
  const pay = useApplyPreviousDueReduction(companyId);
  const [previousDueId, setPreviousDueId] = useState("");
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | undefined>();

  const openItems = view.items.filter((row) => /[1-9]/.test(row.amount));
  const selectedId = openItems.some((row) => row.id === previousDueId)
    ? previousDueId
    : (openItems[0]?.id ?? "");
  const selected = openItems.find((row) => row.id === selectedId);
  const typed = normalizeDigits(amount.trim());
  const valid = /^\d+(\.\d{1,2})?$/.test(typed) && toDecimal(typed).gt(0);
  const afterProfit =
    info.data && valid
      ? toDecimal(info.data.totalProfit).sub(toDecimal(info.data.paid)).sub(toDecimal(typed))
      : null;
  const blocked = info.data?.partnersPaid === true;

  async function submit() {
    if (!selectedId || !valid) return;
    setError(undefined);
    try {
      await pay.mutateAsync({ previousDueId: selectedId, month, amount: typed });
      setAmount("");
    } catch (caught) {
      setError(describeError(caught, []).form);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-card print:hidden">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">{t("previousDue.payTitle")}</h2>
        <p className="text-sm text-text-muted">{t("previousDue.payHint")}</p>
      </div>
      {error ? <StatePanel tone="error" title={error} compact /> : null}

      {info.isPending ? (
        <Skeleton className="h-14 w-full" />
      ) : info.isError ? (
        <QueryError error={info.error} onRetry={() => void info.refetch()} />
      ) : (
        <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
          <div className="bg-surface px-3 py-2">
            <dt className="text-[11px] text-text-muted">
              {t("previousDue.monthProfit")} — {formatMonth(month)}
            </dt>
            <dd className="text-sm font-semibold tabular-nums">
              {formatMoney(info.data.totalProfit)}
            </dd>
          </div>
          <div className="bg-surface px-3 py-2">
            <dt className="text-[11px] text-text-muted">{t("previousDue.monthPaid")}</dt>
            <dd className="text-sm font-semibold tabular-nums">{formatMoney(info.data.paid)}</dd>
          </div>
          <div className="bg-surface px-3 py-2">
            <dt className="text-[11px] text-text-muted">{t("previousDue.monthPayable")}</dt>
            <dd className="text-sm font-semibold text-success tabular-nums">
              {formatMoney(info.data.payable)}
            </dd>
          </div>
        </dl>
      )}
      {blocked ? (
        <StatePanel tone="warning" title={t("validation.previousDue.monthPaid")} compact />
      ) : null}

      {openItems.length === 0 ? (
        <p className="text-sm text-text-muted">{t("previousDue.noneOpen")}</p>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <Field id="previous-due-pay-due" label={t("nav.master.previousDue")} className="min-w-56">
            <select
              id="previous-due-pay-due"
              className={inputClass}
              value={selectedId}
              onChange={(event) => setPreviousDueId(event.target.value)}
            >
              {openItems.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.reason} — {formatMoney(row.amount)}
                </option>
              ))}
            </select>
          </Field>
          <MonthPicker
            id="previous-due-pay-month"
            value={month}
            max={monthOf(today)}
            label={t("previousDue.payMonth")}
            onChange={setMonth}
            className="w-44"
          />
          <Field id="previous-due-pay-amount" label={t("previousDue.payAmount")} className="w-40">
            <input
              id="previous-due-pay-amount"
              className={`${inputClass} text-right`}
              inputMode="decimal"
              value={amount}
              placeholder={selected ? selected.amount : undefined}
              onChange={(event) => setAmount(event.target.value)}
            />
          </Field>
          <Button
            variant="primary"
            disabled={pay.isPending || blocked || !selectedId || !valid}
            onClick={() => void submit()}
          >
            {t("previousDue.paySubmit")}
          </Button>
        </div>
      )}
      {afterProfit !== null ? (
        <p className={`text-sm ${afterProfit.isNegative() ? "text-error" : "text-text-muted"}`}>
          {t("previousDue.profitAfter")}: {formatMoney(afterProfit.toFixed(2))}
        </p>
      ) : null}
    </section>
  );
}

/** D167: every পরিশোধ, newest first; cancel puts the amount back on its due. */
function Payments({ companyId, view }: { companyId: string; view: PreviousDueList }) {
  const cancel = useCancelPreviousDueReduction(companyId);
  const confirm = useConfirm();
  const [error, setError] = useState<string | undefined>();

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-base font-semibold">{t("previousDue.paymentsTitle")}</h2>
      {error ? <StatePanel tone="error" title={error} compact /> : null}
      <TableScroller>
        <table className={tableClass}>
          <thead className={theadClass}>
            <tr>
              <th scope="col" className={thClass}>
                {t("previousDue.paidOn")}
              </th>
              <th scope="col" className={thClass}>
                {t("previousDue.reason")}
              </th>
              <th scope="col" className={thClass}>
                {t("previousDue.payMonth")}
              </th>
              <th scope="col" className={thNum}>
                {t("previousDue.payAmount")}
              </th>
              <th scope="col" className={`${thClass} print:hidden`}>
                {t("previousDue.cancel")}
              </th>
            </tr>
          </thead>
          <tbody>
            {view.payments.length === 0 ? (
              <tr>
                <td className={tdClass} colSpan={5}>
                  {t("previousDue.paymentsEmpty")}
                </td>
              </tr>
            ) : (
              view.payments.map((payment) => (
                <tr key={payment.id} className="border-t border-border">
                  <td className={`${tdClass} whitespace-nowrap`}>
                    {formatDateTime(payment.createdAt)}
                  </td>
                  <td className={tdClass}>{payment.reason}</td>
                  <td className={`${tdClass} whitespace-nowrap`}>{formatMonth(payment.month)}</td>
                  <td className={tdNum}>{formatMoney(payment.amount)}</td>
                  <td className={`${tdClass} print:hidden`}>
                    {payment.locked ? (
                      <span className="text-xs text-text-muted">{t("previousDue.locked")}</span>
                    ) : (
                      <Button
                        type="button"
                        className="px-2.5 py-1 text-xs"
                        disabled={cancel.isPending}
                        onClick={() => {
                          void (async () => {
                            const ok = await confirm({
                              title: t("previousDue.cancelTitle"),
                              message: `${payment.reason} — ${formatMoney(payment.amount)} (${formatMonth(payment.month)})`,
                              detail: t("previousDue.cancelDetail"),
                              confirmLabel: t("previousDue.cancel"),
                            });
                            if (!ok) return;
                            setError(undefined);
                            try {
                              await cancel.mutateAsync(payment.id);
                            } catch (caught) {
                              setError(describeError(caught, []).form);
                            }
                          })();
                        }}
                      >
                        {t("previousDue.cancel")}
                      </Button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </TableScroller>
    </section>
  );
}
