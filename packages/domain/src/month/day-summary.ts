import { Decimal, toDecimal } from "../decimal";
import { roundSettlement } from "../money";
import { staffCost } from "./money-kinds";
import { profitLinesOf, salesProfit, type ProfitLine } from "./sales-profit";
import type { DayInput, DayResult, MoneyKind, PersonDayResult, ProductId, StaffId } from "./types";

export type DsrDaySummary = {
  staffId: StaffId;
  netSales: string;
  /** Sales money handed in: net sales − new market due. */
  salesCash: string;
  marketDueCreated: string;
  oldDuesCollected: string;
  /** D69's sales chain (`salesProfit`), for this one DSR; sums the same way across a range. */
  issuedValue: string;
  returnValue: string;
  damageSaleValue: string;
  commission: string;
  /** D107 মোট বিক্রি for this DSR: issued × sale − returned × sale. */
  totalSales: string;
  salesProfit: string;
};

export type DaySummary = {
  netSales: string;
  salesCash: string;
  oldDuesCollected: string;
  /** salesCash + old dues collected. */
  cashCollected: string;
  marketDueCreated: string;
  grossProfit: string;
  /** Billed value of stock received that day (Excel H); an excess is billed now, ordered goods were billed at the order (D48). */
  receivedValue: string;
  /** Cost value of stock at the end of the day. */
  stockValue: string;
  /** D60: samari value (issued × the day's sale price), returns, damage, shop commission. */
  issuedValue: string;
  returnValue: string;
  damageValue: string;
  /** D67: DSR-damaged pieces at the day's sale price (the dashboard chain's damage). */
  damageSaleValue: string;
  /** D67: purchase cost of the goods sold (delivered) that day. */
  costOfSold: string;
  commission: string;
  /** Category expenses (operating cost), the monthly ones (D155) included. */
  expenses: string;
  /**
   * D155: the part of `expenses` entered as মাসিক খরচ — and D162 অডিট — not paid from the day's
   * cash.
   */
  monthlyExpenses: string;
  /** Σ staff shortage entries. */
  staffShortage: string;
  /** D67: money paid out for distributor staff that day, net of returns (`staffCost`). */
  staffCost: string;
  /** D69: the day's DSR-line profit (`salesProfit`). */
  salesProfit: string;
  /** D153: ড্যামেজ × (বিক্রয় − ক্রয় মূল্য) of the day's DSR lines (`salesProfit` parts). */
  damageMargin: string;
  byDsr: DsrDaySummary[];
  /** D154: the day's DSR lines by the SR who owns each sheet (D122); sums to the byDsr chain. */
  bySr: SrDaySummary[];
};

/** D154: D69's sales chain for the lines on one SR's sheets (whichever DSR sold them). */
export type SrDaySummary = {
  staffId: StaffId;
  issuedValue: string;
  returnValue: string;
  damageSaleValue: string;
  commission: string;
  totalSales: string;
  salesProfit: string;
};

const sum = (values: readonly string[]) =>
  values.reduce((total, v) => total.add(toDecimal(v)), new Decimal(0));

/**
 * D67 (amended 2026-10-22): এসআর খরচ. For a single day it is that day's change in what the SRs owe
 * (loans − repayments − offsets, negative on a repayment day); for a longer range it is what the
 * SRs owe at the end of the range.
 */
export function srCost(
  staff: readonly { opening: { srLoan: string }; closing: { srLoan: string } }[],
  singleDay: boolean,
): string {
  return roundSettlement(
    staff.reduce(
      (total, s) =>
        total
          .add(toDecimal(s.closing.srLoan))
          .sub(singleDay ? toDecimal(s.opening.srLoan) : new Decimal(0)),
      new Decimal(0),
    ),
  );
}

/**
 * `profitLinesOf`, grouped by the DSR who sold each line (same prices, same source data), or with
 * `keyOf` by another person such as the sheet-owner SR (D154).
 */
function profitLinesByPerson(
  day: DayResult,
  keyOf: (p: PersonDayResult) => StaffId = (p) => p.staffId,
): Map<StaffId, ProfitLine[]> {
  const byStaff = new Map<StaffId, ProfitLine[]>();
  for (const p of day.persons) {
    const key = keyOf(p);
    const lines = byStaff.get(key) ?? [];
    lines.push(personProfitLine(day, p));
    byStaff.set(key, lines);
  }
  return byStaff;
}

