import { Decimal, toDecimal, type DecimalInput } from "../decimal";
import { roundSettlement } from "../money";
import { MONEY_KIND_EFFECTS } from "./money-kinds";
import { companyFunds, type CompanyEntryResult, type CompanyFund, type FundAmounts } from "./types";

const ZERO = new Decimal(0);
/** Stored scale of a fund amount (`stock_entry.fund_*`, `company_fund_shift`). */
const FUND_SCALE = 6;

type Parts = Record<CompanyFund, Decimal>;

/** An order line's bill: paid pieces × carton rate ÷ carton size. */
export function orderLineBill(
  pieces: DecimalInput,
  cartonRate: DecimalInput,
  piecesPerCarton: DecimalInput,
): Decimal {
  return toDecimal(pieces).mul(toDecimal(cartonRate)).div(toDecimal(piecesPerCarton));
}

/**
 * D63: how an order's bill is paid: from the damage part first, then the incentive part (each only
 * when named and up to what it holds), the rest from মোট জমা. D171: with `amounts` the order
 * takes exactly those (never beyond its bill); what the parts hold was checked when posted.
 */
export function fundOrder(
  bill: Decimal,
  fundFrom: readonly CompanyFund[],
  held: Parts,
  amounts?: FundAmounts,
): { fromDamage: Decimal; fromIncentive: Decimal; fromDeposit: Decimal } {
  const take = (fund: CompanyFund, room: Decimal): Decimal => {
    if (amounts) return Decimal.min(room, toDecimal(amounts[fund] ?? "0"));
    return fundFrom.includes(fund) ? Decimal.min(room, Decimal.max(held[fund], ZERO)) : ZERO;
  };
  const fromDamage = take("damage", bill);
  const fromIncentive = take("incentive", bill.sub(fromDamage));
  return { fromDamage, fromIncentive, fromDeposit: bill.sub(fromDamage).sub(fromIncentive) };
}

/** D171: why a wanted funding is refused: more than the bill, or more than a part holds. */
export type FundingIssue = "bill" | CompanyFund;

/**
 * D171: the signed change that takes an order from its `current` amounts to the `wanted` ones
 * (+ = taken from the part, − = given back to it; মোট জমা moves the other way). `available` is
 * what each part can still give. Amounts are compared at 2 decimals, as the user sees them, and
 * the change never takes more than the exact bill or the exact available amount.
 */
export function orderFundShift(input: {
  bill: DecimalInput;
  current: FundAmounts;
  wanted: FundAmounts;
  available: FundAmounts;
}): { ok: true; damage: string; incentive: string } | { ok: false; reason: FundingIssue } {
  const bill = toDecimal(input.bill);
  const amount = (from: FundAmounts, fund: CompanyFund) => toDecimal(from[fund] ?? "0");
  const wantedTotal = companyFunds.reduce((sum, f) => sum.add(amount(input.wanted, f)), ZERO);
  if (wantedTotal.gt(roundSettlement(bill))) return { ok: false, reason: "bill" };
  const change: Parts = { damage: ZERO, incentive: ZERO };
  let room = bill;
  for (const fund of companyFunds) {
    const current = amount(input.current, fund);
    const wanted = amount(input.wanted, fund);
    if (roundSettlement(current) !== roundSettlement(wanted)) {
      const available = Decimal.max(amount(input.available, fund), ZERO);
      const delta = Decimal.min(wanted, room).sub(current);
      if (wanted.sub(current).gt(roundSettlement(available))) return { ok: false, reason: fund };
      change[fund] = Decimal.min(delta, available).toDecimalPlaces(FUND_SCALE, Decimal.ROUND_DOWN);
    }
    room = room.sub(current).sub(change[fund]);
  }
  return { ok: true, damage: change.damage.toString(), incentive: change.incentive.toString() };
}

/** D171: a new order's funding for the order page: its parts, or why it is refused. */
export function orderFundingPreview(
  bill: DecimalInput,
  wanted: FundAmounts,
  held: FundAmounts,
):
  | { ok: true; damage: string; incentive: string; deposit: string }
  | { ok: false; reason: FundingIssue } {
  const result = orderFundShift({ bill, current: {}, wanted, available: held });
  if (!result.ok) return result;
  return {
    ...result,
    deposit: toDecimal(bill).sub(result.damage).sub(result.incentive).toString(),
  };
}

