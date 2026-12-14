import { describe, expect, it } from "vitest";
import { sumAmounts } from "../sales";
import { srProductSales, summarizeDay } from "./day-summary";
import { computeMonth } from "./compute-month";
import type { MonthInput } from "./types";

/**
 * D57 (hand-changed numbers below): day 1's 48 received pieces of A are billed at the order price
 * 10 (released 480 Ã· 48), so they form a second batch (cost 10) next to the opening batch (9.5);
 * day 2's sale price change re-prices only that newest batch, so day 2's 20 delivered pieces come
 * from the opening batch at 11 (not 12): sales âˆ’20 (âˆ’19 net of the damaged piece), cost unchanged.
 *
 * Synthetic golden month; every expected value below was worked out by hand from PLAN Â§2.
 * D47: cost is charged on every delivered piece (damaged ones too), so cost and gross profit
 * differ from the pre-D47 month by the damaged pieces Ã— cost price (day 1: 2 Ã— 9.5, day 2: 1 Ã— 9.5).
 * D48: orders are billed on their day; a receipt only bills pieces beyond the order, so the day
 * receipts below bill nothing (B's order is billed on day 1 instead of day 2).
 */
const golden: MonthInput = {
  products: [
    { id: "A", piecesPerCarton: "24" },
    { id: "B", piecesPerCarton: "12" },
  ],
  opening: {
    products: {
      A: {
        stock: "100",
        dueFromCompany: "50",
        orderPrice: "10",
        costPrice: "9.5",
        salePrice: "11",
      },
      B: { stock: "0", dueFromCompany: "0" },
    },
    marketDue: { d1: "200" },
    staff: { d1: { shortage: "30" } },
    companyPayable: "1000",
  },
  days: [
    {
      date: "2026-11-01",
      products: {
        A: { received: "48", damaged: "2" },
        B: { ordered: "24", orderPrice: "20", costPrice: "19", salePrice: "22.5" },
      },
      dsrLines: [
        { staffId: "d1", productId: "A", issued: "60", returned: "12" },
        { staffId: "d2", productId: "A", issued: "24" },
      ],
      money: [
        { kind: "marketDueNew", amount: "100", staffId: "d1" },
        { kind: "marketDueCollected", amount: "50", staffId: "d1" },
        { kind: "srIncentive", amount: "20" },
        { kind: "expense", amount: "30", category: "operating" },
        { kind: "staffAdvance", amount: "40", staffId: "m1" },
        { kind: "staffRepayment", amount: "10", staffId: "d1" },
      ],
    },
    {
      date: "2026-11-02",
      products: { A: { salePrice: "12" }, B: { received: "24" } },
      dsrLines: [
        {
          staffId: "d1",
          productId: "B",
          issued: "12",
          priceSplits: [{ quantity: "2", unitPrice: "20" }],
        },
        { staffId: "d1", productId: "A", issued: "24", returned: "4", damaged: "1" },
      ],
      money: [
        { kind: "supplierDeposit", amount: "500" },
        { kind: "staffShortage", amount: "15", staffId: "d2" },
        { kind: "salaryAccrual", amount: "1000", staffId: "m1" },
        { kind: "salaryRecovery", amount: "40", staffId: "m1" },
        { kind: "staffExcess", amount: "5", staffId: "d2" },
      ],
    },
  ],
};

