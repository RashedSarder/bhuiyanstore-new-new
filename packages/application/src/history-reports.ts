import {
  historyDsrSrMonthSchema,
  historyDsrSrRangeSchema,
  historyMonthCompareSchema,
  monthSchema,
  monthlySummarySchema,
  salaryHistorySchema,
  type HistoryDsrSrMonth,
  type HistoryDsrSrRange,
  type HistoryMonthCompare,
  type MonthlySummary,
  type SalaryHistory,
} from "@bsd/contracts";
import {
  MONEY_KIND_EFFECTS,
  SALES_MONEY_KEYS,
  cashPayWithBonus,
  figureChange,
  firstOfMonth,
  lastOfMonth,
  monthKhoroch,
  monthNetProfit,
  monthOf,
  productSalesTotals,
  recoveryTotal,
  roundSettlement,
  salesMoneyTotals,
  srProductSales,
  sumAmounts,
  todayBusinessDate,
  toDecimal,
  type MoneyKind,
  type SalesMoney,
  type SalesMoneyKey,
  type SrProductSales,
  type StaffRoleRef,
} from "@bsd/domain";
import { requirePermission, type CompanyAccess } from "./access";
import type { AppContext } from "./context";
import { dashboardOf, requireAll } from "./daily";
import { fromDbDate, toDbDate } from "./dates";
import { invalid } from "./errors";
import { liveOpening, namesFor, rangeRun } from "./ledger";
import { staffCompanyIds } from "./master";
import { plain } from "./numeric";
import { unpostedSalaryCount } from "./payroll";
import { parseReportRange } from "./report-range";

/**
 * History → মাসিক সারসংক্ষেপ (D148) and বেতন ইতিহাস (D149). Read models only: every figure comes
 * from posted entries through the dashboard, the month engine or the domain rules; nothing here
 * posts or stores a total.
 */

/** Kinds whose amount is khoroch on the profit side (D148): category expenses and salary accrual. */
const KHOROCH_KINDS = (Object.keys(MONEY_KIND_EFFECTS) as MoneyKind[]).filter((kind) => {
  const expense = MONEY_KIND_EFFECTS[kind].expense;
  return expense === "category" || expense === "salary";
});

/** D164: received incentive money, the মাসিক সারসংক্ষেপ's extra income. */
const INCOME_KINDS: readonly MoneyKind[] = ["companyIncentiveReceipt"];

function parseMonth(value: unknown): string {
  const parsed = monthSchema.safeParse(value);
  if (!parsed.success) throw invalid("month", "validation.month.invalid");
  return parsed.data;
}

function parseYear(value: unknown, today: string): string {
  return typeof value === "string" && /^\d{4}$/.test(value) ? value : today.slice(0, 4);
}

export async function getMonthlySummary(
  ctx: AppContext,
  companyId: string,
  monthInput: unknown,
): Promise<MonthlySummary> {
  const access = await requirePermission(ctx, companyId, "report.profit_view");
  requireAll(access, ["inventory.cost_view", "finance.view"]);
  const month = parseMonth(monthInput);
  if (month > monthOf(todayBusinessDate())) throw invalid("month", "validation.month.invalid");
  return monthlySummaryOf(ctx, access, month);
}

/**
 * The মাসিক সারসংক্ষেপ of a month not in the future, with no permission check (callers check):
 * also the master panel's শেয়ারহোল্ডার profit (D164).
 */
