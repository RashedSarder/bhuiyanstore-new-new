import {
  companyClaimsSchema,
  type CompanyClaims,
  type CompanyClaimSource,
  type MoneyEntryKind,
} from "@bsd/contracts";
import { companyClaimLedger, toDecimal, type ClaimEvent, type ClaimType } from "@bsd/domain";
import { requirePermission } from "./access";
import type { AppContext, Tx } from "./context";
import { fromDbDate, toDbDate } from "./dates";
import { invalid } from "./errors";
import { liveOpening } from "./ledger";
import { plain } from "./numeric";

/**
 * D164 ড্যামেজ ও ইনসেনটিভ রিসিভ: money the company owes us (a money incentive, পুরোনো ড্যামেজ, a
 * ড্যামেজ জমা of damaged pieces) stays pending until received here, by type, any amount, on any
 * date. Pending is `companyClaimLedger` over the posted rows; the engine moves the balance only
 * on a receipt.
 */

type Db = AppContext["db"] | Tx;

const CLAIM_MONEY: Partial<
  Record<MoneyEntryKind, { type: ClaimType; side: "claim" | "receipt"; source: CompanyClaimSource }>
> = {
  companyIncentive: { type: "incentive", side: "claim", source: "companyIncentive" },
  companyDamage: { type: "damage", side: "claim", source: "companyDamage" },
  companyIncentiveReceipt: { type: "incentive", side: "receipt", source: "receipt" },
  companyDamageReceipt: { type: "damage", side: "receipt", source: "receipt" },
};

/** Money kinds that add to or take from the pending (their writes are checked). */
export const CLAIM_MONEY_KINDS: ReadonlySet<MoneyEntryKind> = new Set(
  Object.keys(CLAIM_MONEY) as MoneyEntryKind[],
);

/** D164: the receipts, entered only on the receive page (Super Admin and Manager). */
export const CLAIM_RECEIPT_KINDS: ReadonlySet<MoneyEntryKind> = new Set([
  "companyIncentiveReceipt",
  "companyDamageReceipt",
]);

type ClaimRow = ClaimEvent & {
  source: CompanyClaimSource;
  productName: string | null;
  pieces: string | null;
  note: string | null;
  createdAt: Date;
};

async function claimRows(db: Db, companyId: string, cutoff: string | null): Promise<ClaimRow[]> {
  const since = cutoff ? { gte: toDbDate(cutoff) } : undefined;
  const [money, stock] = await Promise.all([
    db.moneyEntry.findMany({
      where: {
        companyId,
        status: "posted",
        kind: { in: [...CLAIM_MONEY_KINDS] },
        ...(since ? { date: since } : {}),
      },
      select: {
        id: true,
        date: true,
        kind: true,
        amount: true,
        note: true,
        createdAt: true,
        product: { select: { name: true } },
      },
    }),
    db.stockEntry.findMany({
      where: {
        companyId,
        status: "posted",
        kind: "damageDeposit",
        ...(since ? { date: since } : {}),
      },
      select: {
        id: true,
        date: true,
        pieces: true,
        unitPrice: true,
        note: true,
        createdAt: true,
        product: { select: { name: true } },
      },
    }),
  ]);
  const rows: ClaimRow[] = [];
  for (const row of money) {
    const meaning = CLAIM_MONEY[row.kind as MoneyEntryKind];
    if (!meaning) continue;
    rows.push({
      id: row.id,
      date: fromDbDate(row.date),
      ...meaning,
      amount: plain(row.amount),
      productName: row.product?.name ?? null,
      pieces: null,
      note: row.note || null,
      createdAt: row.createdAt,
    });
  }
  for (const row of stock) {
    const pieces = plain(row.pieces);
    const amount = toDecimal(pieces).mul(toDecimal(plain(row.unitPrice) ?? "0"));
    // A deposit at rate 0 owes nothing: no claim line.
    if (amount.lte(0)) continue;
    rows.push({
      id: row.id,
      date: fromDbDate(row.date),
      type: "damage",
      side: "claim",
      source: "damageDeposit",
      amount: amount.toString(),
      productName: row.product.name,
      pieces,
      note: row.note || null,
      createdAt: row.createdAt,
    });
  }
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

async function claimLedgerOf(db: Db, companyId: string) {
  const active = await liveOpening(db, companyId);
  const cutoff = active?.cutoffDate ?? null;
  return { cutoff, ledger: companyClaimLedger(await claimRows(db, companyId, cutoff)) };
}

/** D164: every pending and received line from the cutoff, and the totals per type. */
export async function getCompanyClaims(ctx: AppContext, companyId: string): Promise<CompanyClaims> {
  await requirePermission(ctx, companyId, "finance.view");
  const { cutoff, ledger } = await claimLedgerOf(ctx.db, companyId);
  return companyClaimsSchema.parse({
    cutoffDate: cutoff,
    incentive: ledger.incentive,
    damage: ledger.damage,
    lines: ledger.lines.map((line) => ({
      id: line.id,
      date: line.date,
      type: line.type,
      side: line.side,
      source: line.source,
      amount: line.amount,
      pendingAfter: line.pendingAfter,
      productName: line.productName,
      pieces: line.pieces,
      note: line.note,
    })),
  });
}

/**
 * D164: after a write that adds to or takes from the pending, no type may have received more than
 * it was owed on any date (a receipt beyond the pending, or a claim removed after its receipt).
 */
export async function assertClaimsCovered(tx: Tx, companyId: string): Promise<void> {
  const { ledger } = await claimLedgerOf(tx, companyId);
  if (ledger.short) throw invalid("amount", "validation.claim.exceedsPending");
}
