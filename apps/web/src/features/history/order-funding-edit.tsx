"use client";

import { orderFunds, type OrderFunding as OrderFundingState } from "@bsd/contracts";
import { orderFundShift, toDecimal } from "@bsd/domain";
import { t, toBengaliDigits } from "@bsd/i18n";
import { useState, type MouseEvent } from "react";
import { Button } from "@/components/button";
import {
  money,
  tableClass,
  tdClass,
  tdNum,
  thClass,
  thNum,
  theadClass,
} from "@/components/data-table";
import { DatePicker } from "@/components/date-picker";
import { Field, inputClass } from "@/components/field";
import { FormDialog } from "@/components/form-dialog";
import { QueryError } from "@/components/query-error";
import { TableSkeleton } from "@/components/skeleton";
import { describeError } from "@/data/ports/service-error";
import { useOrderFunding, useSetOrderFunding } from "@/data/queries";
import {
  FUND_ISSUE,
  FUND_LABEL,
  OrderFunding,
  parseFunds,
  type FundDraft,
} from "@/features/daily/order-funding";
import { useToday } from "@/lib/today";

type Props = {
  companyId: string;
  dateLabel: string;
  /** One seed line per নগদ order group of the date. */
  entryIds: readonly string[];
  onSaved: () => void;
};

/**
 * D171: খাত ভাগ করুন on a History → অর্ডার date card (Super Admin): how much of a posted নগদ order
 * the damage and incentive balances pay. What they pay goes back to মোট জমা.
 */
export function OrderFundingAction(props: Props) {
  const [open, setOpen] = useState(false);

  function openDialog(event: MouseEvent) {
    event.stopPropagation();
    event.preventDefault();
    setOpen(true);
  }

  return (
    <>
      <Button className="px-2.5 py-1 text-xs" onClick={openDialog}>
        {t("order.fund.edit")}
      </Button>
      {open ? (
        <FundingDialog
          {...props}
          onClose={() => setOpen(false)}
          onSaved={() => {
            setOpen(false);
            props.onSaved();
          }}
        />
      ) : null}
    </>
  );
}

function FundingDialog({
  companyId,
  dateLabel,
  entryIds,
  onClose,
  onSaved,
}: Props & { onClose: () => void }) {
  const today = useToday();
  const [entryId, setEntryId] = useState(entryIds[0] ?? "");
  const query = useOrderFunding(companyId, entryId);
  const save = useSetOrderFunding(companyId);
  const [seeded, setSeeded] = useState<OrderFundingState | null>(null);
  const [draft, setDraft] = useState<FundDraft>({});
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | undefined>();

  // Start from the order's current funding whenever it (re)loads.
  if (query.data && query.data !== seeded) {
    const next: FundDraft = {};
    for (const fund of orderFunds) {
      if (/[1-9]/.test(query.data[fund])) next[fund] = query.data[fund];
    }
    setSeeded(query.data);
    setDraft(next);
    setError(undefined);
  }

  const state = query.data;
  const parsed = parseFunds(draft);
  const wanted = { damage: parsed?.damage ?? "0", incentive: parsed?.incentive ?? "0" };
  const shift =
    state && parsed
      ? orderFundShift({ bill: state.bill, current: state, wanted, available: state.available })
      : null;
  const changed = shift?.ok === true && orderFunds.some((fund) => !toDecimal(shift[fund]).isZero());
  const problem = !parsed
    ? t("validation.orderFund.amount")
    : shift && !shift.ok
      ? t(FUND_ISSUE[shift.reason])
      : undefined;

  async function submit() {
    if (!state || !changed) return;
    setError(undefined);
    try {
      await save.mutateAsync({ entryId: state.entryId, body: { date, ...wanted } });
      onSaved();
    } catch (caught) {
      setError(describeError(caught, []).form);
    }
  }

  return (
    <FormDialog
      open
      wide
      title={`${t("order.fund.edit")}: ${dateLabel}`}
      error={error}
      pending={save.isPending}
      submitLabel={t("common.save")}
      submitDisabled={!changed}
      onSubmit={() => void submit()}
      onClose={() => {
        if (!save.isPending) onClose();
      }}
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-text-muted">{t("order.fund.editHint")}</p>
        {entryIds.length > 1 ? (
          <Field id="order-funding-order" label={t("companyCheck.shares.order")}>
            <select
              id="order-funding-order"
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
          <TableSkeleton rows={3} columns={3} />
        ) : query.isError ? (
          <QueryError error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <>
            <p className="text-sm">
              {t("companyCheck.shares.bill")}:{" "}
              <span className="font-semibold tabular-nums">{money(query.data.bill)}</span>
            </p>
            <div className="flex flex-wrap items-end gap-3">
              <OrderFunding
                value={draft}
                // What this order may take in all: what it takes now plus what is still there.
                balances={{
                  damage: toDecimal(query.data.available.damage).add(query.data.damage).toFixed(2),
                  incentive: toDecimal(query.data.available.incentive)
                    .add(query.data.incentive)
                    .toFixed(2),
                }}
                onChange={setDraft}
              />
              <DatePicker
                id="order-funding-date"
                label={t("order.fund.date")}
                value={date}
                min={query.data.minDate}
                max={today}
                onChange={setDate}
              />
            </div>
            <table className={tableClass}>
              <thead className={theadClass}>
                <tr>
                  <th scope="col" className={thClass}>
                    {t("order.fund.shortLabel")}
                  </th>
                  <th scope="col" className={thNum}>
                    {t("order.fund.now")}
                  </th>
                  <th scope="col" className={thNum}>
                    {t("order.fund.after")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {orderFunds.map((fund) => (
                  <tr key={fund} className="border-t border-border">
                    <td className={tdClass}>{t(FUND_LABEL[fund])}</td>
                    <td className={tdNum}>{money(query.data[fund])}</td>
                    <td className={tdNum}>{problem ? "—" : money(wanted[fund])}</td>
                  </tr>
                ))}
                <tr className="border-t border-border font-semibold">
                  <td className={tdClass}>{t("order.fund.deposit")}</td>
                  <td className={tdNum}>{money(query.data.deposit)}</td>
                  <td className={tdNum}>
                    {problem
                      ? "—"
                      : money(
                          toDecimal(query.data.bill)
                            .sub(wanted.damage)
                            .sub(wanted.incentive)
                            .toFixed(2),
                        )}
                  </td>
                </tr>
              </tbody>
            </table>
            {problem ? <p className="text-sm text-error">{problem}</p> : null}
          </>
        )}
      </div>
    </FormDialog>
  );
}