/** D171: an order's fund amounts spread over its lines, first lines first, none beyond its bill. */
export function splitFundsOverLines(
  bills: readonly DecimalInput[],
  amounts: FundAmounts,
): Record<CompanyFund, string>[] {
  const left: Parts = {
    damage: toDecimal(amounts.damage ?? "0"),
    incentive: toDecimal(amounts.incentive ?? "0"),
  };
  return bills.map((bill) => {
    let room = toDecimal(bill).toDecimalPlaces(FUND_SCALE, Decimal.ROUND_DOWN);
    const line = { damage: "0", incentive: "0" };
    for (const fund of companyFunds) {
      const take = Decimal.min(left[fund], room);
      left[fund] = left[fund].sub(take);
      room = room.sub(take);
      line[fund] = take.toString();
    }
    return line;
  });
}

/**
 * D171: how much of each part can still be taken on `from` without any later day ending below
 * zero: the lowest end-of-day balance from `from` on, never below 0. `opening` is the balance
 * before the first entry.
 */
export function fundHeadroom(
  entries: readonly CompanyEntryResult[],
  opening: Readonly<Record<CompanyFund, DecimalInput>>,
  from: string,
): Record<CompanyFund, string> {
  let start: Parts = {
    damage: toDecimal(opening.damage),
    incentive: toDecimal(opening.incentive),
  };
  const dayEnds = new Map<string, Parts>();
  for (const entry of entries) {
    const end = {
      damage: toDecimal(entry.damageBalance),
      incentive: toDecimal(entry.incentiveBalance),
    };
    if (entry.date <= from) start = end;
    else dayEnds.set(entry.date, end);
  }
  const lowest = (fund: CompanyFund) =>
    Decimal.max(ZERO, Decimal.min(start[fund], ...[...dayEnds.values()].map((d) => d[fund])));
  return { damage: lowest("damage").toString(), incentive: lowest("incentive").toString() };
}

/** D171: the balance part a money entry of this kind raises; null when it raises none. */
export function moneyKindFund(kind: keyof typeof MONEY_KIND_EFFECTS): CompanyFund | null {
  const company = MONEY_KIND_EFFECTS[kind].company;
  if (company === "damage") return "damage";
  return company === "incentive" || company === "rebate" ? "incentive" : null;
}

/**
 * D171: whether orders already used the money posted row `ref` brought into a balance part, so
 * that taking it away (or lowering it to `keeps`) would leave a day short from its date on.
 */
export function fundMoneyUsed(
  entries: readonly CompanyEntryResult[],
  ref: string,
  headroom: Readonly<Record<CompanyFund, DecimalInput>>,
  keeps: FundAmounts = {},
): boolean {
  const raised: Parts = { damage: ZERO, incentive: ZERO };
  for (const entry of entries) {
    if (entry.ref !== ref || entry.pending) continue;
    if (entry.kind === "damageReceived" || entry.kind === "damageRefund") {
      raised.damage = raised.damage.add(entry.amount);
    } else if (entry.kind === "incentiveReceived" || entry.kind === "rebate") {
      raised.incentive = raised.incentive.add(entry.amount);
    }
  }
  return companyFunds.some((fund) => {
    const loss = raised[fund].sub(toDecimal(keeps[fund] ?? "0"));
    return loss.gt(0) && loss.gt(toDecimal(headroom[fund]));
  });
}

/**
 * D171: an order's bill and what each part pays of it now: its order lines plus every later
 * fund change of the order. `key` is its order group, or its line's id when it has none.
 */
export function orderFundingOf(
  entries: readonly CompanyEntryResult[],
  key: string,
): { bill: string; damage: string; incentive: string; deposit: string } {
  let bill = ZERO;
  let damage = ZERO;
  let incentive = ZERO;
  let deposit = ZERO;
  for (const entry of entries) {
    if (entry.kind !== "order" && entry.kind !== "fundShift") continue;
    if ((entry.group ?? entry.ref) !== key) continue;
    if (entry.kind === "order") bill = bill.add(entry.amount);
    damage = damage.add(entry.fromDamage ?? "0");
    incentive = incentive.add(entry.fromIncentive ?? "0");
    deposit = deposit.add(entry.fromDeposit ?? "0");
  }
  return {
    bill: bill.toString(),
    damage: damage.toString(),
    incentive: incentive.toString(),
    deposit: deposit.toString(),
  };
}

/**
 * D63: the part of a deposit beyond the total cash and bank balance (never below zero) is money
 * put in first, so a deposit never takes the total below zero; 0 when the cash covers it.
 */
export function depositInvestment(amount: Decimal, totalCash: Decimal): Decimal {
  return Decimal.max(amount.sub(Decimal.max(totalCash, ZERO)), ZERO);
}

/** The deposit form's preview of `depositInvestment`. */
export function depositInvestmentPreview(amount: DecimalInput, totalCash: DecimalInput): string {
  return depositInvestment(toDecimal(amount), toDecimal(totalCash)).toString();
}
