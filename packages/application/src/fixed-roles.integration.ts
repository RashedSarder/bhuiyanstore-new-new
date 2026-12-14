import { bootstrapSuperAdmin, type Actor } from "@bsd/auth";
import { toDecimal } from "@bsd/domain";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadCompanyAccess } from "./access";
import { listRoles } from "./administration";
import { cashAccounts, expenseCategories, staffRoles } from "./configuration";
import { createCompany, listWorkspaces } from "./companies";
import type { AppContext } from "./context";
import {
  approveDsrHandover,
  correctMoneyEntry,
  deleteMoneyEntry,
  getDashboardSummary,
  getDayView,
  postDsrDay,
  postMoneyEntry,
  reverseMoneyEntry,
  saveDsrDay,
  submitDsrHandover,
} from "./daily";
import { AppError } from "./errors";
import { getCompanyClaims } from "./company-claims";
import { getMonthlySummary } from "./history-reports";
import { getAbsentFee } from "./payroll";
import { createStaffLogin, resetStaffLoginPassword, updateStaffLogin } from "./field";
import { LOGIN_ROLE_NAMES } from "./fixed-roles";
import { createProduct } from "./products";
import { ensureMasterCompany } from "./master";
import { createStaff, getStaffRecord } from "./staff";
import { contextFor, resetTestSchema, saveWholeOpening, testDatabase } from "./test-support";

process.env.BETTER_AUTH_SECRET ??= "integration-test-secret-integration-test-secret";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";

/**
 * D112 fixed Manager/DSR roles + D113 staff login from আমাদের স্টাফ (company access, handover).
 */

const { db, schema } = testDatabase();
const theme = { primary: "#0F766E", primaryForeground: "#FFFFFF" };
const DAY = "2026-11-01";

let admin: Actor;
let ctx: AppContext;
let company = "";
let other = "";
const id = { alpha: "", mamun: "", jamal: "", cash: "" };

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

async function expectCode(promise: Promise<unknown>, code: string) {
  await expect(promise).rejects.toSatisfy((e) => e instanceof AppError && e.code === code);
}

beforeAll(async () => {
  await resetTestSchema(db, schema);
  const boot = await bootstrapSuperAdmin(db, {
    tenantName: "Test Distributor",
    adminEmail: "admin@example.test",
    adminName: "Admin",
    adminPassword: "one-time-Password-123",
  });
  admin = {
    userId: boot.adminId,
    tenantId: boot.tenantId,
    isSuperAdmin: true,
  };
  ctx = contextFor(db, admin);
  company = (
    await createCompany(ctx, {
      name: "Drinko Fixed",
      theme,
      modules: ["sales"],
      starterData: false,
    })
  ).company.id;
  other = (
    await createCompany(ctx, {
      name: "Snacks Fixed",
      theme,
      modules: ["sales"],
      starterData: false,
    })
  ).company.id;
  id.alpha = (
    await createProduct(ctx, company, {
      sku: "A250",
      name: "Alpha 250ml",
      aliases: [],
      baseUnit: "piece",
      piecesPerCarton: "24",
      status: "active",
    })
  ).id;
  const roles = await staffRoles.list(ctx);
  const dsrRole = must(roles.find((r) => r.kind === "dsr")).id;
  const general = must(roles.find((r) => r.kind === "general")).id;
  id.mamun = (
    await createStaff(ctx, company, {
      name: "Mamun",
      employer: "distributor",
      status: "active",
      companyId: company,
      assignment: { roleId: dsrRole, from: "2026-01-01", to: null, monthlySalary: null },
    })
  ).id;
  id.jamal = (
    await createStaff(ctx, company, {
      name: "Jamal",
      employer: "distributor",
      status: "active",
      companyId: company,
      assignment: { roleId: general, from: "2026-01-01", to: null, monthlySalary: null },
    })
  ).id;
  id.cash = (await cashAccounts.create(ctx, { name: "Cash", kind: "cash", active: true })).id;
  await saveWholeOpening(ctx, company, {
    cutoffDate: DAY,
    stock: [
      {
        productId: id.alpha,
        pieces: "100",
        unitCost: "10",
        salePrice: "12",
        dueFromCompany: "0",
        note: "",
      },
    ],
    balances: [
      {
        kind: "cash",
        staffId: null,
        cashAccountId: id.cash,
        shopId: null,
        amount: "5000",
        note: "",
      },
    ],
  });
});

