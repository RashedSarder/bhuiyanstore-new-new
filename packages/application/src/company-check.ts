import {
  companyCheckBulkCreateRequestSchema,
  companyCheckHistoryListSchema,
  companyCheckListSchema,
  companyCheckPaymentRequestSchema,
  companyCheckPaymentSchema,
  companyCheckPickerListSchema,
  companyCheckSchema,
  orderCheckSharesRequestSchema,
  orderCheckSharesSchema,
  type CompanyCheckBulkCreateRequest,
  type CompanyCheckHistoryList,
  type CompanyCheckList,
  type CompanyCheckPaymentRecord,
  type CompanyCheckPaymentRequest,
  type CompanyCheckPickerList,
  type CompanyCheckRecord,
  type OrderCheckShares,
} from "@bsd/contracts";
import { randomUUID } from "node:crypto";
import {
  checkDueRemaining,
  checkIsCompleted,
  checkLedger,
  checkShifts,
  roundSettlement,
  stockEntryAmount,
  sumAmounts,
  toDecimal,
} from "@bsd/domain";
import { requirePermission } from "./access";
import { recordAudit } from "./audit";
import type { AppContext, Tx } from "./context";
import { fromDbDate, toDbDate } from "./dates";
import { plain, type DecimalLike } from "./numeric";
import { AppError, invalid, parseInput } from "./errors";
import { runIdempotent } from "./idempotency";

function amountsOf(rows: { amount: DecimalLike; status: string }[]): string[] {
  return rows.filter((row) => row.status === "posted").map((row) => plain(row.amount));
}

/**
 * D165: what a cheque carries = posted charges plus posted shifts (signed: + moved onto it,
 * − moved off it). A cheque's due is this minus its posted payments.
 */
function carriedOf(row: {
  charges: { amount: DecimalLike; status: string }[];
  shifts: { amount: DecimalLike; status: string }[];
}): string[] {
  return [...amountsOf(row.charges), ...amountsOf(row.shifts)];
}

type ChargeRow = {
  id: string;
  amount: DecimalLike;
  status: string;
  createdAt: Date;
  stockEntry: { date: Date };
};
type PaymentRow = { id: string; amount: DecimalLike; status: string; createdAt: Date; date: Date };
type ShiftRow = PaymentRow;

/** D145: posted charges and payments, oldest first, with the running due after each. */
function linesOf(
  charges: readonly ChargeRow[],
  payments: readonly PaymentRow[],
  shifts: readonly ShiftRow[],
) {
  return checkLedger([
    ...charges
      .filter((charge) => charge.status === "posted")
      .map((charge) => ({
        kind: "charge" as const,
        id: charge.id,
        date: fromDbDate(charge.stockEntry.date),
        order: charge.createdAt.getTime(),
        amount: plain(charge.amount),
        note: "order",
      })),
    ...payments
      .filter((payment) => payment.status === "posted")
      .map((payment) => ({
        kind: "payment" as const,
        id: payment.id,
        date: fromDbDate(payment.date),
        order: payment.createdAt.getTime(),
        amount: plain(payment.amount),
        note: "payment",
      })),
    // D165: part of an order's bill moved onto (+) or off (−) this cheque.
    ...shifts
      .filter((shift) => shift.status === "posted")
      .map((shift) => {
        const amount = toDecimal(plain(shift.amount));
        return {
          kind: amount.isNegative() ? ("shiftOut" as const) : ("shiftIn" as const),
          id: shift.id,
          date: fromDbDate(shift.date),
          order: shift.createdAt.getTime(),
          amount: roundSettlement(amount.abs()),
          note: "shift",
        };
      }),
  ]).map((line) => ({
    kind: line.kind,
    id: line.id,
    date: line.date,
    amount: line.amount,
    note: line.note,
    balance: line.balance,
  }));
}

function recordOf(row: {
  id: string;
  bankName: string;
  checkNumber: string;
  createdAt: Date;
  charges: ChargeRow[];
  payments: PaymentRow[];
  shifts: ShiftRow[];
}): CompanyCheckRecord {
  const charges = carriedOf(row);
  const payments = amountsOf(row.payments);
  return companyCheckSchema.parse({
    id: row.id,
    bankName: row.bankName,
    checkNumber: row.checkNumber,
    chargedTotal: roundSettlement(sumAmounts(charges.length ? charges : ["0"])),
    paidTotal: roundSettlement(sumAmounts(payments.length ? payments : ["0"])),
    due: checkDueRemaining(charges, payments),
    createdAt: row.createdAt.toISOString(),
    lines: linesOf(row.charges, row.payments, row.shifts),
  });
}