describe("computeMonth golden month", () => {
  const out = computeMonth(golden);
  const [day1, day2] = out.days;

  it("gives each DSR's day money for the cash check (D39)", () => {
    const money = { costPaid: "0", staffMoney: "0" };
    expect(day1?.dsrs).toEqual([
      {
        staffId: "d1",
        sales: "528",
        marketDueNew: "100",
        marketDueCollected: "50",
        ...money,
        staffMoney: "10",
      },
      { staffId: "d2", sales: "264", marketDueNew: "0", marketDueCollected: "0", ...money },
    ]);
    // Day 2: B 12 sold at 22.5 with 2 at 20 (âˆ’5); A 24 âˆ’ 4 âˆ’ 1 = 19 at 12.
    expect(day2?.dsrs).toEqual([
      { staffId: "d1", sales: "474", marketDueNew: "0", marketDueCollected: "0", ...money },
    ]);
    expect(day2?.persons.find((p) => p.productId === "A")).toMatchObject({
      sold: "19",
      soldValue: "209", // D57: 8 + 11 pieces at 11 = 209 (was 19 at 12)
      amount: "220", // 20 Ã— 11
    });
  });

  it("calculates each day's product block like the workbook", () => {
    expect(day1?.products[0]).toMatchObject({
      productId: "A",
      issued: "84",
      returned: "12",
      delivered: "72",
      damaged: "2",
      sold: "70",
      sales: "770",
      // D47: 72 delivered Ã— 9.5 = 684 (was 70 sold Ã— 9.5 = 665); profit 770 âˆ’ 684 = 86.
      cost: "684",
      grossProfit: "86",
      dueFromCompany: "2",
      // D48: 50 undelivered billed at 10 = 500; the 48 received release 500 Ã— 48/50 = 480.
      dueFromCompanyValue: "20",
      stock: "76",
      stockValue: "746",
      receiptBill: "0",
      receiptValue: "480",
      returnValue: "132",
      damageValue: "20", // D57: the product-level damaged 2 are valued at the current cost 10 (was 9.5)
    });
    expect(day1?.products[1]).toMatchObject({
      dueFromCompany: "24",
      dueFromCompanyValue: "480",
      orderValue: "480",
    });
    expect(day2?.products[0]).toMatchObject({
      salePrice: "12",
      costPrice: "10", // D57: the current cost follows the newest batch (the day-1 receipt, 10)
      sold: "19",
      sales: "209", // D57: 19 sold from the opening batch at 11 (was 228 at 12)
      // D47: 20 delivered Ã— 9.5 = 190 (was 19 Ã— 9.5 = 180.5); profit 209 âˆ’ 190 = 19.
      cost: "190",
      grossProfit: "19",
      stock: "56",
      dueFromCompany: "2",
    });
    expect(day2?.products[1]).toMatchObject({
      dueFromCompany: "0",
      stock: "12",
      sales: "265",
      cost: "240", // D57: the 24 received cost 480 Ã· 24 = 20 each (was the day-1 cost price 19)
      grossProfit: "25", // 265 âˆ’ 240
      // D48: the 24 received were ordered on day 1 (billed then): nothing new to bill.
      receiptBill: "0",
      receiptValue: "480",
      dueFromCompanyValue: "0",
    });
  });

  it("calculates each person's net and amount, including price splits", () => {
    expect(day1?.persons).toEqual([
      expect.objectContaining({ staffId: "d1", productId: "A", net: "48", amount: "528" }),
      expect.objectContaining({ staffId: "d2", productId: "A", net: "24", amount: "264" }),
    ]);
    expect(day2?.persons[0]).toMatchObject({ staffId: "d1", productId: "B", amount: "265" });
    const d1 = out.month.persons.find((p) => p.staffId === "d1");
    expect(d1?.amount).toBe("1013");
    expect(d1?.products).toContainEqual({
      productId: "A",
      net: "68",
      cartons: "2.833333",
      amount: "748", // D57: 20 pieces at 11 not 12
    });
  });

  it("derives daily cash left from sales and typed money entries", () => {
    expect(day1?.money).toMatchObject({
      sales: "770",
      cashIn: "60",
      cashOut: "190",
      cashLeft: "640",
      banked: "0",
    });
    expect(day2?.money).toMatchObject({ sales: "474", cashLeft: "464", banked: "500" });
    expect(out.month.cashLeftTotal).toBe("1104");
  });

  it("calculates month totals, profit and balances", () => {
    expect(out.month.products[0]).toMatchObject({
      salesTotal: "979",
      costTotal: "874", // 684 + 190
      profitTotal: "105", // 979 âˆ’ 874
      salesCartons: "3.833333",
      closingStock: "56",
      closingValue: "556",
      closingAtSale: "664",
      closingCartons: "2.333333",
    });
    expect(out.month.profit).toEqual({
      // gross: A 105 + B 25 = 130 (D57: was 161; âˆ’19 sold at 11 not 12, âˆ’12 B cost 20 not 19).
      gross: "130",
      // D47 amendment: `damageRecovery` is no longer part of the profit figures.
      salaries: "1000",
      expenses: "30",
      expensesByCategory: { operating: "30" },
      srIncentive: "20",
      net: "-920", // 130 âˆ’ 1000 âˆ’ 30 âˆ’ 20
      netWithoutIncentive: "-900",
    });
    expect(out.month.marketDue).toMatchObject({
      opening: "200",
      added: "100",
      collected: "50",
      closing: "250",
    });
    expect(out.month.companyPayable).toEqual({
      opening: "1000",
      orders: "480", // B's order, billed on day 1
      receipts: "0", // nothing received beyond what was ordered
      deposits: "500",
      incentives: "0",
      damageRefunds: "0",
      incentiveClaims: "0",
      damageClaims: "0",
      damageDeposited: "0",
      investments: "0", // the day's cash covers the deposit
      closing: "980", // 1000 + 480 âˆ’ 500
      damageBalanceOpening: "0",
      incentiveBalanceOpening: "0",
      damageBalance: "0",
      incentiveBalance: "0",
      undeliveredOpening: "500", // A: 50 Ã— 10
      undeliveredClosing: "20", // A: 2 Ã— 10
      checkDueOpening: "0",
      checkOrders: "0",
      checkPayments: "0",
      checkDueClosing: "0",
    });
    const staff = Object.fromEntries(out.month.staff.map((s) => [s.staffId, s]));
    expect(staff.d1?.closing.shortage).toBe("20");
    expect(staff.m1?.closing).toMatchObject({ advance: "0", salaryPayable: "960" });
    expect(staff.d2).toMatchObject({ owesUs: "15", weOwe: "5" });
    expect(out.warnings).toEqual([]);
  });

  it("tracks shop due alongside the DSR's market due and the day's cash (D35)", () => {
    const out = computeMonth({
      products: [],
      opening: { products: {}, marketDue: { d1: "100" }, shopDue: { s1: "100" } },
      days: [
        {
          date: "2026-11-01",
          money: [
            { kind: "marketDueNew", amount: "80", staffId: "d1", shopId: "s1", ref: "e1" },
            { kind: "marketDueNew", amount: "20", staffId: "d1", shopId: "s2", ref: "e2" },
          ],
        },
        {
          date: "2026-11-02",
          money: [
            { kind: "marketDueCollected", amount: "150", staffId: "d1", shopId: "s1", ref: "e3" },
          ],
        },
      ],
    });
    expect(out.days.map((d) => d.money.cashLeft)).toEqual(["-100", "150"]);
    expect(out.month.marketDue.closing).toBe("50");
    expect(out.month.marketDue.byShop).toEqual([
      { shopId: "s1", opening: "100", added: "80", collected: "150", closing: "30" },
      { shopId: "s2", opening: "0", added: "20", collected: "0", closing: "20" },
    ]);
    expect(out.closing.shopDue).toEqual({ s1: "30", s2: "20" });
    expect(out.shopEntries.map((e) => [e.ref, e.shopId, e.balance])).toEqual([
      ["e1", "s1", "180"],
      ["e2", "s2", "20"],
      ["e3", "s1", "30"],
    ]);
  });

  it("produces a closing that is the next month's opening", () => {
    expect(out.closing.products.A).toEqual({
      stock: "56",
      // D49/D57: day 1's receipt costs 480 Ã· 48 = 10 (not the opening 9.5), so it is batch 2; 8 of
      // the opening batch are left (day 2 sold 20 from it at 11).
      batches: [
        {
          key: "auto:1",
          seq: 1,
          startDate: "opening",
          costPrice: "9.5",
          salePrice: "11",
          quantity: "8",
        },
        {
          key: "auto:2",
          seq: 2,
          startDate: "2026-11-01",
          costPrice: "10",
          salePrice: "12",
          quantity: "48",
        },
      ],
      dueFromCompany: "2",
      dueFromCompanyValue: "20",
      // D53: day 2's DSR sheet damaged 1 piece (the product-level damaged 2 on day 1 is the
      // workbook-importer path and never enters damaged-goods stock); nothing is at the company.
      damagedStock: "1",
      damageAtCompany: "0",
      // D109: held damage lot at the sheet's sale price.
      damageLots: [{ rate: "12.000000", pieces: "1" }],
      orderPrice: "10",
      costPrice: "10", // D57: the newest batch's cost
      salePrice: "12",
    });
    const [first, second] = golden.days;
    if (!first || !second) throw new Error("fixture");
    const split = computeMonth({
      ...golden,
      opening: computeMonth({ ...golden, days: [first] }).closing,
      days: [second],
    });
    expect(split.closing).toEqual(out.closing);
  });
});