export async function monthlySummaryOf(
  ctx: AppContext,
  access: CompanyAccess,
  month: string,
): Promise<MonthlySummary> {
  const companyId = access.company.id;
  const today = todayBusinessDate();
  const from = firstOfMonth(month);
  const to = lastOfMonth(month) > today ? today : lastOfMonth(month);

  const { summary, orderTotal } = await dashboardOf(ctx, access, { from, to });
  const cutoff = summary.cutoffDate;
  const start = cutoff && cutoff > from ? cutoff : from;
  const entries =
    cutoff && to >= cutoff
      ? await ctx.db.moneyEntry.findMany({
          where: {
            companyId,
            status: "posted",
            date: { gte: toDbDate(start), lte: toDbDate(to) },
            kind: { in: [...KHOROCH_KINDS, ...INCOME_KINDS] },
          },
          select: { kind: true, amount: true, staffId: true, expenseCategoryId: true },
        })
      : [];
  // D164: incentive money received from the company this month is extra income.
  const incentiveIncome = sumAmounts([
    "0",
    ...entries
      .filter((e) => INCOME_KINDS.includes(e.kind as MoneyKind))
      .map((e) => plain(e.amount)),
  ]);
  const khorochEntries = entries.filter((e) => KHOROCH_KINDS.includes(e.kind as MoneyKind));

  const staffIds = [...new Set(khorochEntries.flatMap((e) => (e.staffId ? [e.staffId] : [])))];
  const [assignments, staffRows, tenantRoles, pending, monthlyCategories] = await Promise.all([
    ctx.db.staffAssignment.findMany({
      where: {
        staffId: { in: staffIds },
        companyId: { in: await staffCompanyIds(ctx.db, companyId) },
        from: { lte: toDbDate(to) },
      },
      orderBy: { from: "desc" },
      select: { staffId: true, role: { select: { id: true, name: true } } },
    }),
    ctx.db.staff.findMany({
      where: { id: { in: staffIds } },
      select: { id: true, name: true },
    }),
    ctx.db.staffRole.findMany({
      where: { tenantId: access.company.tenantId, active: true, kind: { not: "sr" } },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true },
    }),
    access.permissions.includes("compensation.view")
      ? unpostedSalaryCount(ctx.db, companyId, month)
      : Promise.resolve(0),
    // D162: গোডাউন ভাড়া, গ্যারেজ ভাড়া, বিদ্যুৎ বিল (kind monthly) get their own lines.
    ctx.db.expenseCategory.findMany({
      where: { tenantId: access.company.tenantId, kind: "monthly" },
      orderBy: { name: "asc" },
      select: { id: true, name: true, active: true },
    }),
  ]);
  const roleOf = new Map<string, StaffRoleRef>();
  for (const a of assignments) {
    if (!roleOf.has(a.staffId)) roleOf.set(a.staffId, { roleId: a.role.id, roleName: a.role.name });
  }
  const nameOf = new Map(staffRows.map((s) => [s.id, s.name]));

  const khoroch = monthKhoroch(
    khorochEntries.map((e) => ({
      kind: e.kind as MoneyKind,
      amount: plain(e.amount),
      ...(e.staffId ? { staffId: e.staffId } : {}),
      ...(e.expenseCategoryId ? { categoryId: e.expenseCategoryId } : {}),
    })),
    roleOf,
    monthlyCategories.map((c) => c.id),
  );
  const categoryName = new Map(monthlyCategories.map((c) => [c.id, c]));
  const monthlyCosts = khoroch.categories.flatMap((line) => {
    const category = categoryName.get(line.categoryId);
    if (!category || (!category.active && toDecimal(line.amount).isZero())) return [];
    return [{ categoryId: line.categoryId, name: category.name, amount: line.amount }];
  });
  const found = new Map(khoroch.roles.map((r) => [r.roleId, r]));
  const empty = { salary: "0.00", expenses: "0.00", total: "0.00", staff: [] };
  const roles = [
    ...tenantRoles.map(
      (role) => found.get(role.id) ?? { roleId: role.id, roleName: role.name, ...empty },
    ),
    ...khoroch.roles.filter((r) => !tenantRoles.some((role) => role.id === r.roleId)),
  ].map((role) => ({
    ...role,
    staff: role.staff
      .map((s) => ({ ...s, staffName: nameOf.get(s.staffId) ?? "" }))
      .sort((a, b) => a.staffName.localeCompare(b.staffName, "bn")),
  }));
  const salesProfit = summary.salesProfit ?? "0.00";

  return monthlySummarySchema.parse({
    month,
    from,
    to,
    cutoffDate: cutoff,
    totalOrder: orderTotal,
    totalReceive: roundSettlement(summary.receivedValue ?? "0"),
    totalSales: summary.totalSales,
    commission: summary.commission,
    salesProfit: roundSettlement(salesProfit),
    operatingCost: khoroch.operating,
    monthlyCosts,
    audit: khoroch.audit,
    roles,
    staffTotal: khoroch.staffTotal,
    incentiveIncome: roundSettlement(incentiveIncome),
    netProfit: monthNetProfit(salesProfit, khoroch, incentiveIncome),
    dashboardNetProfit: roundSettlement(summary.netProfit ?? "0"),
    salaryPendingCount: pending,
  });
}

