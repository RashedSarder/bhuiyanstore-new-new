import { Decimal, toDecimal, type DecimalInput } from "../decimal";
import { roundSettlement } from "../money";
import { MONEY_KIND_EFFECTS } from "./money-kinds";
import type { MoneyKind } from "./types";

/**
 * D148 History → মাসিক সারসংক্ষেপ: the month's khoroch split into অপারেটিং খরচ and each staff
 * role's খরচ (বেতনসহ), and the net profit after all of them.
 *
 * - Staff খরচ = posted salary accrual (salary − absent fee, D67) + category expenses booked on that
 *   person (`staffCostPaid`, or an `expense` carrying a staff id).
 * - D162: category expenses with no staff whose category is in `separateCategories` (the
 *   `monthly` categories: গোডাউন ভাড়া, গ্যারেজ ভাড়া, বিদ্যুৎ বিল — old daily-sheet rows of them
 *   too) get their own line per category; `auditExpense` (অডিট) gets its own line.
 * - অপারেটিং খরচ = the other category expenses with no staff.
 * - Advances, loans and shortages are not khoroch: they are owed back and recovered from salary.
 * - নিট লাভ = বিক্রয় লাভ (dashboard `salesProfit`) − অপারেটিং খরচ − Σ category lines − অডিট −
 *   Σ staff খরচ. The split never changes the total: it only moves amounts out of অপারেটিং খরচ.
 */

export type KhorochEntry = {
  kind: MoneyKind;
  amount: DecimalInput;
  staffId?: string;
  /** The entry's expense category, when it has one. */
  categoryId?: string;
};
export type StaffRoleRef = { roleId: string; roleName: string };

export type StaffKhoroch = { staffId: string; salary: string; expenses: string; total: string };
export type RoleKhoroch = StaffRoleRef & {
  salary: string;
  expenses: string;
  total: string;
  staff: StaffKhoroch[];
};

export type CategoryKhoroch = { categoryId: string; amount: string };

export type MonthKhoroch = {
  /** Category expenses with no staff, the separate categories and অডিট left out. */
  operating: string;
  /** D162: one line per separate category, in the order of `separateCategories`. */
  categories: CategoryKhoroch[];
  /** D162: Σ `auditExpense`. */
  audit: string;
  roles: RoleKhoroch[];
  /** Σ every role's total. */
  staffTotal: string;
};

const ZERO = new Decimal(0);

export function monthKhoroch(
  entries: readonly KhorochEntry[],
  roleOf: ReadonlyMap<string, StaffRoleRef>,
  separateCategories: readonly string[] = [],
): MonthKhoroch {
  let operating = ZERO;
  let audit = ZERO;
  const byCategory = new Map(separateCategories.map((id) => [id, ZERO]));
  const people = new Map<string, { salary: Decimal; expenses: Decimal }>();
  const person = (staffId: string) => {
    let row = people.get(staffId);
    if (!row) {
      row = { salary: ZERO, expenses: ZERO };
      people.set(staffId, row);
    }
    return row;
  };
  for (const entry of entries) {
    const effect = MONEY_KIND_EFFECTS[entry.kind];
    const amount = toDecimal(entry.amount);
    if (entry.kind === "auditExpense") {
      audit = audit.add(amount);
    } else if (effect.expense === "salary" && entry.staffId) {
      person(entry.staffId).salary = person(entry.staffId).salary.add(amount);
    } else if (effect.expense === "category") {
      const separate = entry.categoryId ? byCategory.get(entry.categoryId) : undefined;
      if (entry.staffId) {
        person(entry.staffId).expenses = person(entry.staffId).expenses.add(amount);
      } else if (separate !== undefined && entry.categoryId) {
        byCategory.set(entry.categoryId, separate.add(amount));
      } else {
        operating = operating.add(amount);
      }
    }
  }

  const roles = new Map<string, StaffRoleRef & { staff: StaffKhoroch[] }>();
  for (const [staffId, row] of people) {
    const ref = roleOf.get(staffId) ?? { roleId: "", roleName: "" };
    const group = roles.get(ref.roleId) ?? { ...ref, staff: [] };
    group.staff.push({
      staffId,
      salary: roundSettlement(row.salary),
      expenses: roundSettlement(row.expenses),
      total: roundSettlement(row.salary.add(row.expenses)),
    });
    roles.set(ref.roleId, group);
  }
  const sum = (values: readonly string[]) =>
    values.reduce((total, v) => total.add(toDecimal(v)), ZERO);
  const roleRows = [...roles.values()].map((group) => ({
    roleId: group.roleId,
    roleName: group.roleName,
    salary: roundSettlement(sum(group.staff.map((s) => s.salary))),
    expenses: roundSettlement(sum(group.staff.map((s) => s.expenses))),
    total: roundSettlement(sum(group.staff.map((s) => s.total))),
    staff: group.staff,
  }));
  return {
    operating: roundSettlement(operating),
    categories: [...byCategory].map(([categoryId, amount]) => ({
      categoryId,
      amount: roundSettlement(amount),
    })),
    audit: roundSettlement(audit),
    roles: roleRows,
    staffTotal: roundSettlement(sum(roleRows.map((r) => r.total))),
  };
}

/**
 * নিট লাভ = বিক্রয় লাভ + প্রাপ্ত ইনসেনটিভ − অপারেটিং খরচ − category lines − অডিট − staff খরচ
 * (D148, D162). D164: incentive money received from the company that month is extra income.
 */
export function monthNetProfit(
  salesProfit: DecimalInput,
  khoroch: Pick<MonthKhoroch, "operating" | "categories" | "audit" | "staffTotal">,
  incentiveIncome: DecimalInput = "0",
): string {
  const categories = khoroch.categories.reduce((t, c) => t.add(toDecimal(c.amount)), ZERO);
  return roundSettlement(
    toDecimal(salesProfit)
      .add(toDecimal(incentiveIncome))
      .sub(toDecimal(khoroch.operating))
      .sub(categories)
      .sub(toDecimal(khoroch.audit))
      .sub(toDecimal(khoroch.staffTotal)),
  );
}

/** D164: মোট খরচ of the মাসিক সারসংক্ষেপ: অপারেটিং + category lines + অডিট + staff খরচ. */
export function monthKhorochTotal(
  khoroch: Pick<MonthKhoroch, "operating" | "categories" | "audit" | "staffTotal">,
): string {
  return roundSettlement(
    khoroch.categories
      .reduce((t, c) => t.add(toDecimal(c.amount)), ZERO)
      .add(toDecimal(khoroch.operating))
      .add(toDecimal(khoroch.audit))
      .add(toDecimal(khoroch.staffTotal)),
  );
}