describe("computeMonth company account (D33)", () => {
  const out = computeMonth({
    products: [{ id: "A", piecesPerCarton: "24" }],
    opening: {
      products: { A: { stock: "10", dueFromCompany: "48", orderPrice: "10", costPrice: "9" } },
      companyPayable: "1000",
      cashAccounts: { "": "1000" },
    },
    days: [
      {
        date: "2026-11-01",
        products: {
          A: { received: "48", companyRefunds: [{ quantity: "5", unitCost: "9.5", claim: true }] },
        },
        money: [
          { kind: "supplierDeposit", amount: "300", ref: "dep" },
          { kind: "companyIncentive", amount: "120", ref: "inc" },
          // D164: the incentive and the ড্যামেজ জমা are pending until received.
          { kind: "companyIncentiveReceipt", amount: "120", ref: "ir" },
          { kind: "companyDamageReceipt", amount: "47.5", ref: "dr" },
        ],
      },
    ],
  });

  it("lowers what we owe by deposits, cash incentives and damage money returns", () => {
    expect(out.month.companyPayable).toEqual({
      opening: "1000",
      orders: "0",
      receipts: "0", // the 48 received were all ordered before: already in the opening balance
      deposits: "300",
      incentives: "120",
      damageRefunds: "47.5",
      incentiveClaims: "120",
      damageClaims: "47.5",
      damageDeposited: "47.5",
      investments: "0",
      closing: "532.5", // 1000 âˆ’ 300 âˆ’ 120 âˆ’ 47.5
      damageBalanceOpening: "0",
      incentiveBalanceOpening: "0",
      damageBalance: "47.5", // D63
      incentiveBalance: "120",
      undeliveredOpening: "480",
      undeliveredClosing: "0",
      checkDueOpening: "0",
      checkOrders: "0",
      checkPayments: "0",
      checkDueClosing: "0",
    });
    expect(out.closing.companyPayable).toBe("532.5");
  });

  it("keeps cash, banked, stock and gross profit out of incentives and refunds", () => {
    expect(out.days[0]?.money).toMatchObject({ cashIn: "0", cashOut: "0", banked: "300" });
    expect(out.days[0]?.products[0]).toMatchObject({ stock: "58", grossProfit: "0" });
    expect(out.month.profit.gross).toBe("0");
    // D47 amendment: the damage money return raises the company balance only; it is not profit.
    expect(out.month.profit.net).toBe("0");
    expect(out.month.totals.damageRecovery).toBe("47.5"); // memo
  });

  it("lists every movement with the balance after it", () => {
    expect(out.companyEntries).toEqual([
      {
        date: "2026-11-01",
        kind: "receipt",
        amount: "0",
        released: "480",
        productId: "A",
        quantity: "48",
        balance: "1000",
        damageBalance: "0",
        incentiveBalance: "0",
        undelivered: "0",
      },
      {
        date: "2026-11-01",
        kind: "damageRefund",
        amount: "47.5",
        productId: "A",
        pending: true,
        balance: "1000",
        damageBalance: "0",
        incentiveBalance: "0",
        undelivered: "0",
      },
      {
        date: "2026-11-01",
        kind: "deposit",
        amount: "300",
        ref: "dep",
        balance: "700",
        damageBalance: "0",
        incentiveBalance: "0",
        undelivered: "0",
      },
      {
        date: "2026-11-01",
        kind: "incentive",
        amount: "120",
        ref: "inc",
        pending: true,
        balance: "700",
        damageBalance: "0",
        incentiveBalance: "0",
        undelivered: "0",
      },
      {
        date: "2026-11-01",
        kind: "incentiveReceived",
        amount: "120",
        ref: "ir",
        balance: "580",
        damageBalance: "0",
        incentiveBalance: "120",
        undelivered: "0",
      },
      {
        date: "2026-11-01",
        kind: "damageReceived",
        amount: "47.5",
        ref: "dr",
        balance: "532.5",
        damageBalance: "47.5",
        incentiveBalance: "120",
        undelivered: "0",
      },
    ]);
  });
});