/**
 * D149: every posted salary line of the year (optionally one month): salary, absent fee, what was
 * recovered from advance / loan / shortage, ক্যাশ পাবে and the cash actually paid. The absent fee
 * is salary + হাজিরা বোনাস (D159) − the posted accrual, as payroll stores it (D67); it never
 * touches a balance.
 */
export async function listSalaryHistory(
  ctx: AppContext,
  companyId: string,
  query: { year?: unknown; month?: unknown; staffId?: unknown },
): Promise<SalaryHistory> {
  await requirePermission(ctx, companyId, "compensation.view");
  const year = parseYear(query.year, todayBusinessDate());
  const month =
    typeof query.month === "string" && query.month.startsWith(`${year}-`)
      ? parseMonth(query.month)
      : null;
  const staffId = typeof query.staffId === "string" && query.staffId ? query.staffId : null;
  const runs = await ctx.db.payrollRun.findMany({
    where: {
      companyId,
      status: { not: "reversed" },
      month: { gte: `${year}-01`, lte: `${year}-12` },
    },
    include: {
      lines: {
        include: {
          staff: {
            select: {
              name: true,
              assignments: {
                orderBy: { from: "desc" },
                select: { companyId: true, role: { select: { name: true } } },
              },
            },
          },
        },
      },
    },
  });
  const entries = await ctx.db.moneyEntry.findMany({
    where: {
      payrollRunId: { in: runs.map((r) => r.id) },
      status: "posted",
      kind: { in: ["salaryAccrual", "salaryRecovery", "salaryPaid"] },
    },
    select: { payrollRunId: true, staffId: true, kind: true, amount: true, date: true },
  });
  type Posting = {
    accrual: string[];
    paid: string[];
    postedDate: string | null;
    paidDate: string | null;
  };
  const postings = new Map<string, Posting>();
  for (const e of entries) {
    if (!e.payrollRunId || !e.staffId) continue;
    const key = `${e.payrollRunId}:${e.staffId}`;
    const row = postings.get(key) ?? { accrual: [], paid: [], postedDate: null, paidDate: null };
    const date = fromDbDate(e.date);
    if (e.kind === "salaryPaid") {
      row.paid.push(plain(e.amount));
      if (!row.paidDate || date > row.paidDate) row.paidDate = date;
    } else {
      if (e.kind === "salaryAccrual") row.accrual.push(plain(e.amount));
      if (!row.postedDate || date < row.postedDate) row.postedDate = date;
    }
    postings.set(key, row);
  }

  const rows = runs.flatMap((run) =>
    run.lines.flatMap((l) => {
      // Posted lines only: the snapshot of what the person owed is written when salary posts.
      if (!l.owedAdvance || !l.owedLoan || !l.owedShortage) return [];
      const posting = postings.get(`${run.id}:${l.staffId}`);
      const salary = plain(l.salary);
      const payable = roundSettlement(sumAmounts(["0", ...(posting?.accrual ?? [])]));
      const bonus = roundSettlement(plain(l.attendanceBonus));
      const recovery = {
        advance: roundSettlement(plain(l.recoverAdvance)),
        loan: roundSettlement(plain(l.recoverLoan)),
        shortage: roundSettlement(plain(l.recoverShortage)),
      };
      const owed = {
        advance: roundSettlement(plain(l.owedAdvance)),
        loan: roundSettlement(plain(l.owedLoan)),
        shortage: roundSettlement(plain(l.owedShortage)),
      };
      const left = (bucket: keyof typeof owed) =>
        roundSettlement(toDecimal(owed[bucket]).sub(toDecimal(recovery[bucket])));
      const role =
        l.staff.assignments.find((a) => a.companyId === companyId) ?? l.staff.assignments[0];
      return [
        {
          runId: run.id,
          month: run.month,
          staffId: l.staffId,
          staffName: l.staff.name,
          roleName: role?.role.name ?? "",
          salary: roundSettlement(salary),
          absent: roundSettlement(toDecimal(salary).add(bonus).sub(toDecimal(payable))),
          attendanceBonus: bonus,
          payable,
          owed,
          recovery,
          remaining: { advance: left("advance"), loan: left("loan"), shortage: left("shortage") },
          recoveryTotal: roundSettlement(recoveryTotal(recovery)),
          // D159: payable − bonus is salary − absent; the bonus is paid in cash, never recovered.
          cashPay: roundSettlement(
            cashPayWithBonus(toDecimal(payable).sub(bonus).toString(), recovery, bonus),
          ),
          cashPaid: roundSettlement(sumAmounts(["0", ...(posting?.paid ?? [])])),
          postedDate: posting?.postedDate ?? fromDbDate(run.date),
          paidDate: posting?.paidDate ?? null,
        },
      ];
    }),
  );
  const staffOptions = [...new Map(rows.map((r) => [r.staffId, r.staffName]))]
    .map(([id, name]) => ({ staffId: id, staffName: name }))
    .sort((a, b) => a.staffName.localeCompare(b.staffName, "bn"));
  const shown = rows.filter(
    (r) => (!month || r.month === month) && (!staffId || r.staffId === staffId),
  );
  shown.sort((a, b) =>
    a.month === b.month ? a.staffName.localeCompare(b.staffName, "bn") : a.month < b.month ? 1 : -1,
  );
  const total = (pick: (r: (typeof rows)[number]) => string) =>
    roundSettlement(sumAmounts(["0", ...shown.map(pick)]));
  return salaryHistorySchema.parse({
    year,
    month,
    staffId,
    staffOptions,
    rows: shown,
    totals: {
      salary: total((r) => r.salary),
      absent: total((r) => r.absent),
      attendanceBonus: total((r) => r.attendanceBonus),
      recovery: total((r) => r.recoveryTotal),
      cashPay: total((r) => r.cashPay),
      cashPaid: total((r) => r.cashPaid),
    },
  });
}