afterAll(async () => {
  await db.$disconnect();
});

describe("D112: fixed Manager and DSR login roles", () => {
  it("seeds Manager, DSR and TSM on listRoles", async () => {
    const roles = await listRoles(ctx);
    expect(roles.map((r) => r.kind).sort()).toEqual(["dsr", "manager", "tsm"]);
    expect(roles.map((r) => r.name).sort()).toEqual(
      [LOGIN_ROLE_NAMES.dsr, LOGIN_ROLE_NAMES.manager, LOGIN_ROLE_NAMES.tsm].sort(),
    );
  });
});

describe("D113: staff login credentials and company access", () => {
  it("creates a DSR login for selected companies and reports login fields", async () => {
    const linked = await createStaffLogin(ctx, company, id.mamun, {
      email: "mamun@example.test",
      password: "one-time-Password-1",
      roleKind: "dsr",
      companyIds: [company, other],
    });
    expect(linked).toMatchObject({
      loginEmail: "mamun@example.test",
      loginRoleKind: "dsr",
      loginActive: true,
    });
    expect(linked.loginCompanyIds).toEqual([company, other].sort());
    await expectField(
      createStaffLogin(ctx, company, id.mamun, {
        email: "mamun2@example.test",
        password: "one-time-Password-1",
        roleKind: "dsr",
        companyIds: [company],
      }),
      "email",
      "validation.field.duplicateLogin",
    );
    const mamunUser = must(await db.user.findFirst({ where: { email: "mamun@example.test" } }));
    const mamunCtx = contextFor(db, {
      userId: mamunUser.id,
      tenantId: admin.tenantId,
      isSuperAdmin: false,
    });
    const spaces = await listWorkspaces(mamunCtx);
    expect(spaces.map((w) => w.company.id).sort()).toEqual([company, other].sort());
    expect((await loadCompanyAccess(mamunCtx, company)).loginRoleKind).toBe("dsr");
  });

  it("updates role and companies, resets password, and can deactivate", async () => {
    await createStaffLogin(ctx, company, id.jamal, {
      email: "jamal@example.test",
      password: "one-time-Password-1",
      roleKind: "dsr",
      companyIds: [other],
    });
    const after = await updateStaffLogin(ctx, company, id.jamal, {
      roleKind: "manager",
      companyIds: [company],
      active: true,
    });
    expect(after).toMatchObject({
      loginEmail: "jamal@example.test",
      loginRoleKind: "manager",
      loginCompanyIds: [company],
      loginActive: true,
    });

    await resetStaffLoginPassword(ctx, company, id.jamal, {
      password: "one-time-Password-9",
    });
    const jamalAfterReset = must(
      await db.user.findFirst({ where: { email: "jamal@example.test" } }),
    );
    expect(await db.session.count({ where: { userId: jamalAfterReset.id } })).toBe(0);

    const deactivated = await updateStaffLogin(ctx, company, id.jamal, {
      roleKind: "manager",
      companyIds: [company],
      active: false,
    });
    expect(deactivated.loginActive).toBe(false);
    expect((await getStaffRecord(ctx, company, id.jamal)).loginActive).toBe(false);
  });

  it("refuses a master-company membership", async () => {
    const master = await ensureMasterCompany(db, admin.tenantId);
    const fresh = (
      await createStaff(ctx, master, {
        name: "NoMaster",
        employer: "distributor",
        status: "active",
        companyId: company,
        assignment: {
          roleId: must((await staffRoles.list(ctx)).find((r) => r.kind === "dsr")).id,
          from: "2026-01-01",
          to: null,
          monthlySalary: null,
        },
      })
    ).id;
    await expectField(
      createStaffLogin(ctx, master, fresh, {
        email: "nomaster@example.test",
        password: "one-time-Password-1",
        roleKind: "dsr",
        companyIds: [master],
      }),
      "companyIds",
      "validation.membership.company",
    );
  });
});