const checkInclude = {
  charges: { select: { amount: true, status: true } },
  payments: { select: { amount: true, status: true } },
  shifts: { select: { amount: true, status: true } },
} as const;

/** D145: everything a dated cheque record needs. */
const checkLinesInclude = {
  charges: {
    select: {
      id: true,
      amount: true,
      status: true,
      createdAt: true,
      stockEntry: { select: { date: true } },
    },
  },
  payments: {
    select: { id: true, amount: true, status: true, createdAt: true, date: true },
  },
  shifts: {
    select: { id: true, amount: true, status: true, createdAt: true, date: true },
  },
} as const;

/**
 * Active cheques for the company-checks page (D145, amends D129): every cheque with an open
 * due (an order bill charged to it and not fully repaid), with its dated records. A cheque not
 * used on any order yet is not listed here (it only appears in the order picker); one whose due
 * reached zero after charges moves to History.
 */
export async function listCompanyCheckDues(
  ctx: AppContext,
  companyId: string,
): Promise<CompanyCheckList> {
  await requirePermission(ctx, companyId, "finance.view");
  const rows = await ctx.db.companyCheck.findMany({
    where: { companyId },
    include: checkLinesInclude,
    orderBy: [{ createdAt: "desc" }, { bankName: "asc" }, { checkNumber: "asc" }],
  });
  const items = rows.map(recordOf).filter((row) => /[1-9]/.test(row.due));
  return companyCheckListSchema.parse({ items });
}