/**
 * D157 History → ডিএসআর শিট: for one calendar month, each SR who owns posted sheets (D154 grain)
 * with every product on those sheets — সামারি, ফেরত, বিক্রি, ড্যামেজ in pieces and the D154 taka
 * chain (`srProductSales`, the same lines and prices as the dashboard SR table). A future month
 * or a month before the go-live cutoff is empty. মোট প্রফিট needs cost + profit view.
 */
export async function getDsrSrMonth(
  ctx: AppContext,
  companyId: string,
  monthInput: unknown,
): Promise<HistoryDsrSrMonth> {
  const access = await requirePermission(ctx, companyId, "sale.view");
  const today = todayBusinessDate();
  const month = parseMonth(monthInput);
  const from = firstOfMonth(month);
  const to = lastOfMonth(month) > today ? today : lastOfMonth(month);
  if (month > monthOf(today)) {
    return historyDsrSrMonthSchema.parse({ month, from, to: lastOfMonth(month), srs: [] });
  }
  return historyDsrSrMonthSchema.parse({
    month,
    from,
    to,
    srs: await srSales(ctx, access, from, to),
  });
}

/**
 * D160: SR × product totals for a report range (dashboard এসআর অনুযায়ী → 👁). Same lines and
 * prices as the dashboard SR table, so each SR's totals equal that table's row.
 */
