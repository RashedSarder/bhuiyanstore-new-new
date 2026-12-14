import { Decimal, toDecimal, type DecimalInput } from "./decimal";
import { roundSettlement } from "./money";

/**
 * D129: remaining due on a company cheque = posted charges − posted payments (never below zero
 * for display; callers must refuse payments that would go negative).
 */
export function checkDueRemaining(
  charges: readonly DecimalInput[],
  payments: readonly DecimalInput[],
): string {
  let total = new Decimal(0);
  for (const amount of charges) total = total.add(toDecimal(amount));
  for (const amount of payments) total = total.sub(toDecimal(amount));
  return roundSettlement(Decimal.max(total, new Decimal(0)));
}

/** True when the cheque has been charged and fully repaid (hide from active due list). */
export function checkIsCompleted(
  charges: readonly DecimalInput[],
  payments: readonly DecimalInput[],
): boolean {
  if (charges.length === 0) return false;
  let charged = new Decimal(0);
  for (const amount of charges) charged = charged.add(toDecimal(amount));
  if (charged.lte(0)) return false;
  return toDecimal(checkDueRemaining(charges, payments)).isZero();
}

/**
 * One dated cheque record (D145): an order bill charged to it, a cash repayment, or (D165) part of
 * an order's bill moved onto it from another cheque (`shiftIn`) or off it to another (`shiftOut`).
 * Amounts are positive; the kind gives the direction.
 */
export type CheckLedgerEntry = {
  kind: "charge" | "payment" | "shiftIn" | "shiftOut";
  date: string;
  /** Tie-break within a date (creation order). */
  order: number;
  amount: DecimalInput;
};

/**
 * D145: a cheque's records oldest first (date, then creation order; a charge before a payment on
 * the same instant) with the running due after each one, floored at zero like
 * {@link checkDueRemaining}.
 */
export function checkLedger<T extends CheckLedgerEntry>(
  entries: readonly T[],
): (T & { balance: string })[] {
  const sorted = [...entries].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.order - b.order ||
      raisesFirst(a.kind) - raisesFirst(b.kind),
  );
  let running = new Decimal(0);
  return sorted.map((entry) => {
    running =
      entry.kind === "charge" || entry.kind === "shiftIn"
        ? running.add(toDecimal(entry.amount))
        : running.sub(toDecimal(entry.amount));
    return { ...entry, balance: roundSettlement(Decimal.max(running, new Decimal(0))) };
  });
}

/** Same-instant order: what raises the due (a charge, a share moved in) before what lowers it. */
function raisesFirst(kind: CheckLedgerEntry["kind"]): number {
  return kind === "charge" || kind === "shiftIn" ? 0 : 1;
}

/** One cheque's share of a cheque-paid order's bill (D165). */
export type CheckShare = { companyCheckId: string; amount: DecimalInput };

export type CheckShiftResult =
  | { ok: true; shifts: { companyCheckId: string; amount: string }[] }
  | { ok: false; reason: "duplicate" | "negative" | "total" | "unchanged" };

/**
 * D165: an order paid by cheque may be split over several cheques. Given each cheque's share now
 * and the shares wanted, the signed amount to record per cheque (+ takes part of the bill, − gives
 * it up). The wanted shares must name each cheque once, be ≥ 0 and add up to the same bill; a
 * cheque left out of `next` gives up its whole share. The shifts always add up to zero.
 */
export function checkShifts(
  current: readonly CheckShare[],
  next: readonly CheckShare[],
): CheckShiftResult {
  const seen = new Set<string>();
  for (const share of next) {
    if (seen.has(share.companyCheckId)) return { ok: false, reason: "duplicate" };
    seen.add(share.companyCheckId);
    if (toDecimal(share.amount).lt(0)) return { ok: false, reason: "negative" };
  }
  const total = (shares: readonly CheckShare[]) =>
    shares.reduce((sum, share) => sum.add(toDecimal(share.amount)), new Decimal(0));
  if (!total(current).eq(total(next))) return { ok: false, reason: "total" };
  const delta = new Map<string, Decimal>();
  for (const share of current) {
    const now = delta.get(share.companyCheckId) ?? new Decimal(0);
    delta.set(share.companyCheckId, now.sub(toDecimal(share.amount)));
  }
  for (const share of next) {
    const now = delta.get(share.companyCheckId) ?? new Decimal(0);
    delta.set(share.companyCheckId, now.add(toDecimal(share.amount)));
  }
  const shifts = [...delta.entries()]
    .filter(([, amount]) => !amount.isZero())
    .map(([companyCheckId, amount]) => ({ companyCheckId, amount: roundSettlement(amount) }));
  if (shifts.length === 0) return { ok: false, reason: "unchanged" };
  return { ok: true, shifts };
}