describe("D112: DSR cannot post; Manager handover submit then Super Admin approve", () => {
  it("lets Manager enter সামারি and post, refuses edit after post, allows হাতে জমা → pending", async () => {
    const mamunUser = must(await db.user.findFirst({ where: { email: "mamun@example.test" } }));
    const jamalUser = must(await db.user.findFirst({ where: { email: "jamal@example.test" } }));
    const dsrCtx = contextFor(db, {
      userId: mamunUser.id,
      tenantId: admin.tenantId,
      isSuperAdmin: false,
    });
    await updateStaffLogin(ctx, company, id.jamal, {
      roleKind: "manager",
      companyIds: [company],
      active: true,
    });
    const managerCtx = contextFor(db, {
      userId: jamalUser.id,
      tenantId: admin.tenantId,
      isSuperAdmin: false,
    });

    // DSR may not set issued (সামারি).
    await expectField(
      saveDsrDay(dsrCtx, company, {
        date: DAY,
        staffId: id.mamun,
        version: 0,
        marketDueNew: "0",
        marketDueCollected: "0",
        cashHandedOver: null,
        lines: [
          { productId: id.alpha, dsrStaffId: id.mamun, issued: "24", returned: "0", damaged: "0" },
        ],
      }),
      "lines.0.issued",
      "validation.daily.dsrCannotEditIssued",
    );

    // Manager drafts সামারি (and may post); after post must not edit the sheet.
    const draft = await saveDsrDay(managerCtx, company, {
      date: DAY,
      staffId: id.mamun,
      version: 0,
      marketDueNew: "0",
      marketDueCollected: "0",
      cashHandedOver: null,
      lines: [
        { productId: id.alpha, dsrStaffId: id.mamun, issued: "24", returned: "0", damaged: "0" },
      ],
    });
    await expectCode(
      postDsrDay(dsrCtx, company, draft.id, { version: draft.version }),
      "FORBIDDEN",
    );
    const posted = await postDsrDay(managerCtx, company, draft.id, { version: draft.version });
    expect(posted.status).toBe("posted");
    expect(posted.handoverStatus).toBe("none");

    await expectCode(
      saveDsrDay(managerCtx, company, {
        date: DAY,
        staffId: id.mamun,
        version: posted.version,
        marketDueNew: "0",
        marketDueCollected: "0",
        cashHandedOver: null,
        lines: [
          { productId: id.alpha, dsrStaffId: id.mamun, issued: "48", returned: "0", damaged: "0" },
        ],
      }),
      "FORBIDDEN",
    );

    const pending = await submitDsrHandover(managerCtx, company, posted.id, {
      version: posted.version,
      cashHandedOver: "200",
    });
    expect(pending.handoverStatus).toBe("pending");
    expect(pending.cashHandedOver).toBe("200");

    await expectField(
      saveDsrDay(managerCtx, company, {
        date: DAY,
        staffId: id.mamun,
        version: pending.version,
        marketDueNew: "0",
        marketDueCollected: "0",
        cashHandedOver: "200",
        lines: [
          { productId: id.alpha, dsrStaffId: id.mamun, issued: "24", returned: "0", damaged: "0" },
        ],
      }),
      "handoverStatus",
      "validation.daily.handoverLocked",
    );
    await expectCode(
      approveDsrHandover(managerCtx, company, pending.id, { version: pending.version }),
      "FORBIDDEN",
    );

    const approved = await approveDsrHandover(ctx, company, pending.id, {
      version: pending.version,
    });
    expect(approved.handoverStatus).toBe("approved");
  });
});

