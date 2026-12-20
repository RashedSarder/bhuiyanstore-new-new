import type { BatchOrigin, ProductLot } from "@bsd/contracts";
import {
  batchDueParts,
  samePiecePrice,
  sumQuantities,
  toDecimal,
  transferBatchDue,
  type BatchDueMove,
  type BatchDueParts,
} from "@bsd/domain";
import { recordAudit } from "./audit";
import type { AppContext, Tx } from "./context";
import { fromDbDate, toDbDate } from "./dates";
import { invalid } from "./errors";
import { plain, type DecimalLike } from "./numeric";

/**
 * D68: product batches (order lots). An order line names the purchase and sale price per piece;
 * the product's latest batch with the same prices is reused, otherwise a new batch is created.
 * Receipts and DSR lines name a batch.
 *
 * D152: a batch's prices never change in place. A rate edit (Super Admin, from গুদামের মজুদ,
 * মাল গ্রহণ or দৈনিক বিক্রয় হিসাব) archives the batch and opens the next one at the new rate;
 * at the end of that day the old batch's remaining stock and due move into it. Pieces sold
 * before keep the rate their lines used.
 */

type Db = AppContext["db"] | Tx;

export type BatchRow = {
  id: string;
  productId: string;
  seq: number;
  source: string;
  costPrice: string;
  salePrice: string;
  /** D152: the day a rate change started this batch (null for order / opening batches). */
  effectiveFrom: string | null;
  /** D152: the day this batch's rate was changed (it is archived from then on). */
  archivedOn: string | null;
};

const batchSelect = {
  id: true,
  productId: true,
  seq: true,
  source: true,
  costPrice: true,
  salePrice: true,
  effectiveFrom: true,
  archivedOn: true,
} as const;

function toRow(b: {
  id: string;
  productId: string;
  seq: number;
  source: string;
  costPrice: DecimalLike;
  salePrice: DecimalLike;
  effectiveFrom: Date | null;
  archivedOn: Date | null;
}): BatchRow {
  return {
    ...b,
    costPrice: plain(b.costPrice),
    salePrice: plain(b.salePrice),
    effectiveFrom: b.effectiveFrom ? fromDbDate(b.effectiveFrom) : null,
    archivedOn: b.archivedOn ? fromDbDate(b.archivedOn) : null,
  };
}

async function nextSeq(tx: Tx, productId: string): Promise<number> {
  const last = await tx.productBatch.findFirst({
    where: { productId },
    orderBy: { seq: "desc" },
    select: { seq: true },
  });
  return (last?.seq ?? 0) + 1;
}

/**
 * The batch an order line (its paid and free pieces) goes into: the product's latest batch when
 * its prices equal the line's, else a new one. A free-only line (no cost) takes the latest
 * batch's purchase price.
 */
export async function orderBatch(
  tx: Tx,
  owner: { tenantId: string; companyId: string },
  productId: string,
  prices: { costPrice: string | null; salePrice: string },
  date?: string,
): Promise<BatchRow> {
  const latest = await tx.productBatch.findFirst({
    where: { productId },
    orderBy: { seq: "desc" },
    select: batchSelect,
  });
  const costPrice = prices.costPrice ?? (latest ? plain(latest.costPrice) : "0");
  // D152: an archived batch or one a rate change starts after the order's date takes no order.
  const open =
    latest !== null &&
    latest.archivedOn === null &&
    (date === undefined ||
      latest.effectiveFrom === null ||
      fromDbDate(latest.effectiveFrom) <= date);
  if (
    latest &&
    open &&
    samePiecePrice(plain(latest.costPrice), costPrice) &&
    samePiecePrice(plain(latest.salePrice), prices.salePrice)
  ) {
    return toRow(latest);
  }
  return toRow(
    await tx.productBatch.create({
      data: {
        ...owner,
        productId,
        seq: await nextSeq(tx, productId),
        costPrice,
        salePrice: prices.salePrice,
      },
      select: batchSelect,
    }),
  );
}

