import { bootstrapSuperAdmin, type Actor } from "@bsd/auth";
import { todayBusinessDate } from "@bsd/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCompany } from "./companies";
import { staffRoles } from "./configuration";
import type { AppContext } from "./context";
import { getDashboardSummary, postDsrDay, postStockEntries, saveDsrDay } from "./daily";
import { toDbDate } from "./dates";
import { AppError } from "./errors";
import { getDsrSrMonth, getDsrSrRange, getMonthCompare } from "./history-reports";
import { createOrderTarget, listOrderTargets, updateOrderTarget } from "./order-targets";
import { createProduct } from "./products";
import { createStaff } from "./staff";
import { contextFor, resetTestSchema, saveWholeOpening, testDatabase } from "./test-support";

process.env.BETTER_AUTH_SECRET ??= "integration-test-secret-integration-test-secret";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";

/**
 * D156 order targets end on their end date; D157 History → ডিএসআর শিট by SR × product.
 * Hand-worked numbers: opening 200 pieces of Alpha (24 a carton) at cost 10 / sale 12, cutoff
 * 2026-08-01. Orders of 24 pieces at carton 240 (= 240 taka) on 08-02 and today, 48 pieces
 * (= 480) on 08-06. Sheets: 08-02 Rana 10 issued / 2 returned, 08-03 Rana 5, 08-03 Karim 4.
 */

const { db, schema } = testDatabase();
const theme = { primary: "#0F766E", primaryForeground: "#FFFFFF" };

let ctx: AppContext;
let company = "";
let alpha = "";
let rana = "";
let karim = "";
let batchOne = "";
let endedId = "";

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

async function postSheet(date: string, staffId: string, issued: string, returned = "0") {
  const draft = await saveDsrDay(ctx, company, {
    date,
    staffId,
    version: 0,
    marketDueNew: "0",
    marketDueCollected: "0",
    lines: [
      {
        productId: alpha,
        dsrStaffId: staffId,
        batchKey: batchOne,
        issued,
        returned,
        damaged: "0",
      },
    ],
  });
  return postDsrDay(ctx, company, draft.id, { version: draft.version });
}

async function order(date: string, pieces: string) {
  await postStockEntries(ctx, company, {
    date,
    lines: [{ kind: "order", productId: alpha, pieces, cartonRate: "240", salePrice: "12" }],
    prices: [],
  });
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
    await createCompany(ctx, { name: "Target Co", theme, modules: ["sales"], starterData: false })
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
        pieces: "200",
        unitCost: "10",
        salePrice: "12",
        dueFromCompany: "0",
        note: "",
      },
    ],
    balances: [],
  });
  batchOne = must(await db.productBatch.findFirst({ where: { productId: alpha } })).id;
  await postSheet("2026-08-02", rana, "10", "2");
  await postSheet("2026-08-03", rana, "5");
  await postSheet("2026-08-03", karim, "4");
  await order("2026-08-02", "24");
  await order("2026-08-06", "48");
  await order(todayBusinessDate(), "24");
  // A target whose window (08-01 – 08-04) has already ended. The API no longer takes a past end
  // date, so it is stored as an older target would be; it was pinned to the dashboard.
  const tenantId = must(await db.company.findUnique({ where: { id: company } })).tenantId;
  endedId = (
    await db.orderTarget.create({
      data: {
        tenantId,
        companyId: company,
        kind: "overall",
        amount: "1000",
        startDate: toDbDate("2026-08-01"),
        endDate: toDbDate("2026-08-04"),
        showOnDashboard: true,
        status: "active",
      },
    })
  ).id;
});

afterAll(async () => {
  await db.$disconnect();
});

describe("D156: a target ends on its end date", () => {
  it("counts only orders inside its own window, even after it ends", async () => {
    const ended = await listOrderTargets(ctx, company, { ended: true });
    const target = must(ended.items.find((t) => t.id === endedId));
    // Only 08-02's 240; 08-06 and today are after the end date.
    expect(target.progress.ordered).toBe("240.00");
    expect(target.progress.remaining).toBe("760.00");
    expect([target.progress.status, target.progress.daysLeft]).toEqual(["overdue", 0]);
  });

  it("leaves Setup, the dashboard and the pin count once ended", async () => {
    const live = await listOrderTargets(ctx, company);
    expect(live.items.map((t) => t.id)).not.toContain(endedId);
    expect(live.dashboardPinned).toBe(0);
    const pinned = await listOrderTargets(ctx, company, { dashboardOnly: true });
    expect(pinned.items).toEqual([]);
  });

  it("a live target counts every order from its start through today", async () => {
    const target = await createOrderTarget(ctx, company, {
      kind: "overall",
      productIds: [],
      amount: "2000",
      quantityCartons: null,
      startDate: "2026-08-01",
      endDate: todayBusinessDate(),
      showOnDashboard: true,
    });
    expect(target.progress.ordered).toBe("960.00");
    const live = await listOrderTargets(ctx, company);
    expect(live.items.map((t) => t.id)).toEqual([target.id]);
    expect(live.dashboardPinned).toBe(1);
    const ended = await listOrderTargets(ctx, company, { ended: true });
    expect(ended.items.map((t) => t.id)).toEqual([endedId]);
  });

  it("refuses a past end date and editing an ended target", async () => {
    const input = {
      kind: "overall",
      productIds: [],
      amount: "500",
      quantityCartons: null,
      startDate: "2026-08-01",
      endDate: "2026-08-04",
      showOnDashboard: false,
    };
    await expectField(
      createOrderTarget(ctx, company, input),
      "endDate",
      "validation.target.endPast",
    );
    await expectField(
      updateOrderTarget(ctx, company, endedId, { ...input, endDate: todayBusinessDate() }),
      "id",
      "validation.target.ended",
    );
  });
});