describe("D114: daily money correct by role and handover", () => {
  it("lets Manager correct before handover, locks after; DSR forbidden; Super Admin after", async () => {
    const moneyDay = "2026-11-02";
    const mamunUser = must(await db.user.findFirst({ where: { email: "mamun@example.test" } }));
    const jamalUser = must(await db.user.findFirst({ where: { email: "jamal@example.test" } }));
    const dsrCtx = contextFor(db, {
      userId: mamunUser.id,
      tenantId: admin.tenantId,
      isSuperAdmin: false,
    });
    const managerCtx = contextFor(db, {
      userId: jamalUser.id,
      tenantId: admin.tenantId,
      isSuperAdmin: false,
    });

    const draft = await saveDsrDay(ctx, company, {
      date: moneyDay,
      staffId: id.mamun,
      version: 0,
      marketDueNew: "0",
      marketDueCollected: "0",
      cashHandedOver: null,
      lines: [
        { productId: id.alpha, dsrStaffId: id.mamun, issued: "24", returned: "0", damaged: "0" },
      ],
    });
    const posted = await postDsrDay(ctx, company, draft.id, { version: draft.version });

    const entry = await postMoneyEntry(managerCtx, company, {
      date: moneyDay,
      kind: "staffAdvance",
      amount: "50",
      staffId: id.mamun,
    });
    const corrected = await correctMoneyEntry(managerCtx, company, entry.id, {
      date: moneyDay,
      kind: "staffAdvance",
      amount: "75",
      staffId: id.mamun,
    });
    expect(corrected.amount).toBe("75");
    expect(corrected.id).not.toBe(entry.id);

    await expectCode(
      correctMoneyEntry(dsrCtx, company, corrected.id, {
        date: moneyDay,
        kind: "staffAdvance",
        amount: "80",
        staffId: id.mamun,
      }),
      "FORBIDDEN",
    );

    await submitDsrHandover(managerCtx, company, posted.id, {
      version: posted.version,
      cashHandedOver: "100",
    });

    await expectField(
      correctMoneyEntry(managerCtx, company, corrected.id, {
        date: moneyDay,
        kind: "staffAdvance",
        amount: "90",
        staffId: id.mamun,
      }),
      "handoverStatus",
      "validation.daily.handoverLocked",
    );
    await expectField(
      postMoneyEntry(managerCtx, company, {
        date: moneyDay,
        kind: "staffAdvance",
        amount: "10",
        staffId: id.mamun,
      }),
      "handoverStatus",
      "validation.daily.handoverLocked",
    );

    const adminCorrected = await correctMoneyEntry(ctx, company, corrected.id, {
      date: moneyDay,
      kind: "staffAdvance",
      amount: "90",
      staffId: id.mamun,
    });
    expect(adminCorrected.amount).toBe("90");
  });
});

describe("D155: মাসিক খরচ", () => {
  it("posts outside হাতে জমা, keeps categories apart, lowers net profit only", async () => {
    // 2026-11-02 is হাতে জমা-locked (pending) by the D114 test above.
    const moneyDay = "2026-11-02";
    const mamunUser = must(await db.user.findFirst({ where: { email: "mamun@example.test" } }));
    const jamalUser = must(await db.user.findFirst({ where: { email: "jamal@example.test" } }));
    const dsrCtx = contextFor(db, {
      userId: mamunUser.id,
      tenantId: admin.tenantId,
      isSuperAdmin: false,
    });
    const managerCtx = contextFor(db, {
      userId: jamalUser.id,
      tenantId: admin.tenantId,
      isSuperAdmin: false,
    });
    const rent = await expenseCategories.create(ctx, {
      name: "গোডাউন ভাড়া",
      kind: "monthly",
      active: true,
    });
    const office = await expenseCategories.create(ctx, {
      name: "অফিস খরচ",
      kind: "daily",
      active: true,
    });
    expect(rent.kind).toBe("monthly");
    const before = await getDashboardSummary(ctx, company, { from: moneyDay, to: moneyDay });

    const monthly = { date: moneyDay, kind: "monthlyExpense", expenseCategoryId: rent.id } as const;
    const entry = await postMoneyEntry(managerCtx, company, { ...monthly, amount: "300" });
    expect(entry.kind).toBe("monthlyExpense");

    await expectCode(postMoneyEntry(dsrCtx, company, { ...monthly, amount: "1" }), "FORBIDDEN");
    await expectField(
      postMoneyEntry(ctx, company, { ...monthly, amount: "1", expenseCategoryId: office.id }),
      "expenseCategoryId",
      "validation.money.categoryNotMonthly",
    );
    await expectField(
      postMoneyEntry(ctx, company, {
        date: moneyDay,
        kind: "expense",
        amount: "1",
        expenseCategoryId: rent.id,
      }),
      "expenseCategoryId",
      "validation.money.categoryMonthly",
    );
    await expectField(
      postMoneyEntry(ctx, company, { ...monthly, amount: "1", sheetStaffId: id.mamun }),
      "sheetStaffId",
      "validation.money.monthlyNotOnSheet",
    );

    // Dashboard: operating cost and net profit move by 300; হাতে জমা does not.
    const after = await getDashboardSummary(ctx, company, { from: moneyDay, to: moneyDay });
    const diff = (a?: string, b?: string) =>
      toDecimal(a ?? "0")
        .sub(toDecimal(b ?? "0"))
        .toFixed(2);
    expect(diff(after.expenses, before.expenses)).toBe("300.00");
    expect(diff(after.netProfit, before.netProfit)).toBe("-300.00");
    expect(after.cashInHand).toBe(before.cashInHand);

    // Manager corrects and deletes it on the locked date.
    const corrected = await correctMoneyEntry(managerCtx, company, entry.id, {
      ...monthly,
      amount: "350",
    });
    expect(corrected.amount).toBe("350");
    await expectField(
      correctMoneyEntry(managerCtx, company, corrected.id, {
        date: moneyDay,
        kind: "expense",
        amount: "350",
        expenseCategoryId: office.id,
      }),
      "kind",
      "validation.money.monthlyKindFixed",
    );
    await deleteMoneyEntry(managerCtx, company, corrected.id);
    const gone = await getDashboardSummary(ctx, company, { from: moneyDay, to: moneyDay });
    expect(gone.expenses).toBe(before.expenses);
  });
});