/**
 * A batch of the company's product, or a validation error at `path`. With `on`, the batch must
 * be in use that day (D152): not after its rate was changed, not before a rate change started it.
 */
export async function batchOf(
  db: Db,
  companyId: string,
  productId: string,
  id: string,
  path: string,
  on?: string,
): Promise<BatchRow> {
  const batch = await db.productBatch.findFirst({
    where: { id, companyId, productId },
    select: batchSelect,
  });
  if (!batch) throw invalid(path, "validation.daily.batchUnknown");
  const row = toRow(batch);
  if (on !== undefined) ensureBatchInUse(row, on, path);
  return row;
}

/** D152: a document dated `date` may name the batch. */
export function ensureBatchInUse(batch: BatchRow, date: string, path: string): void {
  if (batch.archivedOn !== null && date > batch.archivedOn) {
    throw invalid(path, "validation.batch.archived");
  }
  if (batch.effectiveFrom !== null && date < batch.effectiveFrom) {
    throw invalid(path, "validation.batch.notStarted");
  }
}

/** D152: the batch that now holds an archived batch's goods (the end of its rate-change chain). */
async function currentBatch(db: Db, batch: BatchRow): Promise<BatchRow> {
  let current = batch;
  for (let hops = 0; current.archivedOn !== null && hops < 1000; hops++) {
    const next = await db.productBatch.findUnique({
      where: { replacesBatchId: current.id },
      select: batchSelect,
    });
    if (!next) break;
    current = toRow(next);
  }
  return current;
}

/**
 * D152: refuses a rate change on `date` while a later document (any stock entry or a draft or
 * posted DSR line not reversed) names the batch: re-pricing from `date` would change it.
 */
async function ensureNoLaterUse(tx: Tx, batch: BatchRow, date: string, path: string) {
  const after = { gt: toDbDate(date) };
  const [entry, line] = await Promise.all([
    tx.stockEntry.findFirst({
      where: { batchId: batch.id, date: after, status: { not: "reversed" } },
      select: { id: true },
    }),
    tx.dsrLine.findFirst({
      where: { batchKey: batch.id, dsrDay: { date: after, status: { not: "reversed" } } },
      select: { id: true },
    }),
  ]);
  if (entry || line) throw invalid(path, "validation.batch.laterUse");
}

export type BatchRate = { costPrice: string; salePrice: string };

/**
 * D152: Super Admin changes a batch's rate from `date`. The batch is archived and the next batch
 * of the product opens at the new rate; at the end of `date` the old batch's remaining stock and
 * due move into it (month engine and `batchDueDetail`). The same rate returns the batch as it is.
 */
export async function changeBatchRate(
  tx: Tx,
  ctx: AppContext,
  batch: BatchRow,
  rate: BatchRate,
  date: string,
  path: string,
): Promise<BatchRow> {
  if (!ctx.actor.isSuperAdmin) throw invalid(path, "validation.batch.rateSuperAdmin");
  if (toDecimal(rate.costPrice).isNegative() || toDecimal(rate.salePrice).isNegative()) {
    throw invalid(path, "validation.batch.negativeRate");
  }
  const row = await tx.productBatch.findUnique({
    where: { id: batch.id },
    select: { ...batchSelect, tenantId: true, companyId: true },
  });
  if (!row) throw invalid(path, "validation.daily.batchUnknown");
  const current = toRow(row);
  ensureBatchInUse(current, date, path);
  if (current.archivedOn !== null) throw invalid(path, "validation.batch.archived");
  if (
    samePiecePrice(current.costPrice, rate.costPrice) &&
    samePiecePrice(current.salePrice, rate.salePrice)
  ) {
    return current;
  }
  await ensureNoLaterUse(tx, current, date, path);
  // Only one change wins when two arrive at once; the other sees the batch archived.
  const archived = await tx.productBatch.updateMany({
    where: { id: current.id, archivedOn: null },
    data: { archivedOn: toDbDate(date), archivedAt: new Date() },
  });
  if (archived.count !== 1) throw invalid(path, "validation.batch.archived");
  const created = toRow(
    await tx.productBatch.create({
      data: {
        tenantId: row.tenantId,
        companyId: row.companyId,
        productId: current.productId,
        seq: await nextSeq(tx, current.productId),
        source: "rateChange",
        costPrice: rate.costPrice,
        salePrice: rate.salePrice,
        replacesBatchId: current.id,
        effectiveFrom: toDbDate(date),
      },
      select: batchSelect,
    }),
  );
  await recordAudit(tx, ctx, {
    companyId: row.companyId,
    action: "batch.rateChange",
    resourceType: "product_batch",
    resourceId: current.id,
    before: { seq: current.seq, costPrice: current.costPrice, salePrice: current.salePrice },
    after: {
      batchId: created.id,
      seq: created.seq,
      costPrice: created.costPrice,
      salePrice: created.salePrice,
      effectiveFrom: date,
    },
  });
  return created;
}