describe("computeMonth free goods (D16)", () => {
  const out = computeMonth({
    products: [{ id: "A", piecesPerCarton: "24" }],
    opening: {
      products: { A: { stock: "10", dueFromCompany: "48", orderPrice: "10", costPrice: "9" } },
      companyPayable: "1000",
    },
    days: [{ date: "2026-11-01", products: { A: { incentiveReceived: "24" } } }],
  });

  it("adds saleable stock with no bill, no due from company and no payable", () => {
    expect(out.days[0]?.products[0]).toMatchObject({
      stock: "34",
      incentiveReceived: "24",
      received: "0",
      receiptBill: "0",
      dueFromCompany: "48",
    });
    expect(out.month.products[0]).toMatchObject({ incentiveReceived: "24", receiptTotal: "0" });
    expect(out.month.companyPayable.closing).toBe("1000");
  });

  it("shows a memo line without an amount on the company ledger", () => {
    expect(out.companyEntries).toEqual([
      {
        date: "2026-11-01",
        kind: "freeGoods",
        amount: "0",
        productId: "A",
        quantity: "24",
        balance: "1000",
        damageBalance: "0",
        incentiveBalance: "0",
        undelivered: "480",
      },
    ]);
  });
});

describe("computeMonth data problems", () => {
  const base: MonthInput = {
    products: [{ id: "A", piecesPerCarton: "24" }],
    opening: { products: { A: { stock: "5", dueFromCompany: "0" } } },
    days: [],
  };

  it("warns on negative stock and missing prices instead of failing", () => {
    const out = computeMonth({
      ...base,
      days: [{ date: "2026-11-01", dsrLines: [{ staffId: "d1", productId: "A", issued: "10" }] }],
    });
    expect(out.days[0]?.products[0]?.stock).toBe("-5");
    expect(out.warnings.map((w) => w.code)).toEqual([
      "MISSING_PRICE",
      "MISSING_PRICE",
      "NEGATIVE_STOCK",
    ]);
  });

  it("moves a repayment beyond what is owed to staff credit with a warning", () => {
    const out = computeMonth({
      ...base,
      opening: { ...base.opening, staff: { s1: { advance: "10", loan: "5" } } },
      days: [
        {
          date: "2026-11-01",
          money: [{ kind: "staffRepayment", amount: "20", staffId: "s1" }],
        },
      ],
    });
    expect(out.closing.staff.s1).toMatchObject({ advance: "0", loan: "0", credit: "5" });
    expect(out.warnings[0]).toMatchObject({ code: "REPAYMENT_EXCEEDS_DUE", detail: "5" });
  });

  it("leaves staff warnings to the tenant-wide staff run in a company run (D65)", () => {
    const out = computeMonth({
      ...base,
      staffWarnings: false,
      days: [
        {
          date: "2026-11-01",
          money: [
            { kind: "staffRepayment", amount: "20", staffId: "s1" },
            { kind: "salaryPaid", amount: "5", staffId: "s1" },
          ],
        },
      ],
    });
    expect(out.closing.staff.s1).toMatchObject({ credit: "20" });
    expect(out.warnings.filter((w) => w.staffId === "s1")).toEqual([]);
  });

  it("honours an explicit recovery allocation", () => {
    const out = computeMonth({
      ...base,
      opening: { ...base.opening, staff: { s1: { advance: "10", shortage: "10" } } },
      days: [
        {
          date: "2026-11-01",
          money: [
            { kind: "salaryAccrual", amount: "100", staffId: "s1" },
            {
              kind: "salaryRecovery",
              amount: "8",
              staffId: "s1",
              allocation: { shortage: "8" },
            },
          ],
        },
      ],
    });
    expect(out.closing.staff.s1).toMatchObject({
      advance: "10",
      shortage: "2",
      salaryPayable: "92",
    });
  });

  it("rejects malformed input", () => {
    expect(() =>
      computeMonth({ ...base, days: [{ date: "2026-11-02" }, { date: "2026-11-01" }] }),
    ).toThrow(/ascending/);
    expect(() =>
      computeMonth({
        ...base,
        days: [{ date: "2026-11-01", dsrLines: [{ staffId: "d1", productId: "X", issued: "1" }] }],
      }),
    ).toThrow(/unknown product/);
    expect(() =>
      computeMonth({
        ...base,
        days: [{ date: "2026-11-01", money: [{ kind: "staffAdvance", amount: "1" }] }],
      }),
    ).toThrow(/requires staffId/);
    expect(() =>
      computeMonth({
        ...base,
        days: [
          {
            date: "2026-11-01",
            dsrLines: [
              {
                staffId: "d1",
                productId: "A",
                issued: "2",
                priceSplits: [{ quantity: "3", unitPrice: "1" }],
              },
            ],
          },
        ],
      }),
    ).toThrow(/price splits exceed/);
  });
});

