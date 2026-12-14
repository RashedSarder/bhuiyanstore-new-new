import { z } from "zod";
import { moneyEntryKinds, owedAllocationSchema, srLoanTypes } from "./daily";
import { monthSchema, staffBalancesSchema } from "./month";
import { amountSchema, businessDateSchema, decimalStringSchema, idSchema } from "./primitives";

/**
 * Staff and SR money accounts (D27, D18, guide §11.9) and payroll (D11, D24, D25). Balances are
 * month-engine figures; a person's account always shows what they owe us and what we owe them
 * separately, never as one signed number.
 */

const money = decimalStringSchema;

/** D162: the part of a day an absent fee is for. */
export const absentDayParts = ["half", "full"] as const;
export type AbsentDayPartId = (typeof absentDayParts)[number];

/**
 * D162: the suggested absent fee of one person for one day (`@bsd/domain` `absentDayFee`):
 * monthly salary (salary master, else last payroll) ÷ the days of the month, half for a half day.
 * `amount` is null when the person has no salary. Needs `compensation.view`.
 */
export const absentFeeSchema = z.object({
  staffId: idSchema,
  date: businessDateSchema,
  part: z.enum(absentDayParts),
  monthlySalary: money.nullable(),
  daysInMonth: z.number().int().min(28).max(31),
  amount: money.nullable(),
});
export type AbsentFee = z.infer<typeof absentFeeSchema>;

export const staffAccountKinds = ["distributor", "sr"] as const;
export type StaffAccountKind = (typeof staffAccountKinds)[number];

export const staffAccountRowSchema = z.object({
  staffId: idSchema,
  staffName: z.string(),
  kind: z.enum(staffAccountKinds),
  balances: staffBalancesSchema,
  /** আমাদের পাওনা: advance + loan + shortage + SR loan. */
  owesUs: money,
  /** আমরা দেব: credit + salary still to pay + owed to SR. */
  weOwe: money,
});

export const staffAccountsSchema = z.object({
  date: businessDateSchema,
  cutoffDate: businessDateSchema.nullable(),
  rows: z.array(staffAccountRowSchema),
});
export type StaffAccounts = z.infer<typeof staffAccountsSchema>;

export const staffStatementLineSchema = z.object({
  /** The money entry; null for a DSR sheet line (no personal balance moves there). */
  entryId: idSchema.nullable(),
  date: businessDateSchema,
  kind: z.enum(moneyEntryKinds),
  amount: money,
  payrollRunId: idSchema.nullable(),
  /** D163: the month (YYYY-MM) of that payroll run, e.g. last month's salary paid this month. */
  payrollMonth: z.string().nullable(),
  /** D42: the SR loan type of an SR loan or repayment. */
  srLoanType: z.enum(srLoanTypes).nullable(),
  change: staffBalancesSchema,
  balances: staffBalancesSchema,
  /** D163: আমাদের পাওনা after the line and the line's signed change of it. */
  owesUs: money,
  owesUsChange: money,
});
export type StaffStatementLine = z.infer<typeof staffStatementLineSchema>;

export const staffStatementSchema = z.object({
  staffId: idSchema,
  staffName: z.string(),
  kind: z.enum(staffAccountKinds),
  from: businessDateSchema,
  to: businessDateSchema,
  cutoffDate: businessDateSchema.nullable(),
  opening: staffBalancesSchema,
  closing: staffBalancesSchema,
  /** আমাদের পাওনা and আমরা দেব at the end of the range. */
  owesUs: money,
  weOwe: money,
  /** D163: আমাদের পাওনা at the start, and what rose / was cleared in the range. */
  openingOwesUs: money,
  owesUsAdded: money,
  owesUsCleared: money,
  /**
   * D163: the last row — the range-end month's salary − absent fee − আমাদের পাওনা = ক্যাশ পাবে
   * (payroll rules). Null for SR accounts and for viewers without salary access (D127).
   */
  salary: z
    .object({
      month: z.string(),
      /** Whether the month's salary is posted (figures from the run) or still a proposal. */
      posted: z.boolean(),
      salary: money,
      bonus: money,
      absent: money,
      owed: money,
      recovery: money,
      cash: money,
      paid: money,
      paidDate: businessDateSchema.nullable(),
      remaining: money,
      carry: money,
    })
    .nullable(),
  lines: z.array(staffStatementLineSchema),
});
export type StaffStatement = z.infer<typeof staffStatementSchema>;

// ---------------------------------------------------------------- payroll

export const payrollStatuses = ["none", "draft", "approved", "paid", "reversed"] as const;
export type PayrollStatus = (typeof payrollStatuses)[number];

const owedSchema = z.object({ advance: money, loan: money, shortage: money });

