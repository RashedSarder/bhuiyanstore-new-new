"use client";

import type { OrderCheckShares } from "@bsd/contracts";
import { toDecimal } from "@bsd/domain";
import { formatMoney, normalizeDigits, t, toBengaliDigits } from "@bsd/i18n";
import { useState, type MouseEvent } from "react";
import { Button } from "@/components/button";
import { tableClass, tdClass, tdNum, thClass, thNum, theadClass } from "@/components/data-table";
import { DatePicker } from "@/components/date-picker";
import { Field, inputClass } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { QueryError } from "@/components/query-error";
import { TableSkeleton } from "@/components/skeleton";
import { describeError } from "@/data/ports/service-error";
import { useCompanyCheckPicker, useOrderCheckShares, useSetOrderCheckShares } from "@/data/queries";
import { useToday } from "@/lib/today";

const AMOUNT = /^\d+(\.\d{1,2})?$/;

/** A typed amount as a plain decimal string, or null when it is not a valid amount. */
function amountOf(text: string): string | null {
  const value = normalizeDigits(text.trim());
  return AMOUNT.test(value) ? value : null;
}

/**
 * D165: চেক যোগ করুন on a History → অর্ডার date card (Super Admin). Adds another cheque to a
 * cheque-paid order: the new cheque's amount is taken from the last cheque's share by default,
 * and every share stays editable; the shares must add up to the order bill.
 */
export function OrderCheckSharesAction({
  companyId,
  dateLabel,
  entryIds,
  onSaved,
}: {
  companyId: string;
  dateLabel: string;
  /** One seed line per cheque-paid order group of the date. */
  entryIds: readonly string[];
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);

  function openDialog(event: MouseEvent) {
    event.stopPropagation();
    event.preventDefault();
    setOpen(true);
  }

  return (
    <>
      <Button className="px-2.5 py-1 text-xs" onClick={openDialog}>
        {t("companyCheck.shares.add")}
      </Button>
      {open ? (
        <SharesDialog
          companyId={companyId}
          dateLabel={dateLabel}
          entryIds={entryIds}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            onSaved();
          }}
        />
      ) : null}
    </>
  );
}

