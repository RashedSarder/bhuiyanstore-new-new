import {
  batchHistorySchema,
  batchRateChangeRequestSchema,
  batchRateChangeResultSchema,
  type BatchHistory,
  type BatchHistoryRow,
  type BatchRateChangeResult,
} from "@bsd/contracts";
import { businessDateOf, toDecimal, todayBusinessDate } from "@bsd/domain";
import { requirePermission } from "./access";
import { batchDue, batchOf, changeBatchRate } from "./batches";
import type { AppContext } from "./context";
import { postingGuard } from "./daily";
import { fromDbDate } from "./dates";
import { AppError, invalid, parseInput } from "./errors";
import { runIdempotent } from "./idempotency";
import { runLedger } from "./ledger";
import { plain } from "./numeric";
import { packOn } from "./products";

const DEFAULT_PAGE_SIZE = 10;
const MAX_PAGE_SIZE = 50;

function pageQuery(input: unknown): { page: number; pageSize: number } {
  const raw =
    input && typeof input === "object" ? (input as { page?: unknown; pageSize?: unknown }) : {};
  const page = Math.max(1, Number.parseInt(String(raw.page ?? "1"), 10) || 1);
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(
      1,
      Number.parseInt(String(raw.pageSize ?? DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE,
    ),
  );
  return { page, pageSize };
}

const SOURCES = new Set(["order", "opening", "rateChange"]);

/**
 * D152: every batch of a product, newest first and paginated: its rate, when a rate change
 * started or archived it, and its stock, due and sold pieces at the end of today. Active = not
 * archived and something left (stock or due); inactive = rate changed or nothing left.
 */
export async function getBatchHistory(
  ctx: AppContext,
  companyId: string,
  productId: string,
  query: unknown,
): Promise<BatchHistory> {
  const access = await requirePermission(ctx, companyId, "inventory.view");
  const canSeeCost = access.permissions.includes("inventory.cost_view");
  const { page, pageSize } = pageQuery(query);
  const asOf = todayBusinessDate();
  const product = await ctx.db.product.findFirst({
    where: { id: productId, companyId },
    include: { packs: true },
  });
  if (!product) throw invalid("productId", "validation.daily.unknownProduct");

  const [batches, run, due, sold] = await Promise.all([
    ctx.db.productBatch.findMany({
      where: { companyId, productId },
      orderBy: { seq: "desc" },
      select: {
        id: true,
        seq: true,
        source: true,
        costPrice: true,
        salePrice: true,
        createdAt: true,
        effectiveFrom: true,
        archivedOn: true,
        replaces: { select: { seq: true } },
        replacedBy: { select: { seq: true } },
      },
    }),
    runLedger(ctx.db, access, asOf),
    batchDue(ctx.db, companyId, asOf, [productId]),
    ctx.db.dsrLine.groupBy({
      by: ["batchKey"],
      where: { productId, dsrDay: { companyId, status: "posted" } },
      _sum: { issued: true, returned: true },
    }),
  ]);
  const today = run?.output.days.find((d) => d.date === asOf);
  const stockOf = new Map(
    (today?.products.find((p) => p.productId === productId)?.batches ?? []).map((b) => [
      b.key,
      b.quantity,
    ]),
  );
  const soldOf = new Map(
    sold.map((s) => [
      s.batchKey,
      toDecimal(plain(s._sum.issued ?? 0))
        .sub(toDecimal(plain(s._sum.returned ?? 0)))
        .toString(),
    ]),
  );

  const rows: BatchHistoryRow[] = batches.map((b) => {
    const stock = stockOf.get(b.id) ?? "0";
    const undelivered = due.get(b.id) ?? "0";
    const archived = b.archivedOn !== null;
    const holds = toDecimal(stock).gt(0) || toDecimal(undelivered).gt(0);
    const status = !archived && holds ? "active" : "inactive";
    return {
      id: b.id,
      seq: b.seq,
      source: (SOURCES.has(b.source) ? b.source : "order") as BatchHistoryRow["source"],
      costPrice: canSeeCost ? plain(b.costPrice) : null,
      salePrice: plain(b.salePrice),
      createdOn: businessDateOf(b.createdAt),
      effectiveFrom: b.effectiveFrom ? fromDbDate(b.effectiveFrom) : null,
      archivedOn: b.archivedOn ? fromDbDate(b.archivedOn) : null,
      replacesSeq: b.replaces?.seq ?? null,
      replacedBySeq: b.replacedBy?.seq ?? null,
      status,
      inactiveReason: status === "active" ? null : archived ? "rateChanged" : "soldOut",
      stock,
      undelivered,
      sold: soldOf.get(b.id) ?? "0",
    };
  });

  return batchHistorySchema.parse({
    asOf,
    productId,
    sku: product.sku,
    productName: product.name,
    piecesPerCarton: String(packOn(product.packs, asOf)?.piecesPerCarton ?? 1),
    canSeeCost,
    activeCount: rows.filter((r) => r.status === "active").length,
    page,
    pageSize,
    total: rows.length,
    batches: rows.slice((page - 1) * pageSize, page * pageSize),
  });
}

/**
 * D152: Super Admin changes a batch's rate from গুদামের মজুদ, from today. The batch must still
 * hold something (stock or due) and the rate must differ; no later-dated document may name it.
 */
export async function changeBatchRateToday(
  ctx: AppContext,
  companyId: string,
  batchId: string,
  input: unknown,
  requestKey?: string,
): Promise<BatchRateChangeResult> {
  const access = await requirePermission(ctx, companyId, "inventory.view", { write: true });
  if (!ctx.actor.isSuperAdmin) throw new AppError("FORBIDDEN");
  const request = parseInput(batchRateChangeRequestSchema, input);
  const date = todayBusinessDate();
  return runIdempotent(
    ctx,
    { scope: companyId, action: "batch.rateChange", requestKey },
    { batchId, ...request },
    async (tx) => {
      await postingGuard(tx, companyId, date);
      const found = await tx.productBatch.findFirst({
        where: { id: batchId, companyId },
        select: { productId: true },
      });
      if (!found) throw invalid("batchId", "validation.daily.batchUnknown");
      const batch = await batchOf(tx, companyId, found.productId, batchId, "batchId", date);
      if (batch.archivedOn !== null) throw invalid("batchId", "validation.batch.archived");
      if (
        toDecimal(batch.costPrice).eq(toDecimal(request.costPrice)) &&
        toDecimal(batch.salePrice).eq(toDecimal(request.salePrice))
      ) {
        throw invalid("salePrice", "validation.batch.sameRate");
      }
      const [run, due] = await Promise.all([
        runLedger(tx, access, date),
        batchDue(tx, companyId, date, [found.productId]),
      ]);
      const stock =
        run?.output.days
          .find((d) => d.date === date)
          ?.products.find((p) => p.productId === found.productId)
          ?.batches.find((b) => b.key === batchId)?.quantity ?? "0";
      if (toDecimal(stock).lte(0) && toDecimal(due.get(batchId) ?? "0").lte(0)) {
        throw invalid("batchId", "validation.batch.empty");
      }
      const next = await changeBatchRate(tx, ctx, batch, request, date, "salePrice");
      return batchRateChangeResultSchema.parse({
        previousSeq: batch.seq,
        batchId: next.id,
        seq: next.seq,
        effectiveFrom: date,
      });
    },
  );
}