describe("shop commission on DSR lines (D41)", () => {
  const out = computeMonth({
    products: [{ id: "A", piecesPerCarton: "24" }],
    opening: {
      products: { A: { stock: "100", dueFromCompany: "0", costPrice: "9", salePrice: "11" } },
    },
    days: [
      {
        date: "2026-11-01",
        dsrLines: [
          { staffId: "d1", productId: "A", issued: "24", returned: "4", commission: "15.5" },
          { staffId: "d2", productId: "A", issued: "10", commission: "0" },
        ],
      },
    ],
  });
  const day = out.days[0];

  it("takes the commission out of the line's sold value, sales, cash and profit", () => {
    // d1: 20 Ã— 11 = 220 âˆ’ 15.5; d2: 10 Ã— 11 = 110.
    expect(day?.persons[0]).toMatchObject({
      commission: "15.5",
      soldValue: "204.5",
      amount: "204.5",
    });
    expect(day?.dsrs[0]).toMatchObject({ staffId: "d1", sales: "204.5" });
    expect(day?.products[0]).toMatchObject({
      sold: "30",
      commission: "15.5",
      sales: "314.5",
      cost: "270",
      grossProfit: "44.5",
    });
    expect(day?.money).toMatchObject({ sales: "314.5", commission: "15.5", cashLeft: "314.5" });
    expect(out.month.totals).toMatchObject({ commissionTotal: "15.5", salesTotal: "314.5" });
  });

  it("refuses a negative commission", () => {
    expect(() =>
      computeMonth({
        products: [{ id: "A", piecesPerCarton: "1" }],
        opening: { products: {} },
        days: [
          { date: "2026-11-01", dsrLines: [{ staffId: "d1", productId: "A", commission: "-1" }] },
        ],
      }),
    ).toThrow(/commission must not be negative/);
  });
});