export async function getDsrSrRange(
  ctx: AppContext,
  companyId: string,
  query: unknown,
): Promise<HistoryDsrSrRange> {
  const access = await requirePermission(ctx, companyId, "sale.view");
  const { from, to } = parseReportRange(query);
  return historyDsrSrRangeSchema.parse({ from, to, srs: await srSales(ctx, access, from, to) });
}

/** D157/D160: posted sheets in [from, to] by SR × product; profit only with permission. */
async function srSales(ctx: AppContext, access: CompanyAccess, from: string, to: string) {
  const canSeeProfit =
    access.permissions.includes("inventory.cost_view") &&
    access.permissions.includes("report.profit_view");
  const [run, names] = await Promise.all([
    rangeRun(ctx.db, access, from, to),
    namesFor(ctx.db, access, to),
  ]);
  const rows = run ? srProductSales(run.output.days) : [];
  const productOrder = new Map(names.products.map((p, index) => [p.id, index]));
  const productOf = new Map(names.products.map((p) => [p.id, p]));
  const money = (r: Pick<SrProductSales, MoneyKey>) => ({
    issuedValue: r.issuedValue,
    returnValue: r.returnValue,
    totalSales: r.totalSales,
    damageSaleValue: r.damageSaleValue,
    commission: r.commission,
    ...(canSeeProfit ? { salesProfit: r.salesProfit } : {}),
  });
  const srIds = [...new Set(rows.map((r) => r.srId))];
  return srIds
    .map((srId) => {
      const mine = rows
        .filter((r) => r.srId === srId)
        .sort(
          (a, b) =>
            (productOrder.get(a.productId) ?? Number.MAX_SAFE_INTEGER) -
            (productOrder.get(b.productId) ?? Number.MAX_SAFE_INTEGER),
        );
      const total = (key: MoneyKey) => sumAmounts(["0", ...mine.map((r) => r[key])]);
      return {
        srId,
        srName: names.staff.get(srId) ?? "",
        totals: money({
          issuedValue: total("issuedValue"),
          returnValue: total("returnValue"),
          totalSales: total("totalSales"),
          damageSaleValue: total("damageSaleValue"),
          commission: total("commission"),
          salesProfit: total("salesProfit"),
        }),
        products: mine.map((r) => {
          const product = productOf.get(r.productId);
          return {
            productId: r.productId,
            productName: product?.name ?? "",
            sku: product?.sku ?? "",
            piecesPerCarton: product?.piecesPerCarton ?? "1",
            issued: r.issued,
            returned: r.returned,
            delivered: r.delivered,
            damaged: r.damaged,
            ...money(r),
          };
        }),
      };
    })
    .sort((a, b) => a.srName.localeCompare(b.srName, "bn"));
}

type MoneyKey =
  "issuedValue" | "returnValue" | "totalSales" | "damageSaleValue" | "commission" | "salesProfit";

/**
 * D168 History → মাস তুলনা: the DSR sales of month ক (`a`) and month খ (`b`) side by side —
 * totals, per product (every SR added) and per SR — each with খ − ক and the % change. Same rows
 * as History → ডিএসআর শিট (`srProductSales`); the current month runs to today (`complete`
 * false). A future month is refused; a month before the go-live cutoff has no sales.
 */
