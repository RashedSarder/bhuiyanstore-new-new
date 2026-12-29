import { bootstrapSuperAdmin, type Actor } from "@bsd/auth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany } from "./companies";
import type { AppContext } from "./context";
import {
  correctMoneyEntry,
  correctOrderPayment,
  getDayView,
  postMoneyEntry,
  postStockEntries,
  reverseMoneyEntry,
  reverseStockEntry,
} from "./daily";
import { AppError } from "./errors";
import { listHistoryStockDateSummaries } from "./history";
import { closeMonth } from "./month";
import { getOrderFunding, setOrderFunding } from "./order-funding";
import { createProduct } from "./products";
import { contextFor, resetTestSchema, saveWholeOpening, testDatabase } from "./test-support";

process.env.BETTER_AUTH_SECRET ??= "integration-test-secret-integration-test-secret";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";

/**
 * D171 order fund amounts. Hand-worked: 2026-08-02 a 1,00,000 order all from মোট জমা; 2026-09-05
 * incentive 30,000 is received (after the order). 2026-09-06 20,000 of the August order moves to
 * incentive: incentive 10,000 left, the company balance unchanged.
 */

const { db, schema } = testDatabase();
const theme = { primary: "#0F766E", primaryForeground: "#FFFFFF" };

let ctx: AppContext;
let company = "";
const products: string[] = [];
let first = "";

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

const balances = async (date: string) => {
  const c = must((await getDayView(ctx, company, date)).company);
  return [c.balance, c.damageBalance, c.incentiveBalance].map(Number);
};

/** Orders `cartons` of each product at 1,000 a carton; returns the new lines' ids. */
async function placeOrder(
  date: string,
  cartons: number[],
  funds: { damage?: string; incentive?: string } = {},
) {
  const seen = new Set((await db.stockEntry.findMany({ select: { id: true } })).map((r) => r.id));
  const rows = await postStockEntries(ctx, company, {
    date,
    lines: cartons.map((count, index) => ({
      kind: "order" as const,
      productId: must(products[index]),
      pieces: String(count * 10),
      cartonRate: "1000",
      salePrice: "120",
    })),
    funds,
  });
  return rows.filter((r) => !seen.has(r.id)).map((r) => r.id);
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
    await createCompany(ctx, { name: "Fund Co", theme, modules: ["sales"], starterData: false })
  ).company.id;
  for (const sku of ["A", "B"]) {
    const product = await createProduct(ctx, company, {
      sku,
      name: `Product ${sku}`,
      aliases: [],
      baseUnit: "piece",
      piecesPerCarton: "10",
      status: "active",
    });
    products.push(product.id);
  }
  await saveWholeOpening(ctx, company, {
    cutoffDate: "2026-08-01",
    stock: products.map((productId) => ({
      productId,
      pieces: "0",
      unitCost: "100",
      salePrice: "120",
      dueFromCompany: "0",
      note: "",
    })),
    balances: [],
  });
  await postMoneyEntry(ctx, company, {
    date: "2026-08-01",
    kind: "supplierDeposit",
    amount: "150000",
  });
  first = must((await placeOrder("2026-08-02", [100]))[0]);
  await postMoneyEntry(ctx, company, {
    date: "2026-09-05",
    kind: "companyIncentive",
    amount: "30000",
  });
  await postMoneyEntry(ctx, company, {
    date: "2026-09-05",
    kind: "companyIncentiveReceipt",
    amount: "30000",
  });
});

afterAll(async () => {
  await db.$disconnect();
});