describe("computeMonth goods due floors at 0 (D46)", () => {
  const run = (opening: string, days: MonthInput["days"]) =>
    computeMonth({
      products: [{ id: "A", piecesPerCarton: "24" }],
      opening: {
        products: { A: { stock: "0", dueFromCompany: opening, orderPrice: "10", costPrice: "9" } },
        companyPayable: "0",
      },
      days,
    });

  it("leaves a normal partial receipt unchanged", () => {
    const out = run("0", [
      { date: "2026-11-01", products: { A: { ordered: "48", received: "20" } } },
    ]);
    expect(out.days[0]?.products[0]?.dueFromCompany).toBe("28");
    expect(out.closing.products.A?.dueFromCompany).toBe("28");
  });

  it("floors an excess receipt at 0 and still bills every received piece", () => {
    const out = run("10", [{ date: "2026-11-01", products: { A: { received: "30" } } }]);
    expect(out.days[0]?.products[0]?.dueFromCompany).toBe("0");
    expect(out.closing.products.A?.dueFromCompany).toBe("0");
    // D48: only the 20 pieces beyond the 10 ordered are billed now; the 10 were billed in the opening.
    expect(out.month.totals.receiptTotal).toBe("200");
    expect(out.month.companyPayable.receipts).toBe("200");
    expect(out.month.companyPayable.closing).toBe("200");
    expect(out.closing.products.A?.dueFromCompanyValue).toBe("0");
  });

  it("does not let an excess receipt offset a later order", () => {
    const out = run("0", [
      { date: "2026-11-01", products: { A: { received: "20" } } },
      { date: "2026-11-02", products: { A: { ordered: "24" } } },
    ]);
    expect(out.days[0]?.products[0]?.dueFromCompany).toBe("0");
    expect(out.days[1]?.products[0]?.dueFromCompany).toBe("24");
    expect(out.closing.products.A?.dueFromCompany).toBe("24");
  });

  it("treats a negative opening due as 0", () => {
    const out = run("-5", [{ date: "2026-11-01", products: { A: { ordered: "6" } } }]);
    expect(out.closing.products.A?.dueFromCompany).toBe("6");
  });
});

