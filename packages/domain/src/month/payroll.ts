import { lastOfMonth } from "../dates";
import { Decimal, toDecimal, type DecimalInput } from "../decimal";
import { owedBuckets, type OwedBucket } from "./types";

/**
 * Salary recovery for distributor staff (D11, D24, D25, guide §11.6, §11.9). Recovery is
 * advance → loan → approved shortage, capped at the salary of the run; the rest carries forward.
 * Cash Pabe is salary − recovery, never entered and never negative.
 */

export const RECOVERY_ORDER = owedBuckets;

export type Recovery = Record<OwedBucket, string>;
export type OwedInput = Partial<Record<OwedBucket, DecimalInput>>;

export type RecoveryIssue =
  | { code: "negative"; bucket: OwedBucket }
  | { code: "exceedsOwed"; bucket: OwedBucket }
  | { code: "exceedsSalary" };

const ZERO = new Decimal(0);
const nonNegative = (value: DecimalInput | undefined): Decimal =>
  Decimal.max(value === undefined ? ZERO : toDecimal(value), ZERO);

/** The default recovery for one person: full available pay, in the fixed order. */
export function proposeRecovery(salary: DecimalInput, owed: OwedInput): Recovery {
  let available = nonNegative(salary);
  const recovery = { advance: "0", loan: "0", shortage: "0" } as Recovery;
  for (const bucket of RECOVERY_ORDER) {
    const take = Decimal.min(available, nonNegative(owed[bucket]));
    recovery[bucket] = take.toString();
    available = available.sub(take);
  }
  return recovery;
}

export function recoveryTotal(recovery: Partial<Record<OwedBucket, DecimalInput>>): string {
  return RECOVERY_ORDER.reduce((total, b) => total.add(nonNegative(recovery[b])), ZERO).toString();
}

/** D67: the month's salary after the absent fees entered for it; never negative. */
export function salaryAfterAbsence(salary: DecimalInput, absent: DecimalInput): string {
  return Decimal.max(toDecimal(salary).sub(toDecimal(absent)), ZERO).toString();
}

export type AbsentDayPart = "half" | "full";

/**
 * D162: the absent fee for one day: monthly salary ÷ the days of the date's month (28–31), half of
 * it for a half day, rounded to whole taka (half up). Only a suggestion: the amount stays editable.
 */
export function absentDayFee(
  monthlySalary: DecimalInput,
  date: string,
  part: AbsentDayPart,
): string {
  const days = Number(lastOfMonth(date.slice(0, 7)).slice(8, 10));
  const day = nonNegative(monthlySalary).div(days);
  const fee = part === "half" ? day.div(2) : day;
  return fee.toDecimalPlaces(0, Decimal.ROUND_HALF_UP).toFixed(2);
}

/** Cash Pabe (D25): salary still to pay after recovery. */
export function cashPay(salary: DecimalInput, recovery: Partial<Record<OwedBucket, DecimalInput>>) {
  return Decimal.max(toDecimal(salary).sub(recoveryTotal(recovery)), ZERO).toString();
}

/**
 * Problems with a recovery chosen by the manager (an override of the proposal): each part within
 * what the person owes, and the total within the salary, so cash salary is never negative.
 */
export function checkRecovery(
  salary: DecimalInput,
  owed: OwedInput,
  recovery: Partial<Record<OwedBucket, DecimalInput>>,
): RecoveryIssue[] {
  const issues: RecoveryIssue[] = [];
  for (const bucket of RECOVERY_ORDER) {
    const value = toDecimal(recovery[bucket] ?? "0");
    if (value.isNegative()) issues.push({ code: "negative", bucket });
    else if (value.gt(nonNegative(owed[bucket]))) issues.push({ code: "exceedsOwed", bucket });
  }
  if (toDecimal(recoveryTotal(recovery)).gt(nonNegative(salary))) {
    issues.push({ code: "exceedsSalary" });
  }
  return issues;
}

/**
 * D159: হাজিরা বোনাস. It is added to the month's payable salary (salary − absent fee) but is never
 * taken for recovery, so it always reaches the person's hand as cash.
 */
export function payableWithBonus(net: DecimalInput, bonus: DecimalInput): string {
  return nonNegative(net).add(nonNegative(bonus)).toString();
}

/** D159: ক্যাশ পাবে with the attendance bonus = (net − recovery, never negative) + bonus. */
export function cashPayWithBonus(
  net: DecimalInput,
  recovery: Partial<Record<OwedBucket, DecimalInput>>,
  bonus: DecimalInput,
): string {
  return toDecimal(cashPay(net, recovery)).add(nonNegative(bonus)).toString();
}

export type SalaryPreview = {
  salary: string;
  /** D159 হাজিরা বোনাস (0 until the salary is posted with one). */
  bonus: string;
  absent: string;
  /** What we were owed (now, or when the salary was posted): advance + loan + shortage. */
  owed: string;
  /** The part of `owed` taken from the salary (D25 recovery, capped at salary − absent). */
  recovery: string;
  /** ক্যাশ পাবে: salary − absent − recovery + bonus, never negative. */
  cash: string;
  /** Salary already handed over (`salaryPaid`). */
  paid: string;
  /** What the person still gets: cash − paid, never negative. */
  remaining: string;
  /** What is still owed after the recovery (carries to the next month). */
  carry: string;
};

/**
 * D163: the বিবরণী's last row — the month's salary + bonus − absent fee − what we are owed = ক্যাশ
 * পাবে, then − what was already paid = what the person still gets. Before the salary is posted the
 * recovery is the payroll proposal (D25 order and cap, D67 absent fee); once posted, the run's own
 * recovery, bonus and payments are passed in. Moves no money.
 */
export function salaryPreview(input: {
  salary: DecimalInput;
  absent: DecimalInput;
  owed: OwedInput;
  bonus?: DecimalInput;
  /** The posted run's recovery; the proposal when absent. */
  recovery?: OwedInput;
  paid?: DecimalInput;
}): SalaryPreview {
  const net = salaryAfterAbsence(input.salary, input.absent);
  const bonus = nonNegative(input.bonus);
  const recovery = input.recovery ?? proposeRecovery(net, input.owed);
  const owed = recoveryTotal(input.owed);
  const taken = recoveryTotal(recovery);
  const cash = cashPayWithBonus(net, recovery, bonus);
  const paid = nonNegative(input.paid);
  return {
    salary: toDecimal(input.salary).toString(),
    bonus: bonus.toString(),
    absent: toDecimal(input.absent).toString(),
    owed,
    recovery: taken,
    cash,
    paid: paid.toString(),
    remaining: Decimal.max(toDecimal(cash).sub(paid), ZERO).toString(),
    carry: Decimal.max(toDecimal(owed).sub(taken), ZERO).toString(),
  };
}