/**
 * D152: the batch and per-piece prices a receipt or DSR line uses. Prices not entered are the
 * line's own earlier ones (`kept`, a re-saved line) or else the batch's. Prices equal to `kept` or
 * to the batch's use the batch as it is; other prices change the batch's rate (Super Admin) and
 * the line moves to the new batch. A line on a batch archived that same day follows its chain.
 */
export async function batchForPrices(
  tx: Tx,
  ctx: AppContext,
  batch: BatchRow,
  entered: { costPrice?: string | undefined; salePrice?: string | undefined },
  date: string,
  path: string,
  kept?: BatchRate | null,
): Promise<{ batch: BatchRow; costPrice: string; salePrice: string }> {
  const costPrice = entered.costPrice ?? kept?.costPrice ?? batch.costPrice;
  const salePrice = entered.salePrice ?? kept?.salePrice ?? batch.salePrice;
  const same = (b: BatchRate) =>
    samePiecePrice(costPrice, b.costPrice) && samePiecePrice(salePrice, b.salePrice);
  if ((kept && same(kept)) || same(batch)) return { batch, costPrice, salePrice };
  const current = await currentBatch(tx, batch);
  if (same(current)) return { batch: current, costPrice, salePrice };
  const next = await changeBatchRate(tx, ctx, current, { costPrice, salePrice }, date, path);
  return { batch: next, costPrice, salePrice };
}

const AUTO_KEY = /^auto:([1-9]\d*)$/;

export type SheetLine = {
  productId: string;
  issued: DecimalLike;
  returned: DecimalLike;
  damaged: DecimalLike;
  batchSeq: number | null;
};

/** A sheet's pieces per product, over its batch lines (D68: one line per product and batch). */
export function linesByProduct(
  lines: readonly SheetLine[],
): Map<string, { issued: string; returned: string; damaged: string }> {
  const out = new Map<string, { issued: string; returned: string; damaged: string }>();
  for (const l of lines) {
    const t = out.get(l.productId) ?? { issued: "0", returned: "0", damaged: "0" };
    out.set(l.productId, {
      issued: sumQuantities([t.issued, plain(l.issued)]),
      returned: sumQuantities([t.returned, plain(l.returned)]),
      damaged: sumQuantities([t.damaged, plain(l.damaged)]),
    });
  }
  return out;
}

/**
 * D68: the line that takes a product's firot and damage from the field: the last batch issued
 * (highest batch number among lines with samari), else any line of the product.
 */
export function lastBatchLine<T extends SheetLine>(
  lines: readonly T[],
  productId: string,
): T | undefined {
  const own = lines.filter((l) => l.productId === productId);
  const issued = own.filter((l) => !toDecimal(plain(l.issued)).isZero());
  const pool = issued.length ? issued : own;
  return pool.reduce<T | undefined>(
    (best, l) => (best === undefined || (l.batchSeq ?? 0) > (best.batchSeq ?? 0) ? l : best),
    undefined,
  );
}

