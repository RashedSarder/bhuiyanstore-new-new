import {
  orderFundingRequestSchema,
  orderFundingSchema,
  type OrderFundAmounts,
  type OrderFunding,
} from "@bsd/contracts";
import {
  fundHeadroom,
  fundMoneyUsed,
  monthOf,
  orderFundShift,
  orderFundingOf,
  orderFundingPreview,
  roundSettlement,
  sumAmounts,
  toDecimal,
  todayBusinessDate,
  type FundingIssue,
} from "@bsd/domain";
import { requirePermission, type CompanyAccess } from "./access";
import { recordAudit } from "./audit";
import type { AppContext, Tx } from "./context";
import { fromDbDate, toDbDate } from "./dates";
import { AppError, invalid, parseInput } from "./errors";
import { runIdempotent } from "./idempotency";
import { runLedger, runLedgerMonths, type LedgerRun } from "./ledger";

/**
 * D171: how much of an order each company balance part (ড্যামেজ, ইনসেনটিভ) pays; the rest is from
 * মোট জমা. A new order stores its exact amounts; a posted one is changed with a dated
 * `company_fund_shift`, so earlier days and closed months keep their figures.
 */

const ISSUE = {
  bill: "validation.orderFund.overBill",
  damage: "validation.orderFund.damageShort",
  incentive: "validation.orderFund.incentiveShort",
} as const satisfies Record<FundingIssue, string>;

const isPositive = (amount: string | undefined) => amount !== undefined && /[1-9]/.test(amount);
const isBelowZero = (amount: string) => toDecimal(roundSettlement(amount)).lt(0);

/** The engine runs of every month from `from`'s through today. */
async function runsFrom(db: Tx, access: CompanyAccess, from: string): Promise<LedgerRun[]> {
  const today = todayBusinessDate();
  if (monthOf(from) === monthOf(today)) {
    const run = await runLedger(db, access, today);
    return run ? [run] : [];
  }
  const runs = (await runLedgerMonths(db, access, today)) ?? [];
  return runs.filter((run) => monthOf(run.to) >= monthOf(from));
}

/** What each part can give on `from` without any day after it ending below zero. */
function availableIn(runs: readonly LedgerRun[], from: string) {
  const rooms = runs
    .filter((run) => run.to >= from)
    .map((run) => {
      const c = run.output.month.companyPayable;
      return fundHeadroom(
        run.output.companyEntries,
        { damage: c.damageBalanceOpening, incentive: c.incentiveBalanceOpening },
        from,
      );
    });
  const lowest = (fund: "damage" | "incentive") =>
    rooms
      .map((room) => room[fund])
      .reduce<string | null>(
        (min, value) => (min === null || toDecimal(value).lt(min) ? value : min),
        null,
      ) ?? "0";
  return { damage: lowest("damage"), incentive: lowest("incentive") };
}

/**
 * Checks a new order's wanted amounts against its bill and the balance parts, and returns the
 * amounts to store. Without `bills` (TSM approval) the amounts were checked against them before.
 */
export async function assertFundsAvailable(
  tx: Tx,
  access: CompanyAccess,
  date: string,
  wanted: OrderFundAmounts,
  bills?: readonly { toString(): string }[],
): Promise<{ damage: string; incentive: string }> {
  if (!isPositive(wanted.damage) && !isPositive(wanted.incentive)) {
    return { damage: "0", incentive: "0" };
  }
  const amounts = { damage: wanted.damage ?? "0", incentive: wanted.incentive ?? "0" };
  const bill = sumAmounts(
    bills ? ["0", ...bills.map((b) => b.toString())] : [amounts.damage, amounts.incentive],
  );
  const available = availableIn(await runsFrom(tx, access, date), date);
  const result = orderFundingPreview(bill, amounts, available);
  if (!result.ok) throw invalid("funds", ISSUE[result.reason]);
  return { damage: result.damage, incentive: result.incentive };
}

/**
 * D171: money received into a balance part (a রিসিভ, a damage refund) may not be deleted, reversed
 * or lowered once orders used it. Call before the row changes; `keeps` is what a correction puts
 * back into the parts on the same date.
 */
export async function assertFundMoneyUnused(
  tx: Tx,
  access: CompanyAccess,
  row: { id: string; date: Date },
  keeps?: OrderFundAmounts,
): Promise<void> {
  const date = fromDbDate(row.date);
  const runs = await runsFrom(tx, access, date);
  const entries = runs.flatMap((run) => run.output.companyEntries);
  if (fundMoneyUsed(entries, row.id, availableIn(runs, date), keeps)) {
    throw invalid(keeps ? "amount" : "", "validation.orderFund.moneyUsed");
  }
}

/** Undoes every later fund change of an order (its payment changed, or it was reversed). */
export async function reverseFundShifts(
  tx: Tx,
  companyId: string,
  orderGroup: string,
): Promise<void> {
  await tx.companyFundShift.updateMany({
    where: { companyId, orderGroup, status: "posted" },
    data: { status: "reversed", reversedAt: new Date() },
  });
}

/**
 * After an order line is reversed: its fund changes go with the order's last line; while other
 * lines stay, their bill must still cover what the balance parts pay.
 */
