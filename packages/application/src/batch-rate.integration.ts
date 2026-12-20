import { bootstrapSuperAdmin, type Actor } from "@bsd/auth";
import { todayBusinessDate } from "@bsd/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { changeBatchRateToday, getBatchHistory } from "./batch-history";
import { createCompany } from "./companies";
import { staffRoles } from "./configuration";
import type { AppContext } from "./context";
import { getDayView, postDsrDay, postStockEntries, saveDsrDay } from "./daily";
import { AppError } from "./errors";
import { listHistoryStockEntries } from "./history";
import { createProduct } from "./products";
import { createStaff } from "./staff";
import { contextFor, resetTestSchema, saveWholeOpening, testDatabase } from "./test-support";

process.env.BETTER_AUTH_SECRET ??= "integration-test-secret-integration-test-secret";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";

/**
 * D152 batch rate change. Hand-worked numbers: opening 100 pieces at cost 10 / sale 12 (batch 1).
 * 2026-08-02 Rana sells 10 from batch 1. 2026-08-03 Karim's posted sheet sells 5 from batch 1 at
 * 12; then Rana's sheet sells 4 at an edited sale price of 15: batch 1 is archived on 08-03 and
 * batch 2 (10 / 15) opens; at the end of 08-03 the rest of batch 1 (100 − 10 − 5 − 4 = 81) is in
 * batch 2. 2026-08-04 Rana sells 6 from batch 2 at 15 (75 left). 2026-08-05 an order of 48 at
 * carton 240 (10 a piece) and sale 15 joins batch 2. Today the Super Admin changes batch 2 to
 * 11 / 16 on গুদামের মজুদ: batch 3 takes the 75 pieces and the 48 still due.
 */

const { db, schema } = testDatabase();
const theme = { primary: "#0F766E", primaryForeground: "#FFFFFF" };

let ctx: AppContext;
let company = "";
let alpha = "";
let rana = "";
let karim = "";
const batch = { one: "", two: "", three: "" };

function must<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error("expected a value");
  return value;
}

async function expectField(promise: Promise<unknown>, path: string, code: string) {
  await expect(promise).rejects.toSatisfy(
    (e) =>
      e instanceof AppError &&
      e.code === "VALIDATION_FAILED" &&
      e.fieldErrors?.[0]?.path === path &&
      e.fieldErrors?.[0]?.code === code,
  );
}

async function row(date: string) {
  return must((await getDayView(ctx, company, date)).products.find((p) => p.productId === alpha));
}

type Line = { batchKey: string; issued: string; salePrice?: string };

async function sheet(date: string, staffId: string, lines: Line[], version = 0) {
  return saveDsrDay(ctx, company, {
    date,
    staffId,
    version,
    marketDueNew: "0",
    marketDueCollected: "0",
    lines: lines.map((l) => ({
      productId: alpha,
      dsrStaffId: staffId,
      returned: "0",
      damaged: "0",
      ...l,
    })),
  });
}

async function postSheet(date: string, staffId: string, lines: Line[]) {
  const draft = await sheet(date, staffId, lines);
  return postDsrDay(ctx, company, draft.id, { version: draft.version });
}

beforeAll(async () => {
  await resetTestSchema(db, schema);
  const boot = await bootstrapSuperAdmin(db, {
    tenantName: "Test Distributor",
    adminEmail: "admin@example.test",
    adminName: "Admin",
    adminPassword: "one-time-Password-123",
  });
  const admin: Actor = { userId: boot.adminId, tenantId: boot.tenantId, isSuperAdmin: true };
  ctx = contextFor(db, admin);
  company = (
    await createCompany(ctx, { name: "Rate Co", theme, modules: ["sales"], starterData: false })
  ).company.id;
  alpha = (
    await createProduct(ctx, company, {
      sku: "A250",
      name: "Alpha 250ml",
      aliases: [],
      baseUnit: "piece",
      piecesPerCarton: "24",
      status: "active",
    })
  ).id;
  const dsrRole = must((await staffRoles.list(ctx)).find((r) => r.kind === "dsr")).id;
  const dsr = async (name: string) =>
    (
      await createStaff(ctx, company, {
        name,
        employer: "distributor",
        status: "active",
        companyId: company,
        assignment: { roleId: dsrRole, from: "2026-01-01", to: null },
      })
    ).id;
  rana = await dsr("Rana");
  karim = await dsr("Karim");
  await saveWholeOpening(ctx, company, {
    cutoffDate: "2026-08-01",
    stock: [
      {
        productId: alpha,
        pieces: "100",
        unitCost: "10",
        salePrice: "12",
        dueFromCompany: "0",
        note: "",
      },
    ],
    balances: [],
  });
  batch.one = must(await db.productBatch.findFirst({ where: { productId: alpha } })).id;
});