/**
 * The batch columns of a DSR line: a stored batch (its prices; changed ones change the batch's
 * rate, D152), an automatic batch (`auto:<n>`, prices left to the engine unless entered) or none
 * (''). `kept` is the same line's prices before this save.
 */
export async function dsrLineBatch(
  tx: Tx,
  ctx: AppContext,
  companyId: string,
  canSeeCost: boolean,
  line: {
    productId: string;
    batchKey: string;
    costPrice?: string | undefined;
    salePrice?: string | undefined;
  },
  index: number,
  date: string,
  kept?: BatchRate | null,
): Promise<{
  batchKey: string;
  batchSeq: number | null;
  costPrice: string | null;
  salePrice: string | null;
}> {
  if (line.batchKey === "") {
    return { batchKey: "", batchSeq: null, costPrice: null, salePrice: null };
  }
  const auto = AUTO_KEY.exec(line.batchKey);
  if (auto) {
    return {
      batchKey: line.batchKey,
      batchSeq: Number(auto[1]),
      costPrice: canSeeCost ? (line.costPrice ?? null) : null,
      salePrice: line.salePrice ?? null,
    };
  }
  const batch = await batchOf(
    tx,
    companyId,
    line.productId,
    line.batchKey,
    `lines.${index}.batchKey`,
    date,
  );
  const used = await batchForPrices(
    tx,
    ctx,
    batch,
    { costPrice: canSeeCost ? line.costPrice : undefined, salePrice: line.salePrice },
    date,
    `lines.${index}.salePrice`,
    kept,
  );
  return {
    batchKey: used.batch.id,
    batchSeq: used.batch.seq,
    costPrice: used.costPrice,
    salePrice: used.salePrice,
  };
}

/** Paid / free / total pieces still due from the company per batch (D118). */
export async function batchDueDetail(
  db: Db,
  companyId: string,
  to: string,
  productIds?: readonly string[],
): Promise<Map<string, BatchDueParts>> {
  const product = productIds ? { productId: { in: [...productIds] } } : {};
  const [entries, opening, changes] = await Promise.all([
    db.stockEntry.findMany({
      where: {
        companyId,
        status: "posted",
        kind: { in: ["order", "receipt"] },
        date: { lte: toDbDate(to) },
        batchId: { not: null },
      },
      select: { kind: true, pieces: true, freePieces: true, batchId: true },
    }),
    db.productBatch.findMany({
      where: { companyId, source: "opening", ...product },
      select: { id: true, productId: true },
    }),
    rateChanges(db, companyId, to),
  ]);
  const moves: BatchDueMove[] = [];
  if (opening.length) {
    const lines = await db.openingStockLine.findMany({
      where: { session: { companyId }, productId: { in: opening.map((b) => b.productId) } },
      select: { productId: true, dueFromCompany: true },
    });
    const due = new Map(lines.map((l) => [l.productId, plain(l.dueFromCompany) ?? "0"]));
    for (const b of opening) {
      moves.push({ batchId: b.id, orderedPaid: due.get(b.productId) ?? "0" });
    }
  }
  for (const e of entries) {
    if (!e.batchId) continue;
    if (e.kind === "receipt") {
      const free = plain(e.freePieces) ?? "0";
      // D118: explicit free on the receipt; legacy rows (free 0) keep a combined total.
      if (toDecimal(free).gt(0)) {
        moves.push({
          batchId: e.batchId,
          receivedPaid: plain(e.pieces),
          receivedFree: free,
        });
      } else {
        moves.push({ batchId: e.batchId, receivedCombined: plain(e.pieces) });
      }
    } else {
      moves.push({
        batchId: e.batchId,
        orderedPaid: plain(e.pieces),
        orderedFree: plain(e.freePieces) ?? "0",
      });
    }
  }
  // D152: what is still due on a batch whose rate changed is due on the batch that replaced it.
  return transferBatchDue(
    batchDueParts(moves),
    changes.map((c) => ({ fromBatchId: c.fromKey, toBatchId: c.key })),
  );
}