/** Cheques that can still receive an order bill (not fully paid). */
export async function listCompanyCheckPicker(
  ctx: AppContext,
  companyId: string,
): Promise<CompanyCheckPickerList> {
  await requirePermission(ctx, companyId, "purchase.view");
  const rows = await ctx.db.companyCheck.findMany({
    where: { companyId },
    include: checkInclude,
    orderBy: [{ bankName: "asc" }, { checkNumber: "asc" }],
  });
  const items = rows
    .map((row) => {
      const charges = carriedOf(row);
      const payments = amountsOf(row.payments);
      if (checkIsCompleted(charges, payments)) return null;
      const due = checkDueRemaining(charges, payments);
      return {
        id: row.id,
        bankName: row.bankName,
        checkNumber: row.checkNumber,
        due,
        label: `${row.bankName} · ${row.checkNumber}`,
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null);
  return companyCheckPickerListSchema.parse({ items });
}

/** Bulk register cheques (bank + number only). */
export async function bulkCreateCompanyChecks(
  ctx: AppContext,
  companyId: string,
  input: unknown,
  requestKey?: string,
): Promise<CompanyCheckList> {
  const access = await requirePermission(ctx, companyId, "payment.post", { write: true });
  const request = parseInput(
    companyCheckBulkCreateRequestSchema,
    input,
  ) as CompanyCheckBulkCreateRequest;
  return runIdempotent(
    ctx,
    { scope: companyId, action: "companyCheck.bulkCreate", requestKey },
    request,
    async (tx) => {
      const seen = new Set<string>();
      for (const [index, row] of request.rows.entries()) {
        const key = `${row.bankName.trim().toLowerCase()}|${row.checkNumber.trim().toLowerCase()}`;
        if (seen.has(key))
          throw invalid(`rows.${index}.checkNumber`, "validation.companyCheck.duplicate");
        seen.add(key);
      }
      const created = [];
      for (const [index, row] of request.rows.entries()) {
        const bankName = row.bankName.trim();
        const checkNumber = row.checkNumber.trim();
        const existing = await tx.companyCheck.findFirst({
          where: { companyId, bankName, checkNumber },
        });
        if (existing) {
          throw invalid(`rows.${index}.checkNumber`, "validation.companyCheck.exists");
        }
        const check = await tx.companyCheck.create({
          data: {
            tenantId: access.company.tenantId,
            companyId,
            bankName,
            checkNumber,
          },
          include: checkLinesInclude,
        });
        created.push(recordOf(check));
      }
      await recordAudit(tx, ctx, {
        companyId,
        action: "companyCheck.bulkCreate",
        resourceType: "companyCheck",
        resourceId: companyId,
        after: { count: created.length, ids: created.map((c) => c.id) },
      });
      return companyCheckListSchema.parse({ items: created });
    },
  );
}

/** Partial or full cash repayment against a cheque due (D129). */
export async function postCompanyCheckPayment(
  ctx: AppContext,
  companyId: string,
  input: unknown,
  requestKey?: string,
): Promise<CompanyCheckPaymentRecord> {
  const access = await requirePermission(ctx, companyId, "payment.post", { write: true });
  const request = parseInput(companyCheckPaymentRequestSchema, input) as CompanyCheckPaymentRequest;
  return runIdempotent(
    ctx,
    {
      scope: companyId,
      action: `companyCheck.pay:${request.companyCheckId}:${request.date}:${request.amount}`,
      requestKey,
    },
    request,
    async (tx) => {
      // Lazy import avoids a daily ↔ company-check cycle (orders also create check charges).
      const { postingGuard } = await import("./daily");
      await postingGuard(tx, companyId, request.date);
      const check = await tx.companyCheck.findFirst({
        where: { id: request.companyCheckId, companyId },
        include: checkInclude,
      });
      if (!check) throw invalid("companyCheckId", "validation.companyCheck.unknown");
      const due = toDecimal(checkDueRemaining(carriedOf(check), amountsOf(check.payments)));
      const amount = toDecimal(request.amount);
      if (amount.lte(0)) throw invalid("amount", "validation.amountPositive");
      if (amount.gt(due)) throw invalid("amount", "validation.companyCheck.exceedsDue");
      const money = await tx.moneyEntry.create({
        data: {
          tenantId: access.company.tenantId,
          companyId,
          date: toDbDate(request.date),
          kind: "companyCheckPayment",
          amount: request.amount,
          reference: check.checkNumber,
          note: `${check.bankName} · ${check.checkNumber}`,
          createdById: ctx.actor.userId,
        },
      });
      const payment = await tx.companyCheckPayment.create({
        data: {
          tenantId: access.company.tenantId,
          companyId,
          companyCheckId: check.id,
          moneyEntryId: money.id,
          amount: request.amount,
          date: toDbDate(request.date),
          createdById: ctx.actor.userId,
        },
      });
      await recordAudit(tx, ctx, {
        companyId,
        action: "companyCheck.pay",
        resourceType: "companyCheck",
        resourceId: check.id,
        after: { paymentId: payment.id, amount: request.amount, date: request.date },
      });
      return companyCheckPaymentSchema.parse({
        id: payment.id,
        companyCheckId: check.id,
        amount: plain(payment.amount),
        date: request.date,
        moneyEntryId: money.id,
      });
    },
  );
}

/** Completed cheques for History (due 0 after at least one charge). */
export async function listCompanyCheckHistory(
  ctx: AppContext,
  companyId: string,
): Promise<CompanyCheckHistoryList> {
  await requirePermission(ctx, companyId, "finance.view");
  const rows = await ctx.db.companyCheck.findMany({
    where: { companyId },
    include: checkLinesInclude,
  });
  const items = rows
    .map((row) => {
      const chargeAmounts = carriedOf(row);
      const paymentAmounts = amountsOf(row.payments);
      if (!checkIsCompleted(chargeAmounts, paymentAmounts)) return null;
      const lines = linesOf(row.charges, row.payments, row.shifts);
      const lastCreated = [...row.charges, ...row.payments, ...row.shifts]
        .filter((record) => record.status === "posted")
        .reduce<Date>(
          (latest, record) => (record.createdAt > latest ? record.createdAt : latest),
          row.createdAt,
        );
      return {
        id: row.id,
        bankName: row.bankName,
        checkNumber: row.checkNumber,
        chargedTotal: roundSettlement(sumAmounts(chargeAmounts)),
        paidTotal: roundSettlement(sumAmounts(paymentAmounts)),
        createdAt: row.createdAt.toISOString(),
        completedAt: lastCreated.toISOString(),
        completedDate: lines.at(-1)?.date ?? fromDbDate(row.createdAt),
        lines,
      };
    })
    .filter((row): row is NonNullable<typeof row> => row !== null)
    .sort(
      (a, b) =>
        b.completedDate.localeCompare(a.completedDate) ||
        b.completedAt.localeCompare(a.completedAt),
    );
  return companyCheckHistoryListSchema.parse({ items });
}

/** Create charge rows for posted order lines that name a cheque (D129). */
export async function createCheckChargesForEntries(
  tx: Tx,
  args: {
    tenantId: string;
    companyId: string;
    companyCheckId: string;
    orderGroup: string | null;
    entries: {
      id: string;
      pieces: DecimalLike;
      cartonRate: DecimalLike | null;
      piecesPerCarton: number | null;
      kind: string;
    }[];
  },
): Promise<void> {
  for (const entry of args.entries) {
    if (entry.kind !== "order") continue;
    const amount = stockEntryAmount({
      kind: "order",
      pieces: plain(entry.pieces),
      cartonRate: entry.cartonRate === null ? null : plain(entry.cartonRate),
      piecesPerCarton: entry.piecesPerCarton === null ? null : String(entry.piecesPerCarton),
      costPrice: null,
      unitPrice: null,
    });
    if (!/[1-9]/.test(amount)) continue;
    await tx.companyCheckCharge.create({
      data: {
        tenantId: args.tenantId,
        companyId: args.companyId,
        companyCheckId: args.companyCheckId,
        stockEntryId: entry.id,
        orderGroup: args.orderGroup,
        amount,
      },
    });
  }
}

/**
 * Reverse the cheque charge of a stock entry that reverses. With `deferred` the caller checks the
 * touched cheques afterwards ({@link assertChecksCovered}); otherwise the cheque is checked now and
 * (D165) a line of an order split over several cheques may not reverse on its own.
 */
export async function reverseCheckChargeForEntry(
  tx: Tx,
  stockEntryId: string,
  deferred?: Set<string>,
): Promise<void> {
  const charge = await tx.companyCheckCharge.findFirst({
    where: { stockEntryId, status: "posted" },
  });
  if (!charge) return;
  if (!deferred) {
    const shares = await orderShiftTotals(tx, charge.companyId, charge.orderGroup ?? stockEntryId);
    if ([...shares.values()].some((amount) => !amount.isZero())) {
      throw invalid("", "validation.companyCheck.splitReverseBlocked");
    }
  }
  await tx.companyCheckCharge.update({
    where: { id: charge.id },
    data: { status: "reversed", reversedAt: new Date() },
  });
  if (deferred) deferred.add(charge.companyCheckId);
  else await assertChecksCovered(tx, [charge.companyCheckId]);
}

/** Refuse when a cheque would hold more repayments than it carries (charges + shifts). */
export async function assertChecksCovered(tx: Tx, checkIds: Iterable<string>): Promise<void> {
  for (const id of new Set(checkIds)) {
    const check = await tx.companyCheck.findUniqueOrThrow({ where: { id }, include: checkInclude });
    const carried = carriedOf(check).reduce((sum, a) => sum.add(toDecimal(a)), toDecimal("0"));
    const paid = amountsOf(check.payments).reduce(
      (sum, a) => sum.add(toDecimal(a)),
      toDecimal("0"),
    );
    if (paid.gt(carried)) throw invalid("", "validation.companyCheck.reverseBlocked");
  }
}

/** D165: net posted shift per cheque for one order group. */
async function orderShiftTotals(tx: Tx, companyId: string, orderGroup: string) {
  const rows = await tx.companyCheckShift.findMany({
    where: { companyId, orderGroup, status: "posted" },
    select: { companyCheckId: true, amount: true },
  });
  const totals = new Map<string, ReturnType<typeof toDecimal>>();
  for (const row of rows) {
    const now = totals.get(row.companyCheckId) ?? toDecimal("0");
    totals.set(row.companyCheckId, now.add(toDecimal(plain(row.amount))));
  }
  return totals;
}

/**
 * D165: when an order's payment is changed (D130), every share moved between its cheques is
 * undone first; the touched cheques are added to `deferred` for the caller's final check.
 */
export async function reverseOrderShifts(
  tx: Tx,
  companyId: string,
  orderGroup: string,
  deferred: Set<string>,
): Promise<void> {
  const rows = await tx.companyCheckShift.findMany({
    where: { companyId, orderGroup, status: "posted" },
    select: { id: true, companyCheckId: true },
  });
  if (rows.length === 0) return;
  await tx.companyCheckShift.updateMany({
    where: { id: { in: rows.map((row) => row.id) } },
    data: { status: "reversed", reversedAt: new Date() },
  });
  for (const row of rows) deferred.add(row.companyCheckId);
}

/** D165: the posted cheque order group of a line, with each cheque's share of its bill. */
async function orderSharesOf(db: Tx, companyId: string, entryId: string) {
  const seed = await db.stockEntry.findFirst({ where: { id: entryId, companyId } });
  if (!seed) throw invalid("", "validation.daily.notFound");
  if (seed.kind !== "order") throw invalid("", "validation.daily.orderOnly");
  if (seed.status !== "posted") throw invalid("", "validation.daily.alreadyReversed");
  if (!seed.companyCheckId) throw invalid("", "validation.companyCheck.notCheckOrder");
  const orderGroup = seed.orderGroup ?? seed.id;
  const rows = seed.orderGroup
    ? await db.stockEntry.findMany({
        where: { companyId, kind: "order", status: "posted", orderGroup: seed.orderGroup },
        select: { id: true },
      })
    : [{ id: seed.id }];
  const charges = await db.companyCheckCharge.findMany({
    where: { stockEntryId: { in: rows.map((row) => row.id) }, status: "posted" },
    select: { companyCheckId: true, amount: true },
  });
  const shares = await orderShiftTotals(db, companyId, orderGroup);
  let total = toDecimal("0");
  for (const charge of charges) {
    const amount = toDecimal(plain(charge.amount));
    total = total.add(amount);
    shares.set(
      charge.companyCheckId,
      (shares.get(charge.companyCheckId) ?? toDecimal("0")).add(amount),
    );
  }
  return { seed, orderGroup, total, shares };
}

async function orderSharesView(
  db: Tx,
  companyId: string,
  entryId: string,
): Promise<OrderCheckShares> {
  const { seed, total, shares } = await orderSharesOf(db, companyId, entryId);
  const ids = [...shares.entries()].filter(([, amount]) => !amount.isZero()).map(([id]) => id);
  const checks = await db.companyCheck.findMany({
    where: { companyId, id: { in: ids } },
    include: checkInclude,
    orderBy: { createdAt: "asc" },
  });
  return orderCheckSharesSchema.parse({
    entryId: seed.id,
    orderDate: fromDbDate(seed.date),
    total: roundSettlement(total),
    shares: checks.map((check) => ({
      companyCheckId: check.id,
      bankName: check.bankName,
      checkNumber: check.checkNumber,
      label: `${check.bankName} · ${check.checkNumber}`,
      amount: roundSettlement(shares.get(check.id) ?? toDecimal("0")),
      due: checkDueRemaining(carriedOf(check), amountsOf(check.payments)),
    })),
  });
}

/** D165: the cheques a cheque-paid order is split over (Super Admin, History → অর্ডার). */
export async function getOrderCheckShares(
  ctx: AppContext,
  companyId: string,
  entryId: string,
): Promise<OrderCheckShares> {
  if (!ctx.actor.isSuperAdmin) throw new AppError("FORBIDDEN");
  await requirePermission(ctx, companyId, "purchase.view");
  return ctx.db.$transaction((tx) => orderSharesView(tx, companyId, entryId));
}

/**
 * D165: চেক যোগ করুন — Super Admin re-splits a posted cheque order's bill over several cheques.
 * The shares must add up to the same bill; a new cheque must be open (not fully repaid); no
 * cheque may end up carrying less than has been repaid on it. Each moved share is a dated
 * `company_check_shift` row, so both cheques show the move; company payable never changes.
 */
export async function setOrderCheckShares(
  ctx: AppContext,
  companyId: string,
  entryId: string,
  input: unknown,
  requestKey?: string,
): Promise<OrderCheckShares> {
  if (!ctx.actor.isSuperAdmin) throw new AppError("FORBIDDEN");
  const access = await requirePermission(ctx, companyId, "purchase.create", { write: true });
  const request = parseInput(orderCheckSharesRequestSchema, input);
  return runIdempotent(
    ctx,
    { scope: companyId, action: "companyCheck.shares", requestKey },
    { entryId, ...request },
    async (tx) => {
      const { postingGuard } = await import("./daily");
      await postingGuard(tx, companyId, request.date);
      const { seed, orderGroup, shares } = await orderSharesOf(tx, companyId, entryId);
      if (request.date < fromDbDate(seed.date)) {
        throw invalid("date", "validation.companyCheck.shiftBeforeOrder");
      }
      const current = [...shares.entries()].map(([companyCheckId, amount]) => ({
        companyCheckId,
        amount: amount.toString(),
      }));
      const result = checkShifts(current, request.shares);
      if (!result.ok) {
        const key = {
          duplicate: "validation.companyCheck.shareDuplicate",
          negative: "validation.companyCheck.shareAmount",
          total: "validation.companyCheck.shareTotal",
          unchanged: "validation.companyCheck.shareUnchanged",
        }[result.reason];
        throw invalid("shares", key);
      }
      for (const shift of result.shifts) {
        if (!shares.has(shift.companyCheckId)) {
          await assertCheckUsable(tx, companyId, shift.companyCheckId);
        }
      }
      const shiftGroup = randomUUID();
      for (const shift of result.shifts) {
        await tx.companyCheckShift.create({
          data: {
            tenantId: access.company.tenantId,
            companyId,
            companyCheckId: shift.companyCheckId,
            orderGroup,
            shiftGroup,
            amount: shift.amount,
            date: toDbDate(request.date),
            createdById: ctx.actor.userId,
          },
        });
      }
      try {
        await assertChecksCovered(
          tx,
          result.shifts.map((shift) => shift.companyCheckId),
        );
      } catch {
        throw invalid("shares", "validation.companyCheck.shareBelowPaid");
      }
      await recordAudit(tx, ctx, {
        companyId,
        action: "companyCheck.shares",
        resourceType: "stock_entry",
        resourceId: seed.id,
        before: { shares: current },
        after: { date: request.date, shares: request.shares, shiftGroup, orderGroup },
      });
      return orderSharesView(tx, companyId, seed.id);
    },
  );
}

/** Due per cheque (charges + shifts − payments), for History date cards. */
export async function checkDuesById(
  db: Tx,
  companyId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const checks = await db.companyCheck.findMany({
    where: { companyId, id: { in: [...ids] } },
    include: checkInclude,
  });
  return new Map(
    checks.map((check) => [
      check.id,
      checkDueRemaining(carriedOf(check), amountsOf(check.payments)),
    ]),
  );
}

/** D165: cheques an order group was moved onto, per group key (History date cards). */
export async function shiftedChecksByGroup(
  db: Tx,
  companyId: string,
  groups: readonly string[],
): Promise<Map<string, Set<string>>> {
  if (groups.length === 0) return new Map();
  const rows = await db.companyCheckShift.findMany({
    where: { companyId, orderGroup: { in: [...groups] }, status: "posted" },
    select: { orderGroup: true, companyCheckId: true, amount: true },
  });
  const net = new Map<string, Map<string, ReturnType<typeof toDecimal>>>();
  for (const row of rows) {
    const byCheck = net.get(row.orderGroup) ?? new Map<string, ReturnType<typeof toDecimal>>();
    byCheck.set(
      row.companyCheckId,
      (byCheck.get(row.companyCheckId) ?? toDecimal("0")).add(toDecimal(plain(row.amount))),
    );
    net.set(row.orderGroup, byCheck);
  }
  const out = new Map<string, Set<string>>();
  for (const [group, byCheck] of net) {
    const ids = [...byCheck.entries()].filter(([, a]) => a.gt(0)).map(([id]) => id);
    if (ids.length > 0) out.set(group, new Set(ids));
  }
  return out;
}

/** Validate a cheque is usable for a new order (exists, not completed). */
export async function assertCheckUsable(
  tx: Tx,
  companyId: string,
  companyCheckId: string,
): Promise<void> {
  const check = await tx.companyCheck.findFirst({
    where: { id: companyCheckId, companyId },
    include: checkInclude,
  });
  if (!check) throw invalid("companyCheckId", "validation.companyCheck.unknown");
  if (checkIsCompleted(carriedOf(check), amountsOf(check.payments))) {
    throw invalid("companyCheckId", "validation.companyCheck.completed");
  }
}