/** One engine person row as a profit line, at the prices of the batch it took from. */
function personProfitLine(day: DayResult, p: PersonDayResult): ProfitLine {
  const product = day.products.find((x) => x.productId === p.productId);
  const batch = p.allocations[0];
  return {
    issued: p.issued,
    returned: p.returned,
    damaged: p.damaged,
    commission: p.commission,
    salePrice: batch?.salePrice ?? product?.salePrice ?? "0",
    costPrice: batch?.costPrice ?? product?.costPrice ?? "0",
    ...(p.damageRate === null || p.damageRate === undefined ? {} : { damageRate: p.damageRate }),
  };
}

/**
 * D157 History → ডিএসআর শিট: one SR's sales of one product over a range. Pieces (সামারি, ফেরত,
 * বিক্রি = সামারি − ফেরত, ড্যামেজ) and D154's sales chain in taka.
 */
export type SrProductSales = {
  srId: StaffId;
  productId: ProductId;
  issued: string;
  returned: string;
  delivered: string;
  damaged: string;
  issuedValue: string;
  returnValue: string;
  /** মোট বিক্রি = সামারি − ফেরত (taka), as on the dashboard SR table. */
  totalSales: string;
  damageSaleValue: string;
  commission: string;
  salesProfit: string;
};

type SrProductSums = {
  srId: StaffId;
  productId: ProductId;
  issued: Decimal;
  returned: Decimal;
  damaged: Decimal;
  issuedValue: Decimal;
  returnValue: Decimal;
  damageSaleValue: Decimal;
  commission: Decimal;
  salesProfit: Decimal;
};

/**
 * D157: the days' DSR lines grouped by sheet-owner SR (D154: else the line's DSR) and product.
 * Each day's group goes through `salesProfit` (D69/D74/D119) and is rounded like the dashboard's
 * daily rows, then the days are added. Rows keep first-appearance order.
 */
export function srProductSales(days: readonly DayResult[]): SrProductSales[] {
  const zero = new Decimal(0);
  const totals = new Map<string, SrProductSums>();
  for (const day of days) {
    const groups = new Map<string, { srId: StaffId; productId: ProductId; lines: ProfitLine[] }>();
    for (const p of day.persons) {
      const srId = p.srId ?? p.staffId;
      const key = JSON.stringify([srId, p.productId]);
      const group = groups.get(key) ?? { srId, productId: p.productId, lines: [] };
      group.lines.push(personProfitLine(day, p));
      groups.set(key, group);
    }
    for (const [key, group] of groups) {
      const parts = salesProfit(group.lines);
      const t = totals.get(key) ?? {
        srId: group.srId,
        productId: group.productId,
        issued: zero,
        returned: zero,
        damaged: zero,
        issuedValue: zero,
        returnValue: zero,
        damageSaleValue: zero,
        commission: zero,
        salesProfit: zero,
      };
      totals.set(key, {
        ...t,
        issued: t.issued.add(toDecimal(parts.issued)),
        returned: t.returned.add(toDecimal(parts.returned)),
        damaged: t.damaged.add(toDecimal(parts.damaged)),
        issuedValue: t.issuedValue.add(toDecimal(parts.issuedValue)),
        returnValue: t.returnValue.add(toDecimal(parts.returnValue)),
        damageSaleValue: t.damageSaleValue.add(toDecimal(parts.damageValue)),
        commission: t.commission.add(toDecimal(parts.commission)),
        salesProfit: t.salesProfit.add(toDecimal(parts.profit)),
      });
    }
  }
  return [...totals.values()].map((t) => ({
    srId: t.srId,
    productId: t.productId,
    issued: t.issued.toString(),
    returned: t.returned.toString(),
    delivered: t.issued.sub(t.returned).toString(),
    damaged: t.damaged.toString(),
    issuedValue: roundSettlement(t.issuedValue),
    returnValue: roundSettlement(t.returnValue),
    totalSales: roundSettlement(t.issuedValue.sub(t.returnValue)),
    damageSaleValue: roundSettlement(t.damageSaleValue),
    commission: roundSettlement(t.commission),
    salesProfit: roundSettlement(t.salesProfit),
  }));
}