/**
 * D170: when each batch's goods were ordered, for documents dated up to a day: its posted orders
 * (and those of the batches a rate change replaced, D152) and whether the opening left goods due
 * in it. With `batchIds`, only those batches and the ones they replaced are read.
 */
export async function batchOrigins(
  db: Db,
  companyId: string,
  batchIds?: readonly string[],
): Promise<(batchId: string, to: string) => BatchOrigin> {
  if (batchIds?.length === 0) return () => ({ orderDates: [], openingDue: false });
  const linked = await db.productBatch.findMany({
    where: { companyId, OR: [{ source: "opening" }, { replacesBatchId: { not: null } }] },
    select: { id: true, productId: true, source: true, replacesBatchId: true },
  });
  const replaced = new Map(linked.map((b) => [b.id, b.replacesBatchId]));
  /** The batch and every batch it replaced, newest first. */
  const chainOf = (id: string): string[] => {
    const chain: string[] = [];
    for (let at: string | null = id; at !== null && !chain.includes(at);) {
      chain.push(at);
      at = replaced.get(at) ?? null;
    }
    return chain;
  };
  const [orders, openingLines] = await Promise.all([
    db.stockEntry.findMany({
      where: {
        companyId,
        kind: "order",
        status: "posted",
        batchId: batchIds ? { in: [...new Set(batchIds.flatMap(chainOf))] } : { not: null },
      },
      select: { batchId: true, date: true },
    }),
    db.openingStockLine.findMany({
      where: { session: { companyId }, dueFromCompany: { gt: 0 } },
      select: { productId: true },
    }),
  ]);
  const dates = new Map<string, Set<string>>();
  for (const o of orders) {
    if (!o.batchId) continue;
    const own = dates.get(o.batchId) ?? new Set<string>();
    dates.set(o.batchId, own.add(fromDbDate(o.date)));
  }
  const dueProducts = new Set(openingLines.map((l) => l.productId));
  const openingDue = new Set(
    linked.flatMap((b) => (b.source === "opening" && dueProducts.has(b.productId) ? [b.id] : [])),
  );
  return (batchId, to) => {
    const chain = chainOf(batchId);
    const all = new Set(chain.flatMap((id) => [...(dates.get(id) ?? [])]));
    return {
      orderDates: [...all].filter((d) => d <= to).sort(),
      openingDue: chain.some((id) => openingDue.has(id)),
    };
  };
}

export type RateChangeRow = {
  /** The new batch. */
  key: string;
  seq: number;
  productId: string;
  /** The archived batch it replaced. */
  fromKey: string;
  date: string;
  costPrice: string;
  salePrice: string;
};

/**
 * D152: the company's batch rate changes in force by `to` (and from `from` when given), in the
 * order they happened.
 */
export async function rateChanges(
  db: Db,
  companyId: string,
  to: string,
  from?: string,
): Promise<RateChangeRow[]> {
  const rows = await db.productBatch.findMany({
    where: {
      companyId,
      replacesBatchId: { not: null },
      effectiveFrom: { lte: toDbDate(to), ...(from ? { gte: toDbDate(from) } : {}) },
    },
    select: {
      id: true,
      seq: true,
      productId: true,
      replacesBatchId: true,
      effectiveFrom: true,
      costPrice: true,
      salePrice: true,
    },
    orderBy: [{ effectiveFrom: "asc" }, { productId: "asc" }, { seq: "asc" }],
  });
  return rows.flatMap((r) =>
    r.replacesBatchId && r.effectiveFrom
      ? [
          {
            key: r.id,
            seq: r.seq,
            productId: r.productId,
            fromKey: r.replacesBatchId,
            date: fromDbDate(r.effectiveFrom),
            costPrice: plain(r.costPrice),
            salePrice: plain(r.salePrice),
          },
        ]
      : [],
  );
}

