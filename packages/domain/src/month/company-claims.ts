import { toDecimal, type DecimalInput } from "../decimal";
import { roundSettlement } from "../money";

/**
 * D164: money the company owes us and its receipts (ড্যামেজ ও ইনসেনটিভ রিসিভ). A money incentive,
 * পুরোনো ড্যামেজ or a ড্যামেজ জমা of damaged pieces is a claim: pending, it moves no balance. A
 * receipt (any amount, on any date) takes from the type's total pending; only received money
 * reaches the damage / incentive part of the balance and can pay orders.
 */
export type ClaimType = "incentive" | "damage";
export type ClaimSide = "claim" | "receipt";

export type ClaimEvent = {
  id: string;
  date: string;
  type: ClaimType;
  side: ClaimSide;
  /** Always positive; the side decides the direction. */
  amount: DecimalInput;
};

export type ClaimLedgerLine<E extends ClaimEvent> = E & {
  amount: string;
  /** The type's pending after this line. */
  pendingAfter: string;
};

export type ClaimTotals = { claimed: string; received: string; pending: string };

export type ClaimLedger<E extends ClaimEvent> = {
  /** By date; a date's claims before its receipts, else in the given order. */
  lines: ClaimLedgerLine<E>[];
  incentive: ClaimTotals;
  damage: ClaimTotals;
  /** The first line after which a type's pending is below zero (received more than owed). */
  short: { type: ClaimType; date: string } | null;
};

export function companyClaimLedger<E extends ClaimEvent>(events: readonly E[]): ClaimLedger<E> {
  const ordered = events
    .map((event, index) => ({ event, index }))
    .sort(
      (a, b) =>
        a.event.date.localeCompare(b.event.date) ||
        (a.event.side === b.event.side ? 0 : a.event.side === "claim" ? -1 : 1) ||
        a.index - b.index,
    );
  const zero = toDecimal("0");
  const claimed = { incentive: zero, damage: zero };
  const received = { incentive: zero, damage: zero };
  let short: ClaimLedger<E>["short"] = null;
  const lines = ordered.map(({ event }) => {
    const amount = toDecimal(event.amount);
    if (amount.lte(0)) throw new RangeError(`invalid claim amount: ${event.id}`);
    if (event.side === "claim") claimed[event.type] = claimed[event.type].add(amount);
    else received[event.type] = received[event.type].add(amount);
    const pending = claimed[event.type].sub(received[event.type]);
    if (short === null && pending.isNegative()) short = { type: event.type, date: event.date };
    return { ...event, amount: roundSettlement(amount), pendingAfter: roundSettlement(pending) };
  });
  const totals = (type: ClaimType): ClaimTotals => ({
    claimed: roundSettlement(claimed[type]),
    received: roundSettlement(received[type]),
    pending: roundSettlement(claimed[type].sub(received[type])),
  });
  return { lines, incentive: totals("incentive"), damage: totals("damage"), short };
}