export async function getMonthCompare(
  ctx: AppContext,
  companyId: string,
  query: { a?: unknown; b?: unknown },
): Promise<HistoryMonthCompare> {
  const access = await requirePermission(ctx, companyId, "sale.view");
  const today = todayBusinessDate();
  const months = [parseMonth(query.a), parseMonth(query.b)] as const;
  if (months.some((month) => month > monthOf(today))) {
    throw invalid("month", "validation.month.invalid");
  }
  const canSeeProfit =
    access.permissions.includes("inventory.cost_view") &&
    access.permissions.includes("report.profit_view");
  const [a, b] = months.map((month) => {
    const last = lastOfMonth(month);
    const to = last > today ? today : last;
    return { month, from: firstOfMonth(month), to, complete: to === last };
  }) as [ComparedMonth, ComparedMonth];

  const opening = await liveOpening(ctx.db, companyId);
  const rowsOf = async (m: ComparedMonth) => {
    const run = await rangeRun(ctx.db, access, m.from, m.to, opening);
    return run ? srProductSales(run.output.days) : [];
  };
  const [rowsA, rowsB, names] = await Promise.all([
    rowsOf(a),
    rowsOf(b),
    namesFor(ctx.db, access, a.to > b.to ? a.to : b.to),
  ]);

  const zero = Object.fromEntries(SALES_MONEY_KEYS.map((key) => [key, "0"])) as SalesMoney;
  const change = (key: SalesMoneyKey, x: SalesMoney | undefined, y: SalesMoney | undefined) =>
    figureChange((x ?? zero)[key], (y ?? zero)[key]);
  const profit = (x: SalesMoney | undefined, y: SalesMoney | undefined) =>
    canSeeProfit ? { salesProfit: change("salesProfit", x, y) } : {};

  const productOrder = new Map(names.products.map((p, index) => [p.id, index]));
  const productOf = new Map(names.products.map((p) => [p.id, p]));
  const productsA = new Map(productSalesTotals(rowsA).map((p) => [p.productId as string, p]));
  const productsB = new Map(productSalesTotals(rowsB).map((p) => [p.productId as string, p]));
  const products = [...new Set([...productsA.keys(), ...productsB.keys()])]
    .sort(
      (x, y) =>
        (productOrder.get(x) ?? Number.MAX_SAFE_INTEGER) -
        (productOrder.get(y) ?? Number.MAX_SAFE_INTEGER),
    )
    .map((productId) => {
      const x = productsA.get(productId);
      const y = productsB.get(productId);
      const product = productOf.get(productId);
      return {
        productId,
        productName: product?.name ?? "",
        sku: product?.sku ?? "",
        piecesPerCarton: product?.piecesPerCarton ?? "1",
        delivered: figureChange(x?.delivered ?? "0", y?.delivered ?? "0", false),
        totalSales: change("totalSales", x, y),
        ...profit(x, y),
      };
    });

  const bySr = (rows: readonly SrProductSales[]) =>
    new Map(
      [...new Set(rows.map((r) => r.srId as string))].map((srId) => [
        srId,
        salesMoneyTotals(rows.filter((r) => r.srId === srId)),
      ]),
    );
  const srsA = bySr(rowsA);
  const srsB = bySr(rowsB);
  const srs = [...new Set([...srsA.keys(), ...srsB.keys()])]
    .map((srId) => {
      const x = srsA.get(srId);
      const y = srsB.get(srId);
      return {
        srId,
        srName: names.staff.get(srId) ?? "",
        totalSales: change("totalSales", x, y),
        commission: change("commission", x, y),
        ...profit(x, y),
      };
    })
    .sort((x, y) => x.srName.localeCompare(y.srName, "bn"));

  const totalsA = salesMoneyTotals(rowsA);
  const totalsB = salesMoneyTotals(rowsB);
  return historyMonthCompareSchema.parse({
    a,
    b,
    cutoffDate: opening?.cutoffDate ?? null,
    totals: {
      issuedValue: change("issuedValue", totalsA, totalsB),
      returnValue: change("returnValue", totalsA, totalsB),
      totalSales: change("totalSales", totalsA, totalsB),
      damageSaleValue: change("damageSaleValue", totalsA, totalsB),
      commission: change("commission", totalsA, totalsB),
      ...profit(totalsA, totalsB),
    },
    products,
    srs,
  });
}

type ComparedMonth = HistoryMonthCompare["a"];