/**
 * D152: resolves a named batch key to the batch holding its goods at the end of each day: an
 * archived batch hands over to its replacement from its archive day on (the stock guards compare
 * end-of-day balances).
 */
export async function batchSuccessors(
  db: Db,
  companyId: string,
): Promise<(key: string, date: string) => string> {
  const rows = await db.productBatch.findMany({
    where: { companyId, replacesBatchId: { not: null } },
    select: { id: true, replacesBatchId: true, effectiveFrom: true },
  });
  const next = new Map(
    rows.flatMap((r) =>
      r.replacesBatchId && r.effectiveFrom
        ? [[r.replacesBatchId, { key: r.id, from: fromDbDate(r.effectiveFrom) }] as const]
        : [],
    ),
  );
  return (key, date) => {
    let current = key;
    for (let hops = 0; hops < 1000; hops++) {
      const step = next.get(current);
      if (!step || step.from > date) break;
      current = step.key;
    }
    return current;
  };
}

/** Pieces still due from the company per batch (paid + free). */
export async function batchDue(
  db: Db,
  companyId: string,
  to: string,
  productIds?: readonly string[],
): Promise<Map<string, string>> {
  const detail = await batchDueDetail(db, companyId, to, productIds);
  return new Map([...detail].map(([id, parts]) => [id, parts.undelivered]));
}

/** A receipt may not bring more paid or free pieces into a batch than are still due on it. */
export async function ensureBatchDue(
  tx: Tx,
  companyId: string,
  date: string,
  lines: readonly {
    batchId: string;
    productId: string;
    pieces: string;
    freePieces: string;
    index: number;
  }[],
): Promise<void> {
  if (lines.length === 0) return;
  const due = await batchDueDetail(
    tx,
    companyId,
    date,
    lines.map((l) => l.productId),
  );
  const takenPaid = new Map<string, ReturnType<typeof toDecimal>>();
  const takenFree = new Map<string, ReturnType<typeof toDecimal>>();
  const takenCombined = new Map<string, ReturnType<typeof toDecimal>>();
  for (const line of lines) {
    const parts = due.get(line.batchId) ?? {
      undelivered: "0",
      undeliveredPaid: "0",
      undeliveredFree: "0",
    };
    // Explicit free on the line → paid and free caps separately; otherwise one combined take
    // may cover paid + free (legacy / “receive all remaining” posts).
    if (toDecimal(line.freePieces).gt(0)) {
      const paid = (takenPaid.get(line.batchId) ?? toDecimal("0")).add(line.pieces);
      const free = (takenFree.get(line.batchId) ?? toDecimal("0")).add(line.freePieces);
      takenPaid.set(line.batchId, paid);
      takenFree.set(line.batchId, free);
      if (paid.gt(toDecimal(parts.undeliveredPaid))) {
        throw invalid(`lines.${line.index}.pieces`, "validation.daily.batchOverDue");
      }
      if (free.gt(toDecimal(parts.undeliveredFree))) {
        throw invalid(`lines.${line.index}.freePieces`, "validation.daily.batchOverDue");
      }
    } else {
      const total = (takenCombined.get(line.batchId) ?? toDecimal("0")).add(line.pieces);
      takenCombined.set(line.batchId, total);
      if (total.gt(toDecimal(parts.undelivered))) {
        throw invalid(`lines.${line.index}.pieces`, "validation.daily.batchOverDue");
      }
    }
  }
}
/**
 * An order may be reversed only while none of its pieces were received: reversing it must not
 * leave a batch with more received than ordered.
 */
export async function ensureOrderReversible(
  tx: Tx,
  companyId: string,
  entry: { productId: string; batchId: string | null },
): Promise<void> {
  if (entry.batchId === null) return;
  const due = await batchDue(tx, companyId, "9999-12-31", [entry.productId]);
  if (toDecimal(due.get(entry.batchId) ?? "0").isNegative()) {
    throw invalid("", "validation.daily.batchReceived");
  }
}