describe("D171: order fund amounts", () => {
  it("moves part of a posted নগদ order to incentive, even with its month closed", async () => {
    await closeMonth(ctx, company, "2026-08");
    expect(await balances("2026-09-06")).toEqual([80000, 0, 30000]);
    expect(await getOrderFunding(ctx, company, first)).toMatchObject({
      orderDate: "2026-08-02",
      bill: "100000.00",
      deposit: "100000.00",
      available: { damage: "0.00", incentive: "30000.00" },
    });
    const set = (date: string, incentive: string, damage = "0") =>
      setOrderFunding(ctx, company, first, { date, damage, incentive });
    await expectField(
      set("2026-09-04", "20000"),
      "funds",
      "validation.orderFund.incentiveShort", // not received yet on that day
    );
    await expectField(set("2026-09-06", "0", "1"), "funds", "validation.orderFund.damageShort");
    await expectField(set("2026-09-06", "0"), "funds", "validation.orderFund.unchanged");
    expect(await set("2026-09-06", "20000")).toMatchObject({
      incentive: "20000.00",
      deposit: "80000.00",
      minDate: "2026-09-06",
      available: { incentive: "10000.00" },
    });
    expect(await balances("2026-09-05")).toEqual([80000, 0, 30000]);
    expect(await balances("2026-09-06")).toEqual([80000, 0, 10000]);
    await expectField(set("2026-09-05", "0"), "date", "validation.orderFund.dateTooEarly");
    expect(await set("2026-09-07", "15000")).toMatchObject({ incentive: "15000.00" });
    expect(await balances("2026-09-07")).toEqual([80000, 0, 15000]);
  });

  it("takes the typed amount on a new order over its lines and refuses too much", async () => {
    await expectField(
      placeOrder("2026-09-08", [5, 5], { incentive: "15000.01" }),
      "funds",
      "validation.orderFund.overBill",
    );
    await expectField(
      placeOrder("2026-09-08", [10, 10], { incentive: "15000.01" }),
      "funds",
      "validation.orderFund.incentiveShort",
    );
    // A backdated order may not take what the September changes already used.
    await expectField(
      placeOrder("2026-09-05", [20], { incentive: "15001" }),
      "funds",
      "validation.orderFund.incentiveShort",
    );
    const ids = await placeOrder("2026-09-08", [5, 5], { incentive: "7000" });
    expect(await balances("2026-09-08")).toEqual([70000, 0, 8000]);
    expect(await getOrderFunding(ctx, company, must(ids[1]))).toMatchObject({
      bill: "10000.00",
      incentive: "7000.00",
      deposit: "3000.00",
    });
    // Saving নগদ again keeps the split; the date card lists the order.
    await correctOrderPayment(ctx, company, must(ids[0]), { paymentMethod: "cash" });
    expect(await balances("2026-09-08")).toEqual([70000, 0, 8000]);
    const cards = await listHistoryStockDateSummaries(ctx, company, "orders", {});
    expect(cards.items.find((c) => c.date === "2026-09-08")?.cashEntryIds).toHaveLength(1);

    // Give 5,000 back; then the line that carries the split may not go before the order's others.
    await setOrderFunding(ctx, company, must(ids[0]), {
      date: "2026-09-09",
      damage: "0",
      incentive: "2000",
    });
    expect(await balances("2026-09-09")).toEqual([70000, 0, 13000]);
    const funded = await db.stockEntry.findMany({
      where: { id: { in: ids } },
      orderBy: { fundIncentive: "desc" },
    });
    await expectField(
      reverseStockEntry(ctx, company, must(funded[0]).id),
      "",
      "validation.orderFund.reverseBlocked",
    );
    const check = await db.companyCheck.create({
      data: { tenantId: ctx.actor.tenantId, companyId: company, bankName: "B", checkNumber: "1" },
    });
    await correctOrderPayment(ctx, company, must(ids[0]), {
      paymentMethod: "check",
      companyCheckId: check.id,
    });
    expect(await balances("2026-09-09")).toEqual([80000, 0, 15000]);
    await expectField(
      getOrderFunding(ctx, company, must(ids[0])),
      "",
      "validation.orderFund.cashOnly",
    );
  });

  // Incentive now: 30,000 received 09-05, 15,000 of it in the August order (lowest day 10,000).
  it("keeps received money that orders used from being deleted or lowered", async () => {
    const used = "validation.orderFund.moneyUsed";
    const receipt = must(
      await db.moneyEntry.findFirst({
        where: { kind: "companyIncentiveReceipt", status: "posted" },
      }),
    ).id;
    const lower = (id: string, amount: string) =>
      correctMoneyEntry(ctx, company, id, {
        date: "2026-09-05",
        kind: "companyIncentiveReceipt",
        amount,
      });
    await expectField(reverseMoneyEntry(ctx, company, receipt), "", used);
    await expectField(lower(receipt, "19999"), "amount", used);
    expect(await balances("2026-09-09")).toEqual([80000, 0, 15000]);
    const lowered = await lower(receipt, "20000");
    expect(await balances("2026-09-06")).toEqual([70000, 0, 0]);
    await expectField(reverseMoneyEntry(ctx, company, lowered.id), "", used);

    // Other money in the part covers the orders: an unused receipt can still go.
    const spare = await postMoneyEntry(ctx, company, {
      date: "2026-09-05",
      kind: "companyIncentiveReceipt",
      amount: "5000",
    });
    await reverseMoneyEntry(ctx, company, spare.id);
    expect(await balances("2026-09-06")).toEqual([70000, 0, 0]);
  });
});