describe("D122: line staffId is the selling DSR", () => {
  it("two DSRs on one day become two byDsr rows; same DSR lines sum", () => {
    const out = computeMonth({
      products: [{ id: "A", piecesPerCarton: "24" }],
      opening: {
        products: {
          A: { stock: "200", dueFromCompany: "0", costPrice: "10", salePrice: "20" },
        },
      },
      days: [
        {
          date: "2026-11-01",
          dsrLines: [
            { staffId: "dsr1", productId: "A", issued: "24", returned: "0", damaged: "0" },
            { staffId: "dsr2", productId: "A", issued: "12", returned: "0", damaged: "0" },
            { staffId: "dsr1", productId: "A", issued: "12", returned: "0", damaged: "0" },
          ],
        },
      ],
    });
    const day = out.days[0]!;
    expect([...new Set(day.persons.map((p) => p.staffId))].sort()).toEqual(["dsr1", "dsr2"]);
    expect(
      day.persons
        .filter((p) => p.staffId === "dsr1")
        .map((p) => p.issued)
        .sort(),
    ).toEqual(["12", "24"]);
    expect(day.persons.find((p) => p.staffId === "dsr2")?.issued).toBe("12");
    const summary = summarizeDay(day, { date: "2026-11-01" });
    expect(summary.byDsr.map((r) => r.staffId).sort()).toEqual(["dsr1", "dsr2"]);
    // 36 × 20 and 12 × 20 at sale price.
    expect(summary.byDsr.find((r) => r.staffId === "dsr1")?.issuedValue).toBe("720.00");
    expect(summary.byDsr.find((r) => r.staffId === "dsr2")?.issuedValue).toBe("240.00");
    // No damaged pieces → no ড্যামেজ × (বিক্রয় − ক্রয়) (D153).
    expect(summary.damageMargin).toBe("0.00");
  });

  it("same DSR on two days (two SR sheets) sums when aggregating byDsr", () => {
    const out = computeMonth({
      products: [{ id: "A", piecesPerCarton: "24" }],
      opening: {
        products: {
          A: { stock: "200", dueFromCompany: "0", costPrice: "10", salePrice: "20" },
        },
      },
      days: [
        {
          date: "2026-11-01",
          dsrLines: [
            { staffId: "dsr1", productId: "A", issued: "24", returned: "0", damaged: "0" },
          ],
        },
        {
          date: "2026-11-02",
          dsrLines: [
            { staffId: "dsr1", productId: "A", issued: "12", returned: "0", damaged: "0" },
          ],
        },
      ],
    });
    const summaries = out.days.map((day, i) =>
      summarizeDay(day, { date: i === 0 ? "2026-11-01" : "2026-11-02" }),
    );
    const rows = summaries.flatMap((s) => s.byDsr.filter((r) => r.staffId === "dsr1"));
    expect(rows).toHaveLength(2);
    // Dashboard getDashboardSummary folds by staffId the same way (24+12)×20.
    expect(sumAmounts(rows.map((r) => r.issuedValue))).toBe("720.00");
  });
});

describe("D154: dashboard bySr groups lines by sheet-owner SR", () => {
  it("splits one DSR across two SR sheets; totals match byDsr; no srId falls to the DSR", () => {
    const out = computeMonth({
      products: [{ id: "A", piecesPerCarton: "24" }],
      opening: {
        products: {
          A: { stock: "200", dueFromCompany: "0", costPrice: "10", salePrice: "20" },
        },
      },
      days: [
        {
          date: "2026-11-01",
          dsrLines: [
            { staffId: "dsr1", srId: "sr1", productId: "A", issued: "24", returned: "4" },
            { staffId: "dsr2", srId: "sr1", productId: "A", issued: "12", damaged: "1" },
            { staffId: "dsr1", srId: "sr2", productId: "A", issued: "6", commission: "5" },
            // Legacy line (no SR sheet owner): counts under its own DSR.
            { staffId: "dsr3", productId: "A", issued: "3" },
          ],
        },
      ],
    });
    const day = out.days[0];
    if (!day) throw new Error("no day");
    expect(day.persons.map((p) => p.srId)).toEqual(["sr1", "sr1", "sr2", undefined]);
    const summary = summarizeDay(day, { date: "2026-11-01" });
    const sr = (id: string) => summary.bySr.find((r) => r.staffId === id);
    expect(summary.bySr.map((r) => r.staffId).sort()).toEqual(["dsr3", "sr1", "sr2"]);
    // sr1: (24 + 12) × 20 issued, 4 × 20 returned; sr2: 6 × 20 with 5 commission.
    expect(sr("sr1")?.issuedValue).toBe("720.00");
    expect(sr("sr1")?.returnValue).toBe("80.00");
    expect(sr("sr1")?.totalSales).toBe("640.00");
    expect(sr("sr2")?.issuedValue).toBe("120.00");
    expect(sr("sr2")?.commission).toBe("5.00");
    expect(sr("dsr3")?.issuedValue).toBe("60.00");
    // Same lines, other grouping: every column sums to the byDsr total.
    for (const key of [
      "issuedValue",
      "returnValue",
      "damageSaleValue",
      "commission",
      "totalSales",
      "salesProfit",
    ] as const) {
      expect(sumAmounts(summary.bySr.map((r) => r[key]))).toBe(
        sumAmounts(summary.byDsr.map((r) => r[key])),
      );
    }
  });
});

