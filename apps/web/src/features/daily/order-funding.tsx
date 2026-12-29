"use client";

import { orderFunds, type OrderFund, type OrderFundAmounts } from "@bsd/contracts";
import type { FundingIssue } from "@bsd/domain";
import { t, type TranslationKey } from "@bsd/i18n";
import { Popover } from "@/components/date-picker";
import { money } from "@/components/data-table";
import { inputClass } from "@/components/field";
import { Icon } from "@/components/icons";
import { clean } from "./daily-kit";

export const FUND_LABEL: Record<OrderFund, TranslationKey> = {
  damage: "order.fund.damage",
  incentive: "order.fund.incentive",
};

export const FUND_ISSUE: Record<FundingIssue, TranslationKey> = {
  bill: "validation.orderFund.overBill",
  damage: "validation.orderFund.damageShort",
  incentive: "validation.orderFund.incentiveShort",
};

/** The chosen balance parts and the amount typed for each (a missing key = not chosen). */
export type FundDraft = Partial<Record<OrderFund, string>>;

const AMOUNT = /^\d+(\.\d{1,2})?$/;

/** The typed amounts, or null when a chosen part has no valid amount above zero. */
export function parseFunds(draft: FundDraft): OrderFundAmounts | null {
  const amounts: OrderFundAmounts = {};
  for (const fund of orderFunds) {
    const text = draft[fund];
    if (text === undefined) continue;
    const value = clean(text);
    if (!AMOUNT.test(value) || !/[1-9]/.test(value)) return null;
    amounts[fund] = value;
  }
  return amounts;
}

/**
 * D171: which balance parts pay the order and how much each pays; the rest is from মোট জমা. Several
 * parts may be chosen; each shows what it holds and gets its own amount field.
 */
export function OrderFunding({
  value,
  balances,
  onChange,
}: {
  value: FundDraft;
  balances: Record<OrderFund, string>;
  onChange: (value: FundDraft) => void;
}) {
  const chosen = orderFunds.filter((fund) => value[fund] !== undefined);
  const label = chosen.length
    ? chosen.map((fund) => t(FUND_LABEL[fund])).join(" + ")
    : t("order.fund.none");

  function toggle(fund: OrderFund) {
    const next: FundDraft = {};
    for (const each of orderFunds) {
      const text = each === fund ? (value[fund] === undefined ? "" : undefined) : value[each];
      if (text !== undefined) next[each] = text;
    }
    onChange(next);
  }

  return (
    <div className="flex flex-wrap items-end gap-3" title={t("order.fund.hint")}>
      <div className="flex flex-col gap-1">
        {/* Same label-line height as পেমেন্ট so the two header controls share one baseline. */}
        <span className="text-xs font-medium text-text-muted">{t("order.fund.shortLabel")}</span>
        <Popover
          label={t("order.fund.label")}
          triggerClassName="inline-flex min-h-(--touch-target) w-72 items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 text-left text-sm shadow-card transition-colors hover:border-border-strong aria-expanded:border-brand"
          trigger={
            <>
              <span className={chosen.length ? "font-medium" : "text-text-muted"}>{label}</span>
              <Icon name="chevronDown" className="size-4 text-text-muted" />
            </>
          }
        >
          {() => (
            <ul role="listbox" aria-multiselectable="true" className="flex w-80 flex-col p-1">
              {orderFunds.map((fund) => {
                const checked = value[fund] !== undefined;
                return (
                  <li key={fund} role="option" aria-selected={checked}>
                    <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm hover:bg-surface-hover">
                      <input type="checkbox" checked={checked} onChange={() => toggle(fund)} />
                      <span className="flex-1">{t(FUND_LABEL[fund])}</span>
                      <span className="text-text-muted tabular-nums">{money(balances[fund])}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </Popover>
      </div>
      {chosen.map((fund) => (
        <label key={fund} className="flex w-56 flex-col gap-1">
          <span className="text-xs font-medium text-text-muted">
            {t(FUND_LABEL[fund])} ({t("order.fund.held")} {money(balances[fund])})
          </span>
          <input
            className={`${inputClass} text-right`}
            inputMode="decimal"
            placeholder={t("order.fund.amount")}
            value={value[fund] ?? ""}
            onChange={(event) => onChange({ ...value, [fund]: event.target.value })}
          />
        </label>
      ))}
    </div>
  );
}