export async function settleFundShiftsOnReverse(
  tx: Tx,
  access: CompanyAccess,
  row: { id: string; orderGroup: string | null; date: Date },
): Promise<void> {
  const companyId = access.company.id;
  const key = row.orderGroup ?? row.id;
  const shifts = await tx.companyFundShift.count({
    where: { companyId, orderGroup: key, status: "posted" },
  });
  if (shifts === 0) return;
  const left = row.orderGroup
    ? await tx.stockEntry.count({
        where: { companyId, kind: "order", status: "posted", orderGroup: row.orderGroup },
      })
    : 0;
  if (left === 0) return reverseFundShifts(tx, companyId, key);
  const runs = await runsFrom(tx, access, fromDbDate(row.date));
  const now = orderFundingOf(
    runs.flatMap((run) => run.output.companyEntries),
    key,
  );
  if ([now.damage, now.incentive, now.deposit].some(isBelowZero)) {
    throw invalid("", "validation.orderFund.reverseBlocked");
  }
}

async function fundingState(tx: Tx, access: CompanyAccess, entryId: string) {
  const companyId = access.company.id;
  const seed = await tx.stockEntry.findFirst({ where: { id: entryId, companyId } });
  if (!seed) throw invalid("", "validation.daily.notFound");
  if (seed.kind !== "order") throw invalid("", "validation.daily.orderOnly");
  if (seed.status !== "posted") throw invalid("", "validation.daily.alreadyReversed");
  if (seed.companyCheckId) throw invalid("", "validation.orderFund.cashOnly");
  const key = seed.orderGroup ?? seed.id;
  const orderDate = fromDbDate(seed.date);
  const runs = await runsFrom(tx, access, orderDate);
  const now = orderFundingOf(
    runs.flatMap((run) => run.output.companyEntries),
    key,
  );
  if (!isPositive(roundSettlement(now.bill))) {
    throw invalid("", "validation.orderFund.unsupported");
  }
  const last = await tx.companyFundShift.findFirst({
    where: { companyId, orderGroup: key, status: "posted" },
    orderBy: { date: "desc" },
    select: { date: true },
  });
  return { seed, key, orderDate, runs, now, minDate: last ? fromDbDate(last.date) : orderDate };
}

async function fundingView(tx: Tx, access: CompanyAccess, entryId: string): Promise<OrderFunding> {
  const { seed, orderDate, runs, now, minDate } = await fundingState(tx, access, entryId);
  const available = availableIn(runs, todayBusinessDate());
  return orderFundingSchema.parse({
    entryId: seed.id,
    orderDate,
    minDate,
    bill: roundSettlement(now.bill),
    damage: roundSettlement(now.damage),
    incentive: roundSettlement(now.incentive),
    deposit: roundSettlement(now.deposit),
    available: {
      damage: roundSettlement(available.damage),
      incentive: roundSettlement(available.incentive),
    },
  });
}

/** D171: how a posted নগদ order is paid now (Super Admin, History → অর্ডার). */
export async function getOrderFunding(
  ctx: AppContext,
  companyId: string,
  entryId: string,
): Promise<OrderFunding> {
  if (!ctx.actor.isSuperAdmin) throw new AppError("FORBIDDEN");
  const access = await requirePermission(ctx, companyId, "purchase.view");
  // The root client, so the engine cache may keep the months it reads (T20).
  return fundingView(ctx.db as unknown as Tx, access, entryId);
}

/**
 * D171: খাত ভাগ করুন — Super Admin sets how much of a posted নগদ order each balance part pays.
 * The difference moves between the part and মোট জমা on the given date; the bill, the goods and the
 * company balance never change.
 */
export async function setOrderFunding(
  ctx: AppContext,
  companyId: string,
  entryId: string,
  input: unknown,
  requestKey?: string,
): Promise<OrderFunding> {
  if (!ctx.actor.isSuperAdmin) throw new AppError("FORBIDDEN");
  const access = await requirePermission(ctx, companyId, "purchase.create", { write: true });
  const request = parseInput(orderFundingRequestSchema, input);
  return runIdempotent(
    ctx,
    { scope: companyId, action: "stock.funding", requestKey },
    { entryId, ...request },
    async (tx) => {
      // Lazy import avoids a daily ↔ order-funding cycle (as in company-check).
      const { postingGuard } = await import("./daily");
      await postingGuard(tx, companyId, request.date);
      const { seed, key, runs, now, minDate } = await fundingState(tx, access, entryId);
      if (request.date < minDate) throw invalid("date", "validation.orderFund.dateTooEarly");
      const shift = orderFundShift({
        bill: now.bill,
        current: now,
        wanted: request,
        available: availableIn(runs, request.date),
      });
      if (!shift.ok) throw invalid("funds", ISSUE[shift.reason]);
      if (toDecimal(shift.damage).isZero() && toDecimal(shift.incentive).isZero()) {
        throw invalid("funds", "validation.orderFund.unchanged");
      }
      const created = await tx.companyFundShift.create({
        data: {
          tenantId: access.company.tenantId,
          companyId,
          orderGroup: key,
          damage: shift.damage,
          incentive: shift.incentive,
          date: toDbDate(request.date),
          createdById: ctx.actor.userId,
        },
      });
      await recordAudit(tx, ctx, {
        companyId,
        action: "stock.funding",
        resourceType: "stock_entry",
        resourceId: seed.id,
        before: { ...now },
        after: { ...request, shiftId: created.id, orderGroup: key },
      });
      return fundingView(tx, access, seed.id);
    },
  );
}