describe("D163/D164: পুরোনো ড্যামেজ, ইনসেনটিভ — pending until received", () => {
  const diff = (a?: string, b?: string) =>
    toDecimal(a ?? "0")
      .sub(toDecimal(b ?? "0"))
      .toFixed(2);

  it("keeps পুরোনো ড্যামেজ pending; a receipt raises ড্যামেজ ব্যালান্স and কোম্পানিতে জমা", async () => {
    // 2026-11-02 is হাতে জমা-locked (pending) by the D114 test above.
    const moneyDay = "2026-11-02";
    const mamunUser = must(await db.user.findFirst({ where: { email: "mamun@example.test" } }));
    const jamalUser = must(await db.user.findFirst({ where: { email: "jamal@example.test" } }));
    const dsrCtx = contextFor(db, {
      userId: mamunUser.id,
      tenantId: admin.tenantId,
      isSuperAdmin: false,
    });
    const managerCtx = contextFor(db, {
      userId: jamalUser.id,
      tenantId: admin.tenantId,
      isSuperAdmin: false,
    });
    const damage = { date: moneyDay, kind: "companyDamage" } as const;
    const receipt = { date: moneyDay, kind: "companyDamageReceipt" } as const;
    const company0 = must((await getDayView(ctx, company, moneyDay)).company);
    const dash0 = await getDashboardSummary(ctx, company, { from: moneyDay, to: moneyDay });
    const claims0 = await getCompanyClaims(ctx, company);

    await expectCode(postMoneyEntry(dsrCtx, company, { ...damage, amount: "1" }), "FORBIDDEN");
    await expectCode(postMoneyEntry(dsrCtx, company, { ...receipt, amount: "1" }), "FORBIDDEN");
    await expectField(
      postMoneyEntry(ctx, company, { ...damage, amount: "1", sheetStaffId: id.mamun }),
      "sheetStaffId",
      "validation.money.monthlyNotOnSheet",
    );
    const entry = await postMoneyEntry(managerCtx, company, { ...damage, amount: "750" });

    // Pending: no balance moves yet; the মোট ড্যামেজ card counts the damage handed over.
    const company1 = must((await getDayView(ctx, company, moneyDay)).company);
    expect(company1.damageBalance).toBe(company0.damageBalance);
    expect(company1.balance).toBe(company0.balance);
    const dash1 = await getDashboardSummary(ctx, company, { from: moneyDay, to: moneyDay });
    expect(diff(dash1.damageTotal, dash0.damageTotal)).toBe("750.00");
    expect(dash1.netProfit).toBe(dash0.netProfit);
    expect(dash1.cashInHand).toBe(dash0.cashInHand);
    const claims1 = await getCompanyClaims(managerCtx, company);
    expect(diff(claims1.damage.pending, claims0.damage.pending)).toBe("750.00");

    // A receipt may take only what is pending.
    await expectField(
      postMoneyEntry(managerCtx, company, {
        ...receipt,
        amount: toDecimal(claims1.damage.pending).add(1).toFixed(2),
      }),
      "amount",
      "validation.claim.exceedsPending",
    );
    const got = await postMoneyEntry(managerCtx, company, { ...receipt, amount: "500" });
    const company2 = must((await getDayView(ctx, company, moneyDay)).company);
    expect(diff(company2.damageBalance, company0.damageBalance)).toBe("500.00");
    expect(diff(company2.balance, company0.balance)).toBe("500.00");
    const claims2 = await getCompanyClaims(ctx, company);
    expect(diff(claims2.damage.pending, claims0.damage.pending)).toBe("250.00");
    expect(claims2.lines.find((line) => line.id === got.id)).toMatchObject({
      side: "receipt",
      source: "receipt",
      amount: "500.00",
    });

    // A claim already received may not shrink below its receipt or go away.
    const pendingBefore = toDecimal(claims0.damage.pending);
    if (pendingBefore.lt(500)) {
      await expectField(
        correctMoneyEntry(managerCtx, company, entry.id, { ...damage, amount: "400" }),
        "amount",
        "validation.claim.exceedsPending",
      );
      await expectField(
        deleteMoneyEntry(managerCtx, company, entry.id),
        "amount",
        "validation.claim.exceedsPending",
      );
    }
    const corrected = await correctMoneyEntry(managerCtx, company, entry.id, {
      ...damage,
      amount: "800",
    });
    const company3 = must((await getDayView(ctx, company, moneyDay)).company);
    expect(company3.damageBalance).toBe(company2.damageBalance);
    await deleteMoneyEntry(managerCtx, company, got.id);
    await deleteMoneyEntry(managerCtx, company, corrected.id);
    const company4 = must((await getDayView(ctx, company, moneyDay)).company);
    expect(company4.damageBalance).toBe(company0.damageBalance);
    expect(company4.balance).toBe(company0.balance);
  });

  it("adds received incentive to the incentive part and the মাসিক সারসংক্ষেপ নিট লাভ", async () => {
    const moneyDay = "2026-11-02";
    const company0 = must((await getDayView(ctx, company, moneyDay)).company);
    const month0 = await getMonthlySummary(ctx, company, "2026-11");

    const claim = await postMoneyEntry(ctx, company, {
      date: moneyDay,
      kind: "companyIncentive",
      amount: "300",
    });
    const company1 = must((await getDayView(ctx, company, moneyDay)).company);
    expect(company1.incentiveBalance).toBe(company0.incentiveBalance);
    const month1 = await getMonthlySummary(ctx, company, "2026-11");
    expect(month1.netProfit).toBe(month0.netProfit);

    const got = await postMoneyEntry(ctx, company, {
      date: moneyDay,
      kind: "companyIncentiveReceipt",
      amount: "300",
    });
    const company2 = must((await getDayView(ctx, company, moneyDay)).company);
    expect(diff(company2.incentiveBalance, company0.incentiveBalance)).toBe("300.00");
    expect(diff(company2.balance, company0.balance)).toBe("300.00");
    const month2 = await getMonthlySummary(ctx, company, "2026-11");
    expect(diff(month2.incentiveIncome, month0.incentiveIncome)).toBe("300.00");
    expect(diff(month2.netProfit, month0.netProfit)).toBe("300.00");

    await deleteMoneyEntry(ctx, company, got.id);
    await reverseMoneyEntry(ctx, company, claim.id);
    const month3 = await getMonthlySummary(ctx, company, "2026-11");
    expect(month3.netProfit).toBe(month0.netProfit);
  });
});