export const payrollLineSchema = z.object({
  staffId: idSchema,
  staffName: z.string(),
  roleName: z.string(),
  /** The monthly salary before the absent fee. */
  salary: money,
  /** D75: the month's absent fees (frozen once the salary is posted), taken off the salary only. */
  absent: money,
  /** What the person owes on the run date (snapshot once approved or paid). */
  owed: owedSchema,
  /** The default recovery: advance → loan → shortage, capped at salary − absent. */
  proposed: owedSchema,
  recovery: owedSchema,
  recoveryTotal: money,
  /** D159 হাজিরা বোনাস given at Pay Now (0 otherwise); added to the payable, never recovered. */
  attendanceBonus: money,
  /** Cash Pabe (D25): salary − absent − recovery (never negative) + attendance bonus. */
  cashPay: money,
  reason: z.string(),
  /** D75: this person's salary is posted and paid (Pay Now, or the whole run paid). */
  paid: z.boolean(),
});
export type PayrollLine = z.infer<typeof payrollLineSchema>;

export const payrollRunSchema = z.object({
  id: idSchema.nullable(),
  month: monthSchema,
  status: z.enum(payrollStatuses),
  version: z.number().int().nonnegative(),
  date: businessDateSchema,
  payDate: businessDateSchema.nullable(),
  cutoffDate: businessDateSchema.nullable(),
  lines: z.array(payrollLineSchema),
  totals: z.object({ salary: money, absent: money, recovery: money, cashPay: money }),
  approvedAt: z.string().nullable(),
  paidAt: z.string().nullable(),
});
export type PayrollRun = z.infer<typeof payrollRunSchema>;

export const payrollLineRequestSchema = z.object({
  staffId: idSchema,
  salary: amountSchema,
  /** Null takes the proposal; otherwise a manager override that needs a reason. */
  recovery: owedAllocationSchema.nullable().default(null),
  reason: z.string().trim().max(300).default(""),
});

export const payrollSaveRequestSchema = z.object({
  /** 0 creates the draft; otherwise the version the user edited. */
  version: z.number().int().nonnegative(),
  date: businessDateSchema,
  lines: z.array(payrollLineRequestSchema).max(500),
});
export type PayrollSaveRequest = z.input<typeof payrollSaveRequestSchema>;

/** `payStaff` (D75): post and pay one person's salary now, before the rest of the run. */
export const payrollActions = ["approve", "pay", "reverse", "discard", "payStaff"] as const;
export type PayrollAction = (typeof payrollActions)[number];

export const payrollTransitionRequestSchema = z.object({
  /** 0 only for `payStaff` when the month has no run yet. */
  version: z.number().int().nonnegative(),
  /** Date Cash Pabe is paid (`pay`, `payStaff`); on or after the run date. */
  payDate: businessDateSchema.nullable().default(null),
  /** The person `payStaff` pays. */
  staffId: idSchema.nullable().default(null),
  /**
   * D159 হাজিরা বোনাস for `payStaff`: only when the person has no absent fee that month; added to
   * their salary and paid in cash. Ignored by the other actions.
   */
  attendanceBonus: amountSchema.nullable().default(null),
});
export type PayrollTransitionRequest = z.input<typeof payrollTransitionRequestSchema>;

// ---------------------------------------------------------------- D164 company claims

/** D164: what the company owes us in money: incentive or damage. */
export const companyClaimTypes = ["incentive", "damage"] as const;
export type CompanyClaimType = (typeof companyClaimTypes)[number];

/**
 * Where a line comes from: a pending money incentive, পুরোনো ড্যামেজ or ড্যামেজ জমা (damaged
 * pieces handed to the company), or a receipt posted on the receive page.
 */
export const companyClaimSources = [
  "companyIncentive",
  "companyDamage",
  "damageDeposit",
  "receipt",
] as const;
export type CompanyClaimSource = (typeof companyClaimSources)[number];

const claimTotalsSchema = z.object({ claimed: money, received: money, pending: money });

/** D164 ড্যামেজ ও ইনসেনটিভ রিসিভ: one pending or received line, with the type's pending after it. */
export const companyClaimLineSchema = z.object({
  /** The money entry (or stock entry, for ড্যামেজ জমা) behind the line. */
  id: idSchema,
  date: businessDateSchema,
  type: z.enum(companyClaimTypes),
  side: z.enum(["claim", "receipt"]),
  source: z.enum(companyClaimSources),
  amount: money,
  pendingAfter: money,
  productName: z.string().nullable(),
  pieces: decimalStringSchema.nullable(),
  note: z.string().nullable(),
});
export type CompanyClaimLine = z.infer<typeof companyClaimLineSchema>;

/** D164: every claim and receipt from the cutoff to today, and the totals per type. */
export const companyClaimsSchema = z.object({
  cutoffDate: businessDateSchema.nullable(),
  incentive: claimTotalsSchema,
  damage: claimTotalsSchema,
  lines: z.array(companyClaimLineSchema),
});
export type CompanyClaims = z.infer<typeof companyClaimsSchema>;