/** The opening stock line of each product becomes its `opening` batch at the line's prices. */
export async function syncOpeningBatches(
  tx: Tx,
  owner: { tenantId: string; companyId: string },
): Promise<void> {
  const [lines, existing] = await Promise.all([
    tx.openingStockLine.findMany({
      where: { session: { companyId: owner.companyId } },
      select: {
        productId: true,
        pieces: true,
        dueFromCompany: true,
        unitCost: true,
        salePrice: true,
      },
    }),
    tx.productBatch.findMany({
      where: { companyId: owner.companyId, source: "opening" },
      select: { id: true, productId: true },
    }),
  ]);
  const byProduct = new Map(existing.map((b) => [b.productId, b.id]));
  for (const line of lines) {
    const held = [line.pieces, line.dueFromCompany].some(
      (v) => v !== null && !toDecimal(plain(v)).isZero(),
    );
    if (!held) continue;
    const prices = {
      costPrice: plain(line.unitCost) ?? "0",
      salePrice: plain(line.salePrice) ?? "0",
    };
    const id = byProduct.get(line.productId);
    if (id) {
      await tx.productBatch.update({ where: { id }, data: prices });
    } else {
      await tx.productBatch.create({
        data: {
          ...owner,
          productId: line.productId,
          seq: await nextSeq(tx, line.productId),
          source: "opening",
          ...prices,
        },
      });
    }
  }
}

/** The opening batch (key and number) of each product, for the engine's opening. */
export async function openingBatches(
  db: Db,
  companyId: string,
): Promise<Map<string, { key: string; seq: number }>> {
  const rows = await db.productBatch.findMany({
    where: { companyId, source: "opening" },
    select: { id: true, productId: true, seq: true },
  });
  return new Map(rows.map((b) => [b.productId, { key: b.id, seq: b.seq }]));
}

/**
 * D68: each product's batches worth choosing on `date`: still due from the company, in stock
 * (`inStock` = engine batch keys with pieces), and the latest one.
 */
export async function productLots(
  db: Db,
  companyId: string,
  date: string,
  inStock: ReadonlySet<string>,
  canSeeCost: boolean,
): Promise<Map<string, ProductLot[]>> {
  const dbDate = toDbDate(date);
  const [batches, due, originOf] = await Promise.all([
    // D152: not a batch archived on or before `date`, nor one a later rate change starts.
    db.productBatch.findMany({
      where: {
        companyId,
        AND: [
          { OR: [{ archivedOn: null }, { archivedOn: { gt: dbDate } }] },
          { OR: [{ effectiveFrom: null }, { effectiveFrom: { lte: dbDate } }] },
        ],
      },
      select: batchSelect,
      orderBy: [{ productId: "asc" }, { seq: "asc" }],
    }),
    batchDueDetail(db, companyId, date),
    batchOrigins(db, companyId),
  ]);
  const latest = new Map<string, number>();
  for (const b of batches) latest.set(b.productId, b.seq);
  const out = new Map<string, ProductLot[]>();
  for (const raw of batches) {
    const b = toRow(raw);
    const parts = due.get(b.id) ?? {
      undelivered: "0",
      undeliveredPaid: "0",
      undeliveredFree: "0",
    };
    const keep =
      toDecimal(parts.undelivered).gt(0) || inStock.has(b.id) || latest.get(b.productId) === b.seq;
    if (!keep) continue;
    const list = out.get(b.productId) ?? [];
    list.push({
      id: b.id,
      seq: b.seq,
      source: b.source === "opening" ? "opening" : "order",
      costPrice: canSeeCost ? b.costPrice : null,
      salePrice: b.salePrice,
      undelivered: parts.undelivered,
      undeliveredPaid: parts.undeliveredPaid,
      undeliveredFree: parts.undeliveredFree,
      origin: originOf(b.id, date),
    });
    out.set(b.productId, list);
  }
  return out;
}