describe("D157: History → ডিএসআর শিট by SR and product", () => {
  it("adds the month's posted sheets per SR × product in pieces and taka", async () => {
    const august = await getDsrSrMonth(ctx, company, "2026-08");
    expect(august.srs.map((s) => s.srName)).toEqual(["Karim", "Rana"]);
    const ranaRow = must(august.srs.find((s) => s.srId === rana));
    expect(ranaRow.products).toHaveLength(1);
    expect(must(ranaRow.products[0])).toMatchObject({
      productId: alpha,
      sku: "A250",
      piecesPerCarton: "24",
      issued: "15",
      returned: "2",
      delivered: "13",
      damaged: "0",
      issuedValue: "180.00",
      returnValue: "24.00",
      totalSales: "156.00",
      damageSaleValue: "0.00",
      commission: "0.00",
      // 13 delivered × (12 − 10)
      salesProfit: "26.00",
    });
    expect(ranaRow.totals).toMatchObject({ totalSales: "156.00", salesProfit: "26.00" });
    const karimRow = must(august.srs.find((s) => s.srId === karim));
    expect(karimRow.totals).toMatchObject({ issuedValue: "48.00", salesProfit: "8.00" });
  });

  it("a month without sheets, or a future month, is empty", async () => {
    expect((await getDsrSrMonth(ctx, company, "2026-07")).srs).toEqual([]);
    const next = Number(todayBusinessDate().slice(0, 4)) + 1;
    expect((await getDsrSrMonth(ctx, company, `${next}-01`)).srs).toEqual([]);
  });
});

describe("D160: dashboard এসআর অনুযায়ী → 👁 product table for the dashboard range", () => {
  it("covers only the range and matches the dashboard SR row", async () => {
    const range = { from: "2026-08-03", to: "2026-08-03" };
    const day = await getDsrSrRange(ctx, company, range);
    expect(day).toMatchObject(range);
    const ranaRow = must(day.srs.find((s) => s.srId === rana));
    // Only the 5 pieces of 08-03; 08-02 (10 issued, 2 returned) is outside the range.
    expect(must(ranaRow.products[0])).toMatchObject({ issued: "5", returned: "0", delivered: "5" });
    const dashboard = await getDashboardSummary(ctx, company, range);
    expect(day.srs.map((s) => s.srId).sort()).toEqual(dashboard.bySr.map((r) => r.srId).sort());
    for (const sr of day.srs) {
      const row = must(dashboard.bySr.find((r) => r.srId === sr.srId));
      expect(sr.totals.issuedValue).toBe(row.issuedValue);
      expect(sr.totals.totalSales).toBe(row.totalSales);
      expect(sr.totals.salesProfit).toBe(row.salesProfit);
    }
    const july = await getDsrSrRange(ctx, company, { from: "2026-07-01", to: "2026-07-31" });
    expect(july.srs).toEqual([]);
  });
});

describe("D168: History → মাস তুলনা", () => {
  it("puts two months side by side with খ − ক and the % against ক", async () => {
    const compare = await getMonthCompare(ctx, company, { a: "2026-07", b: "2026-08" });
    expect(compare.cutoffDate).toBe("2026-08-01");
    expect(compare.a).toEqual({
      month: "2026-07",
      from: "2026-07-01",
      to: "2026-07-31",
      complete: true,
    });
    // July is before go-live: nothing to compare against, so no %.
    expect(compare.totals.totalSales).toEqual({
      a: "0.00",
      b: "204.00",
      diff: "204.00",
      percent: null,
    });
    // Same figures as History → ডিএসআর শিট for August (Rana 156 + Karim 48).
    const august = await getDsrSrMonth(ctx, company, "2026-08");
    for (const sr of august.srs) {
      const row = must(compare.srs.find((s) => s.srId === sr.srId));
      expect(row.totalSales.b).toBe(sr.totals.totalSales);
      expect(row.salesProfit?.b).toBe(sr.totals.salesProfit);
    }
    expect(compare.srs.map((s) => s.srName)).toEqual(["Karim", "Rana"]);
    // Every SR's Alpha added: 13 + 4 pieces.
    expect(compare.products).toHaveLength(1);
    expect(must(compare.products[0]).delivered).toEqual({
      a: "0",
      b: "17",
      diff: "17",
      percent: null,
    });

    const back = await getMonthCompare(ctx, company, { a: "2026-08", b: "2026-07" });
    expect(back.totals.salesProfit).toEqual({
      a: "34.00",
      b: "0.00",
      diff: "-34.00",
      percent: "-100.0",
    });
  });

  it("refuses a future month", async () => {
    const next = Number(todayBusinessDate().slice(0, 4)) + 1;
    await expectField(
      getMonthCompare(ctx, company, { a: "2026-08", b: `${next}-01` }),
      "month",
      "validation.month.invalid",
    );
  });
});
