import { Decimal, toDecimal, type DecimalInput } from "../decimal";
import type { StaffBalances } from "./types";

const ZERO = new Decimal(0);
const dec = (v: DecimalInput | undefined) => (v === undefined ? ZERO : toDecimal(v));

/**
 * The two sides of a person's account (D27): আমাদের পাওনা (they owe us) = advance + loan + shortage
 * + SR loan; আমরা দেব (we owe them) = credit + salary still to pay + owed to SR. Never netted.
 */
export function staffNet(b: StaffBalances): { owesUs: Decimal; weOwe: Decimal } {
  return {
    owesUs: dec(b.advance).add(dec(b.loan)).add(dec(b.shortage)).add(dec(b.srLoan)),
    weOwe: dec(b.credit).add(dec(b.salaryPayable)).add(dec(b.owedToSr)),
  };
}

export type StaffStatementViewLine = {
  /** আমাদের পাওনা after the line and the line's signed change of it. */
  owesUs: string;
  owesUsChange: string;
};

export type StaffStatementView = {
  openingOwesUs: string;
  lines: StaffStatementViewLine[];
  /** Σ rises of আমাদের পাওনা (advance, loan, shortage, SR loan given). */
  owesUsAdded: string;
  /** Σ falls of আমাদের পাওনা (repaid, recovered from salary, offset), as a positive amount. */
  owesUsCleared: string;
  closingOwesUs: string;
};

/**
 * D163: the plain-language বিবরণী of one person's account, from the engine's per-entry balances:
 * আমাদের পাওনা after each line, its change, and the period's added / cleared totals. Only regroups
 * engine balances; it moves no money.
 */
export function staffStatementView(input: {
  opening: StaffBalances;
  lines: readonly { balances: StaffBalances }[];
}): StaffStatementView {
  const opening = staffNet(input.opening).owesUs;
  let prev = opening;
  let added = ZERO;
  let cleared = ZERO;
  const lines = input.lines.map((line) => {
    const next = staffNet(line.balances).owesUs;
    const change = next.sub(prev);
    if (change.gt(0)) added = added.add(change);
    else cleared = cleared.sub(change);
    prev = next;
    return { owesUs: next.toString(), owesUsChange: change.toString() };
  });
  return {
    openingOwesUs: opening.toString(),
    lines,
    owesUsAdded: added.toString(),
    owesUsCleared: cleared.toString(),
    closingOwesUs: prev.toString(),
  };
}