describe("D157: srProductSales groups a range by SR and product", () => {
  it("adds days per SR × product; each SR's rows sum to the dashboard bySr chain", () => {
    const out = computeMonth({
      products: [
        { id: "A", piecesPerCarton: "24" },
        { id: "B", piecesPerCarton: "12" },
      ],
      opening: {
        products: {
          A: { stock: "500", dueFromCompany: "0", costPrice: "10", salePrice: "20" },
          B: { stock: "500", dueFromCompany: "0", costPrice: "5", salePrice: "8" },
        },
      },
      days: [
        {
          date: "2026-11-01",
          dsrLines: [
            { staffId: "dsr1", srId: "sr1", productId: "A", issued: "24", returned: "4" },
            { staffId: "dsr2", srId: "sr1", productId: "A", issued: "12", damaged: "1" },
            { staffId: "dsr1", srId: "sr1", productId: "B", issued: "10", commission: "3" },
            { staffId: "dsr1", srId: "sr2", productId: "A", issued: "6", commission: "5" },
          ],
        },
        {
          date: "2026-11-02",
          dsrLines: [
            { staffId: "dsr1", srId: "sr1", productId: "A", issued: "30", returned: "6" },
            // Legacy line (no SR sheet owner): counts under its own DSR.
            { staffId: "dsr3", productId: "B", issued: "2" },
          ],
        },
      ],
    });
    const rows = srProductSales(out.days);
    const row = (sr: string, product: string) =>
      rows.find((r) => r.srId === sr && r.productId === product);
    expect(rows.map((r) => `${r.srId}:${r.productId}`)).toEqual([
      "sr1:A",
      "sr1:B",
      "sr2:A",
      "dsr3:B",
    ]);
    // sr1 × A over two days: samari 24 + 12 + 30, ferot 4 + 6, damage 1 (pieces).
    expect(row("sr1", "A")).toMatchObject({
      issued: "66",
      returned: "10",
      delivered: "56",
      damaged: "1",
      issuedValue: "1320.00",
      returnValue: "200.00",
      totalSales: "1120.00",
      damageSaleValue: "20.00",
      commission: "0.00",
      // 56 × (20 − 10) − 1 × (20 − 10)
      salesProfit: "550.00",
    });
    expect(row("sr1", "B")).toMatchObject({
      issued: "10",
      commission: "3.00",
      salesProfit: "27.00",
    });
    expect(row("dsr3", "B")?.issuedValue).toBe("16.00");
    // Same lines as the dashboard SR table: Σ products per SR = Σ days of bySr.
    const summaries = out.days.map((day) => summarizeDay(day, { date: day.date }));
    for (const sr of ["sr1", "sr2", "dsr3"]) {
      for (const key of [
        "issuedValue",
        "returnValue",
        "damageSaleValue",
        "commission",
        "totalSales",
        "salesProfit",
      ] as const) {
        expect(sumAmounts(rows.filter((r) => r.srId === sr).map((r) => r[key]))).toBe(
          sumAmounts(
            summaries.flatMap((s) => s.bySr.filter((r) => r.staffId === sr)).map((r) => r[key]),
          ),
        );
      }
    }
  });
});

describe("D155: মাসিক খরচ lowers profit, not the day's cash", () => {
  it("counts monthlyExpense in expenses and net but leaves cash left and the cash book", () => {
    const month = (money: { kind: "expense" | "monthlyExpense"; amount: string }[]) =>
      computeMonth({
        products: [{ id: "A", piecesPerCarton: "24" }],
        opening: {
          products: { A: { stock: "100", dueFromCompany: "0", costPrice: "10", salePrice: "20" } },
        },
        days: [
          {
            date: "2026-11-01",
            dsrLines: [{ staffId: "d1", productId: "A", issued: "10" }],
            money: money.map((m) => ({ ...m, category: "rent" })),
          },
        ],
      });
    const none = month([]);
    const rent = month([{ kind: "monthlyExpense", amount: "300" }]);
    const daily = month([{ kind: "expense", amount: "300" }]);
    const [noneDay] = none.days;
    const [rentDay] = rent.days;
    if (!noneDay || !rentDay) throw new Error("no day");
    // Profit side: same as a daily operating cost.
    expect(rent.month.profit.expenses).toBe(daily.month.profit.expenses);
    expect(rent.month.profit.expensesByCategory.rent).toBe("300");
    expect(rent.month.profit.net).toBe(daily.month.profit.net);
    expect(rentDay.money.expenses).toBe("300");
    // Cash side: untouched (a daily operating cost lowers it by 300).
    expect(rentDay.money.cashLeft).toBe(noneDay.money.cashLeft);
    expect(rent.month.cashBook).toEqual(none.month.cashBook);
    expect(daily.days[0]?.money.cashLeft).not.toBe(noneDay.money.cashLeft);
    // Dashboard summary carries the monthly part so হাতে জমা can leave it out.
    const summary = summarizeDay(rentDay, {
      date: "2026-11-01",
      money: [{ kind: "monthlyExpense", amount: "300", category: "rent" }],
    });
    expect(summary.expenses).toBe("300.00");
    expect(summary.monthlyExpenses).toBe("300.00");
  });
});