afterAll(async () => {
  await db.$disconnect();
});

describe("D152: a changed rate opens the next batch", () => {
  it("an edited sale price on the sheet archives the batch; earlier sales keep the old rate", async () => {
    await postSheet("2026-08-02", rana, [{ batchKey: batch.one, issued: "10" }]);
    await postSheet("2026-08-03", karim, [{ batchKey: batch.one, issued: "5" }]);
    const draft = await sheet("2026-08-03", rana, [
      { batchKey: batch.one, issued: "4", salePrice: "15" },
    ]);
    const two = must(draft.lines[0]);
    expect([two.batchSeq, two.salePrice, two.costPrice]).toEqual([2, "15", "10"]);
    batch.two = two.batchKey;
    await postDsrDay(ctx, company, draft.id, { version: draft.version });

    const old = await db.productBatch.findUniqueOrThrow({ where: { id: batch.one } });
    expect([old.salePrice.toString(), old.archivedOn?.toISOString().slice(0, 10)]).toEqual([
      "12",
      "2026-08-03",
    ]);
    const day = await row("2026-08-03");
    // Karim 5 × 12 at the old rate, Rana 4 × 15 at the new one; cost 9 × 10.
    expect([day.issued, day.sales, day.cost]).toEqual(["9", "120", "90"]);
    expect(day.batches.map((b) => [b.seq, b.costPrice, b.salePrice, b.quantity])).toEqual([
      [2, "10", "15", "81"],
    ]);
    // The day before is unchanged.
    expect((await row("2026-08-02")).sales).toBe("120");
  });

  it("the next day offers only the new batch, at the new rate", async () => {
    const view = await row("2026-08-04");
    expect(view.lots.map((l) => [l.seq, l.salePrice])).toEqual([[2, "15"]]);
    const posted = await postSheet("2026-08-04", rana, [{ batchKey: batch.two, issued: "6" }]);
    expect(posted.lines.map((l) => [l.batchSeq, l.salePrice])).toEqual([[2, "15"]]);
    expect((await row("2026-08-04")).sales).toBe("90");
  });

  it("refuses a dated document on an archived batch after its archive day", async () => {
    await expectField(
      sheet("2026-08-05", karim, [{ batchKey: batch.one, issued: "1" }]),
      "lines.0.batchKey",
      "validation.batch.archived",
    );
  });

  it("refuses a rate change from a date that later documents already use", async () => {
    // Karim's posted 08-03 sheet re-priced to 16: batch 1 is archived, batch 2 is sold on 08-04.
    const posted = must(
      await db.dsrDay.findFirst({
        where: { companyId: company, staffId: karim, status: "posted" },
      }),
    );
    await expectField(
      sheet(
        "2026-08-03",
        karim,
        [{ batchKey: batch.one, issued: "5", salePrice: "16" }],
        posted.version,
      ),
      "lines.0.salePrice",
      "validation.batch.laterUse",
    );
    // Re-saving it unchanged keeps its own old rate and batch.
    const same = await sheet(
      "2026-08-03",
      karim,
      [{ batchKey: batch.one, issued: "5", salePrice: "12" }],
      posted.version,
    );
    expect(same.lines.map((l) => [l.batchSeq, l.salePrice])).toEqual([[1, "12"]]);
  });

  it("an order at the same rate joins the new batch and is due on it", async () => {
    const [entry] = await postStockEntries(ctx, company, {
      date: "2026-08-05",
      lines: [
        { kind: "order", productId: alpha, pieces: "48", cartonRate: "240", salePrice: "15" },
      ],
      prices: [],
    });
    expect(must(entry).batchId).toBe(batch.two);
  });

  it("Super Admin changes a batch's rate from today on গুদামের মজুদ", async () => {
    await expectField(
      changeBatchRateToday(ctx, company, batch.two, { costPrice: "10", salePrice: "15" }),
      "salePrice",
      "validation.batch.sameRate",
    );
    await expectField(
      changeBatchRateToday(ctx, company, batch.one, { costPrice: "11", salePrice: "16" }),
      "batchId",
      "validation.batch.archived",
    );
    // Not a Super Admin: refused (here before the permission check, as a non-member).
    const other = contextFor(db, { ...ctx.actor, isSuperAdmin: false });
    await expect(
      changeBatchRateToday(other, company, batch.two, { costPrice: "11", salePrice: "16" }),
    ).rejects.toBeInstanceOf(AppError);

    const done = await changeBatchRateToday(ctx, company, batch.two, {
      costPrice: "11",
      salePrice: "16",
    });
    const today = todayBusinessDate();
    expect([done.previousSeq, done.seq, done.effectiveFrom]).toEqual([2, 3, today]);
    batch.three = done.batchId;

    const now = await row(today);
    // 75 pieces and the 48 due moved to batch 3 at 11 / 16.
    expect(now.batches.map((b) => [b.seq, b.costPrice, b.salePrice, b.quantity])).toEqual([
      [3, "11", "16", "75"],
    ]);
    expect(now.lots.map((l) => [l.seq, l.undelivered])).toEqual([[3, "48"]]);
    // The order day still shows batch 2 with its due.
    expect((await row("2026-08-05")).lots.map((l) => [l.seq, l.undelivered])).toEqual([[2, "48"]]);
  });

  it("receives what was due on the archived batch into the new one", async () => {
    const today = todayBusinessDate();
    // On its archive day batch 2 may still be named, but nothing is due on it any more.
    await expectField(
      postStockEntries(ctx, company, {
        date: today,
        lines: [{ kind: "receipt", productId: alpha, pieces: "48", batchId: batch.two }],
        prices: [],
      }),
      "lines.0.pieces",
      "validation.daily.batchOverDue",
    );
    await postStockEntries(ctx, company, {
      date: today,
      lines: [{ kind: "receipt", productId: alpha, pieces: "48", batchId: batch.three }],
      prices: [],
    });
    const now = await row(today);
    expect(now.batches.map((b) => [b.seq, b.quantity])).toEqual([[3, "123"]]);
    // D170: batch 3 took over batch 2's due, so it shows the day batch 2 was ordered.
    const origin = { orderDates: ["2026-08-05"], openingDue: false };
    expect(now.lots.map((l) => [l.seq, l.origin])).toEqual([[3, origin]]);
    const history = await listHistoryStockEntries(ctx, company, "stock", { date: today });
    expect(history.items.map((i) => [i.batchSeq, i.batchOrigin, i.amount])).toEqual([
      [3, origin, "528.00"],
    ]);
  });

  it("the batch history lists every batch with its rate and status", async () => {
    const history = await getBatchHistory(ctx, company, alpha, { page: 1, pageSize: 10 });
    expect(history.activeCount).toBe(1);
    expect(
      history.batches.map((b) => [
        b.seq,
        b.source,
        b.costPrice,
        b.salePrice,
        b.status,
        b.inactiveReason,
        b.replacedBySeq,
        b.archivedOn,
        b.stock,
        b.sold,
      ]),
    ).toEqual([
      [3, "rateChange", "11", "16", "active", null, null, null, "123", "0"],
      [2, "rateChange", "10", "15", "inactive", "rateChanged", 3, todayBusinessDate(), "0", "10"],
      [1, "opening", "10", "12", "inactive", "rateChanged", 2, "2026-08-03", "0", "15"],
    ]);
    const second = await getBatchHistory(ctx, company, alpha, { page: 2, pageSize: 2 });
    expect([second.total, second.batches.map((b) => b.seq)]).toEqual([3, [1]]);
  });
});
