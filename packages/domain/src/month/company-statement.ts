import { toDecimal } from "../decimal";
import type { CompanyEntryKind, CompanyEntryResult, ProductId } from "./types";

/** One company statement line (D82): one movement, with the balance after it. */
export type CompanyStatementLine = {
  date: string;
  kind: CompanyEntryKind;
  /** Amount that cuts the company balance (an order bill, or the excess on a receipt). */
  credit: string;
  /**
   * Amount that raises the company balance (a deposit, money incentive or damage return),
   * or the undelivered value released when ordered goods arrive (that part moves no balance).
   */
  debit: string;
  /**
   * Order: the bill taken from মোট জমা, the incentive part and the damage part. D171: a
   * `fundShift` line shows the signed change of each (− = given back).
   */
  cash: string;
  incentive: string;
  damage: string;
  /** D166: order only: the bill paid by company cheque. */
  check: string;
  /** What we owe the company after this line (negative = money deposited with it). */
  balance: string;
  /** D166: still owed on company cheques after this line. */
  checkDue: string;
  /** D166: মোট দেনা — balance + cheque due: everything owed to the company, cash and cheque. */
  totalOwed: string;
  /** Billed value of goods ordered and not yet received, after this line. */
  undelivered: string;
  productIds: ProductId[];
  /** D164: money the company owes us, not yet received: a memo that moves no balance. */
  pending: boolean;
};

const ZERO = "0";

/**
 * The company statement (D82): the ledger in posting order. Orders posted together are one line.
 * The whole bill is credit; cash, incentive, damage and (D166) cheque are how that bill was paid.
 * A receipt's debit is the ordered goods now in hand, and its credit is only the excess bill.
 * D166: a cheque-paid order and a cheque repayment move the cheque due (from `checkDueOpening`),
 * not the balance; every line carries both and their sum, মোট দেনা.
 */
export function companyStatement(
  entries: readonly CompanyEntryResult[],
  checkDueOpening = ZERO,
): CompanyStatementLine[] {
  const groups = new Map<string, CompanyEntryResult[]>();
  const ordered: (CompanyEntryResult | CompanyEntryResult[])[] = [];
  entries.forEach((entry, index) => {
    if (entry.kind !== "order") return void ordered.push(entry);
    const key = `${entry.date}|${entry.group ?? `#${index}`}`;
    const group = groups.get(key);
    if (group) return void group.push(entry);
    const fresh = [entry];
    groups.set(key, fresh);
    ordered.push(fresh);
  });
  let checkDue = toDecimal(checkDueOpening);
  return ordered.map((item) => {
    const line = Array.isArray(item) ? orderGroupLine(item) : singleLine(item);
    if (line.kind === "order") checkDue = checkDue.add(toDecimal(line.check));
    if (line.kind === "checkPayment") checkDue = checkDue.sub(toDecimal(line.debit));
    return {
      ...line,
      checkDue: checkDue.toString(),
      totalOwed: toDecimal(line.balance).add(checkDue).toString(),
    };
  });
}

type BaseLine = Omit<CompanyStatementLine, "checkDue" | "totalOwed">;

function orderGroupLine(group: readonly CompanyEntryResult[]): BaseLine {
  const first = group[0] as CompanyEntryResult;
  const last = group[group.length - 1] as CompanyEntryResult;
  const total = (pick: (entry: CompanyEntryResult) => string | undefined) =>
    group.reduce((sum, entry) => sum.add(toDecimal(pick(entry) ?? ZERO)), toDecimal(ZERO));
  const credit = total((entry) => entry.amount);
  let cash = total((entry) => entry.fromDeposit);
  const incentive = total((entry) => entry.fromIncentive);
  const damage = total((entry) => entry.fromDamage);
  const check = total((entry) => entry.fromCheck);
  // An order without a funding split (older rows) is paid from মোট জমা.
  if (cash.isZero() && incentive.isZero() && damage.isZero() && check.isZero()) cash = credit;
  return {
    date: first.date,
    kind: "order",
    credit: credit.toString(),
    debit: ZERO,
    cash: cash.toString(),
    incentive: incentive.toString(),
    damage: damage.toString(),
    check: check.toString(),
    balance: last.balance,
    undelivered: last.undelivered,
    productIds: [...new Set(group.flatMap((entry) => (entry.productId ? [entry.productId] : [])))],
    pending: false,
  };
}

function singleLine(entry: CompanyEntryResult): BaseLine {
  // D164: a pending claim (money incentive, পুরোনো ড্যামেজ, ড্যামেজ জমা) raises nothing until received.
  const raises =
    !entry.pending &&
    (entry.kind === "deposit" ||
      entry.kind === "incentive" ||
      entry.kind === "rebate" ||
      entry.kind === "damageRefund" ||
      entry.kind === "damage" ||
      entry.kind === "incentiveReceived" ||
      entry.kind === "damageReceived" ||
      // D166: a cheque repayment pays the company (debit), though it moves the cheque due.
      entry.kind === "checkPayment");
  return {
    date: entry.date,
    kind: entry.kind,
    credit: entry.kind === "receipt" ? entry.amount : ZERO,
    debit: entry.kind === "receipt" ? (entry.released ?? ZERO) : raises ? entry.amount : ZERO,
    cash: entry.fromDeposit ?? ZERO,
    incentive: entry.fromIncentive ?? ZERO,
    damage: entry.fromDamage ?? ZERO,
    check: ZERO,
    balance: entry.balance,
    undelivered: entry.undelivered,
    productIds: entry.productId ? [entry.productId] : [],
    pending: entry.pending === true,
  };
}