/** D69's sales-chain columns for one person's lines (dashboard per-DSR and per-SR tables). */
function chainOf(lines: readonly ProfitLine[]) {
  const parts = salesProfit(lines);
  return {
    issuedValue: parts.issuedValue,
    returnValue: parts.returnValue,
    damageSaleValue: parts.damageValue,
    commission: parts.commission,
    totalSales: roundSettlement(toDecimal(parts.issuedValue).sub(toDecimal(parts.returnValue))),
    salesProfit: parts.profit,
  };
}

/**
 * The dashboard's per-day figures, from one engine day and that day's input (PLAN §6). Market due
 * not attributed to a DSR counts in the totals only.
 */
export function summarizeDay(day: DayResult, input: DayInput): DaySummary {
  const dsr = new Map<StaffId, { sales: Decimal; dueNew: Decimal; collected: Decimal }>();
  const row = (staffId: StaffId) => {
    let entry = dsr.get(staffId);
    if (!entry) {
      entry = { sales: new Decimal(0), dueNew: new Decimal(0), collected: new Decimal(0) };
      dsr.set(staffId, entry);
    }
    return entry;
  };
  for (const person of day.persons)
    row(person.staffId).sales = row(person.staffId).sales.add(person.amount);
  for (const entry of input.money ?? []) {
    if (!entry.staffId) continue;
    if (entry.kind === "marketDueNew")
      row(entry.staffId).dueNew = row(entry.staffId).dueNew.add(toDecimal(entry.amount));
    if (entry.kind === "marketDueCollected") {
      row(entry.staffId).collected = row(entry.staffId).collected.add(toDecimal(entry.amount));
    }
  }

  const sales = toDecimal(day.money.sales);
  const dueNew = toDecimal(day.money.marketDueNew);
  const collected = toDecimal(day.money.marketDueCollected);
  const salesCash = sales.sub(dueNew);
  const ofKind = (kind: MoneyKind) =>
    sum((input.money ?? []).filter((e) => e.kind === kind).map((e) => String(e.amount)));
  return {
    netSales: roundSettlement(sales),
    salesCash: roundSettlement(salesCash),
    oldDuesCollected: roundSettlement(collected),
    cashCollected: roundSettlement(salesCash.add(collected)),
    marketDueCreated: roundSettlement(dueNew),
    grossProfit: roundSettlement(sum(day.products.map((p) => p.grossProfit))),
    receivedValue: roundSettlement(sum(day.products.map((p) => p.receiptValue))),
    stockValue: roundSettlement(sum(day.products.map((p) => p.stockValue))),
    issuedValue: roundSettlement(sum(day.products.map((p) => p.issuedValue))),
    returnValue: roundSettlement(sum(day.products.map((p) => p.returnValue))),
    damageValue: roundSettlement(sum(day.products.map((p) => p.damageValue))),
    // D119: damage money at ড্যামেজ দর (else sale), same as the sheet cards.
    ...(() => {
      const parts = salesProfit(profitLinesOf(day));
      return {
        damageSaleValue: parts.damageValue,
        salesProfit: parts.profit,
        damageMargin: parts.damageMargin,
      };
    })(),
    costOfSold: roundSettlement(sum(day.products.map((p) => p.cost))),
    commission: roundSettlement(toDecimal(day.money.commission)),
    expenses: roundSettlement(toDecimal(day.money.expenses)),
    // D162: অডিট is profit-only like মাসিক খরচ, so it is left out of হাতে জমা the same way.
    monthlyExpenses: roundSettlement(ofKind("monthlyExpense").add(ofKind("auditExpense"))),
    staffShortage: roundSettlement(ofKind("staffShortage")),
    staffCost: roundSettlement(toDecimal(staffCost(input.money ?? []))),
    byDsr: (() => {
      const dsrLines = profitLinesByPerson(day);
      return [...dsr].map(([staffId, v]) => ({
        staffId,
        netSales: roundSettlement(v.sales),
        salesCash: roundSettlement(v.sales.sub(v.dueNew)),
        marketDueCreated: roundSettlement(v.dueNew),
        oldDuesCollected: roundSettlement(v.collected),
        ...chainOf(dsrLines.get(staffId) ?? []),
      }));
    })(),
    // D154: the same lines by sheet-owner SR (legacy lines without one fall to their own DSR).
    bySr: [...profitLinesByPerson(day, (p) => p.srId ?? p.staffId)].map(([staffId, lines]) => ({
      staffId,
      ...chainOf(lines),
    })),
  };
}