function SharesDialog({
  companyId,
  dateLabel,
  entryIds,
  onClose,
  onSaved,
}: {
  companyId: string;
  dateLabel: string;
  entryIds: readonly string[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const today = useToday();
  const [entryId, setEntryId] = useState(entryIds[0] ?? "");
  const query = useOrderCheckShares(companyId, entryId);
  const picker = useCompanyCheckPicker(companyId);
  const save = useSetOrderCheckShares(companyId);
  const [seeded, setSeeded] = useState<OrderCheckShares | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [newCheckId, setNewCheckId] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | undefined>();

  // Start from the order's current shares whenever they (re)load.
  if (query.data && query.data !== seeded) {
    setSeeded(query.data);
    setAmounts(Object.fromEntries(query.data.shares.map((s) => [s.companyCheckId, s.amount])));
    setNewCheckId("");
    setNewAmount("");
    setError(undefined);
  }

  const shares = seeded?.shares ?? [];
  const taken = new Set(shares.map((s) => s.companyCheckId));
  const options = (picker.data?.items ?? []).filter((item) => !taken.has(item.id));

  /** The new cheque's amount comes off the last cheque's share (its saved share, not edits). */
  function changeNewAmount(text: string) {
    setNewAmount(text);
    const last = shares.at(-1);
    const value = amountOf(text);
    if (!last) return;
    const base = toDecimal(last.amount);
    const rest = value === null ? base : base.sub(toDecimal(value));
    if (rest.gte(0)) setAmounts((now) => ({ ...now, [last.companyCheckId]: rest.toFixed(2) }));
  }

  const parsed = shares.map((s) => amountOf(amounts[s.companyCheckId] ?? ""));
  const parsedNew = newCheckId ? amountOf(newAmount) : "0";
  const valid = parsed.every((v) => v !== null) && parsedNew !== null;
  const sum = valid
    ? [...parsed, parsedNew].reduce((total, v) => total.add(toDecimal(v ?? "0")), toDecimal("0"))
    : null;
  const matches = seeded !== null && sum !== null && sum.eq(toDecimal(seeded.total));

  async function submit() {
    if (!seeded) return;
    if (!valid) {
      setError(t("validation.companyCheck.shareAmount"));
      return;
    }
    if (!matches) {
      setError(t("validation.companyCheck.shareTotal"));
      return;
    }
    setError(undefined);
    try {
      await save.mutateAsync({
        entryId: seeded.entryId,
        body: {
          date,
          shares: [
            ...shares.map((s, index) => ({
              companyCheckId: s.companyCheckId,
              amount: parsed[index] ?? "0",
            })),
            ...(newCheckId ? [{ companyCheckId: newCheckId, amount: parsedNew ?? "0" }] : []),
          ],
        },
      });
      onSaved();
    } catch (caught) {
      setError(describeError(caught, []).form);
    }
  }

  return (
    <FormDialog
      open
      wide
      title={`${t("companyCheck.shares.title")}: ${dateLabel}`}
      error={error}
      pending={save.isPending}
      submitLabel={t("common.save")}
      submitDisabled={!seeded || !matches}
      onSubmit={() => void submit()}
      onClose={() => {
        if (!save.isPending) onClose();
      }}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text-muted">{t("companyCheck.shares.hint")}</p>
        {entryIds.length > 1 ? (
          <Field id="order-check-shares-order" label={t("companyCheck.shares.order")}>
            <select
              id="order-check-shares-order"
              className={inputClass}
              value={entryId}
              onChange={(event) => setEntryId(event.target.value)}
            >
              {entryIds.map((id, index) => (
                <option key={id} value={id}>
                  {t("companyCheck.shares.orderN").replace(
                    "{n}",
                    toBengaliDigits(String(index + 1)),
                  )}
                </option>
              ))}
            </select>
          </Field>
        ) : null}

        {query.isPending ? (
          <TableSkeleton rows={2} columns={3} />
        ) : query.isError ? (
          <QueryError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <>
            <p className="text-sm">
              {t("companyCheck.shares.bill")}:{" "}
              <span className="font-semibold tabular-nums">{formatMoney(query.data.total)}</span>
            </p>
            <table className={tableClass}>
              <thead className={theadClass}>
                <tr>
                  <th scope="col" className={thClass}>
                    {t("companyCheck.shares.current")}
                  </th>
                  <th scope="col" className={thNum}>
                    {t("companyCheck.due")}
                  </th>
                  <th scope="col" className={thNum}>
                    {t("companyCheck.shares.share")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {shares.map((share) => (
                  <tr key={share.companyCheckId} className="border-t border-border">
                    <td className={tdClass}>{share.label}</td>
                    <td className={tdNum}>{formatMoney(share.due)}</td>
                    <td className={tdNum}>
                      <input
                        aria-label={`${share.label} ${t("companyCheck.shares.share")}`}
                        className={`${inputClass} w-36 text-right`}
                        inputMode="decimal"
                        value={amounts[share.companyCheckId] ?? ""}
                        onChange={(event) =>
                          setAmounts((now) => ({
                            ...now,
                            [share.companyCheckId]: event.target.value,
                          }))
                        }
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="flex flex-wrap items-end gap-3">
              <Field
                id="order-check-shares-new"
                label={t("companyCheck.shares.newCheck")}
                className="min-w-64 flex-1"
              >
                <select
                  id="order-check-shares-new"
                  className={inputClass}
                  value={newCheckId}
                  disabled={picker.isPending}
                  onChange={(event) => {
                    setNewCheckId(event.target.value);
                    // No new cheque: its amount goes back onto the last cheque.
                    if (!event.target.value) changeNewAmount("");
                  }}
                >
                  <option value="">{t("companyCheck.picker")}</option>
                  {options.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                      {/[1-9]/.test(item.due)
                        ? ` · ${t("companyCheck.due")} ${formatMoney(item.due)}`
                        : ""}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                id="order-check-shares-amount"
                label={t("companyCheck.shares.newAmount")}
                className="w-40"
              >
                <input
                  id="order-check-shares-amount"
                  className={`${inputClass} text-right`}
                  inputMode="decimal"
                  disabled={!newCheckId}
                  value={newAmount}
                  onChange={(event) => changeNewAmount(event.target.value)}
                />
              </Field>
              <DatePicker
                id="order-check-shares-date"
                label={t("companyCheck.shares.date")}
                value={date}
                min={query.data.orderDate}
                max={today}
                onChange={setDate}
              />
            </div>
            {!picker.isPending && options.length === 0 ? (
              <p className="text-xs text-text-muted">{t("companyCheck.pickerEmpty")}</p>
            ) : null}

            <p className={`text-sm ${matches ? "text-text-muted" : "text-error"}`}>
              {t("companyCheck.shares.sum")}: {sum === null ? "—" : formatMoney(sum.toFixed(2))}
              {matches ? "" : ` · ${t("companyCheck.shares.mismatch")}`}
            </p>
          </>
        )}
      </div>
    </FormDialog>
  );
}