describe("D162: অডিট, separate monthly cost lines, absent fee", () => {
  const diff = (a?: string, b?: string) =>
    toDecimal(a ?? "0")
      .sub(toDecimal(b ?? "0"))
      .toFixed(2);

  it("posts অডিট outside হাতে জমা with a reason; net profit only", async () => {
    // 2026-11-02 is হাতে জমা-locked (pending) by the D114 test above.
    const moneyDay = "2026-11-02";
    const mamunUser = must(await db.user.findFirst({ where: { email: "mamun@example.test" } }));
    const jamalUser = must(await db.user.findFirst({ where: { email: "jamal@example.test" } }));
    const dsrCtx = contextFor(db, {
      userId: mamunUser.id,
      tenantId: admin.tenantId,
      isSuperAdmin: false,
    });
    const managerCtx = contextFor(db, {
      userId: jamalUser.id,
      tenantId: admin.tenantId,
      isSuperAdmin: false,
    });
    const audit = { date: moneyDay, kind: "auditExpense" } as const;
    const before = await getDashboardSummary(ctx, company, { from: moneyDay, to: moneyDay });

    await expectField(
      postMoneyEntry(ctx, company, { ...audit, amount: "1" }),
      "note",
      "validation.audit.reasonRequired",
    );
    await expectCode(
      postMoneyEntry(dsrCtx, company, { ...audit, amount: "1", note: "x" }),
      "FORBIDDEN",
    );
    await expectField(
      postMoneyEntry(ctx, company, { ...audit, amount: "1", note: "x", sheetStaffId: id.mamun }),
      "sheetStaffId",
      "validation.money.monthlyNotOnSheet",
    );
    const entry = await postMoneyEntry(managerCtx, company, {
      ...audit,
      amount: "200",
      note: "বার্ষিক অডিট ফি",
    });
    expect(entry.note).toBe("বার্ষিক অডিট ফি");

    const after = await getDashboardSummary(ctx, company, { from: moneyDay, to: moneyDay });
    expect(diff(after.expenses, before.expenses)).toBe("200.00");
    expect(diff(after.netProfit, before.netProfit)).toBe("-200.00");
    expect(after.cashInHand).toBe(before.cashInHand);

    await expectField(
      correctMoneyEntry(managerCtx, company, entry.id, {
        date: moneyDay,
        kind: "monthlyExpense",
        amount: "200",
        expenseCategoryId: must(
          await db.expenseCategory.findFirst({
            where: { tenantId: admin.tenantId, kind: "monthly" },
          }),
        ).id,
      }),
      "kind",
      "validation.money.monthlyKindFixed",
    );
    const corrected = await correctMoneyEntry(managerCtx, company, entry.id, {
      ...audit,
      amount: "250",
      note: "অডিট ফি",
    });
    expect([corrected.amount, corrected.note]).toEqual(["250", "অডিট ফি"]);
    await deleteMoneyEntry(managerCtx, company, corrected.id);
    const gone = await getDashboardSummary(ctx, company, { from: moneyDay, to: moneyDay });
    expect(gone.expenses).toBe(before.expenses);
  });

  it("মাসিক সারসংক্ষেপ: monthly categories and অডিট on own lines; net profit falls by both", async () => {
    const moneyDay = "2026-11-02";
    const rent = must(
      await db.expenseCategory.findFirst({
        where: { tenantId: admin.tenantId, name: "গোডাউন ভাড়া" },
      }),
    );
    expect(rent.kind).toBe("monthly");
    const before = await getMonthlySummary(ctx, company, "2026-11");
    const rentLine = (s: typeof before) =>
      s.monthlyCosts.find((c) => c.categoryId === rent.id)?.amount;
    expect(rentLine(before)).toBeDefined();

    const rentEntry = await postMoneyEntry(ctx, company, {
      date: moneyDay,
      kind: "monthlyExpense",
      amount: "500",
      expenseCategoryId: rent.id,
    });
    const auditEntry = await postMoneyEntry(ctx, company, {
      date: moneyDay,
      kind: "auditExpense",
      amount: "120",
      note: "অডিট",
    });
    const after = await getMonthlySummary(ctx, company, "2026-11");
    expect(after.operatingCost).toBe(before.operatingCost);
    expect(diff(rentLine(after), rentLine(before))).toBe("500.00");
    expect(diff(after.audit, before.audit)).toBe("120.00");
    expect(diff(after.netProfit, before.netProfit)).toBe("-620.00");

    await deleteMoneyEntry(ctx, company, rentEntry.id);
    await deleteMoneyEntry(ctx, company, auditEntry.id);
  });

  it("suggests the absent fee from the monthly salary ÷ days of the month", async () => {
    const query = { staffId: id.mamun, date: "2026-11-10", part: "full" };
    const none = await getAbsentFee(ctx, company, query);
    expect([none.monthlySalary, none.amount, none.daysInMonth]).toEqual([null, null, 30]);

    await db.staffAssignment.updateMany({
      where: { staffId: id.mamun },
      data: { monthlySalary: "15000" },
    });
    try {
      expect((await getAbsentFee(ctx, company, query)).amount).toBe("500.00");
      expect((await getAbsentFee(ctx, company, { ...query, part: "half" })).amount).toBe("250.00");
      const dec = await getAbsentFee(ctx, company, { ...query, date: "2026-12-01" });
      expect([dec.daysInMonth, dec.amount]).toEqual([31, "484.00"]);
      await expectField(
        getAbsentFee(ctx, company, { ...query, part: "x" }),
        "part",
        "validation.absent.partRequired",
      );
    } finally {
      await db.staffAssignment.updateMany({
        where: { staffId: id.mamun },
        data: { monthlySalary: null },
      });
    }
  });
});
