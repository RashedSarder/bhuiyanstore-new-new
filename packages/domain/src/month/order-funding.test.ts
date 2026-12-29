import { describe, expect, it } from "vitest";
import { companyStatement } from "./company-statement";
import { computeMonth } from "./compute-month";
import {
  fundHeadroom,
  orderFundShift,
  orderFundingOf,
  orderFundingPreview,
  splitFundsOverLines,
} from "./order-funding";
import type { MonthInput, OrderInput } from "./types";

const order = (pieces: string, extra: Partial<OrderInput> = {}): OrderInput => ({
  pieces,
  cartonRate: "1000",
  piecesPerCarton: "1",
  group: "g1",
  ref: "line1",
  ...extra,
});
const run = (days: MonthInput["days"], opening: Partial<MonthInput["opening"]> = {}) =>
  computeMonth({
    products: [{ id: "A", piecesPerCarton: "1" }],
    opening: {
      products: { A: { stock: "0", dueFromCompany: "0" } },
      companyPayable: "-150000",
      companyIncentiveBalance: "30000",
      companyDamageBalance: "10000",
      ...opening,
    },
    days,
  });

describe("order fund amounts (D171)", () => {
  it("takes exactly the typed amounts from several parts, the rest from মোট জমা", () => {
    const out = run([
      {
        date: "2026-12-01",
        products: {
          A: { orders: [order("100", { fundAmounts: { damage: "5000", incentive: "20000" } })] },
        },
      },
    ]);
    expect(out.companyEntries[0]).toMatchObject({
      amount: "100000",
      fromDamage: "5000",
      fromIncentive: "20000",
      fromDeposit: "75000",
      balance: "-50000",
      damageBalance: "5000",
      incentiveBalance: "10000",
    });
  });

  it("moves 20,000 of a posted 1,00,000 নগদ order to incentive: balance and profit unchanged", () => {
    const day = { date: "2026-12-01", products: { A: { orders: [order("100")] } } };
    const before = run([day, { date: "2026-12-05" }]);
    const out = run([
      day,
      { date: "2026-12-05", fundShifts: [{ group: "g1", damage: "0", incentive: "20000" }] },
    ]);
    expect(out.month.companyPayable).toMatchObject({
      closing: before.month.companyPayable.closing,
      incentiveBalance: "10000",
      damageBalance: "10000",
    });
    expect(out.month.profit).toEqual(before.month.profit);
    expect(out.closing.companyIncentiveBalance).toBe("10000");
    expect(out.closing.cashAccounts).toEqual(before.closing.cashAccounts);
    expect(orderFundingOf(out.companyEntries, "g1")).toEqual({
      bill: "100000",
      damage: "0",
      incentive: "20000",
      deposit: "80000",
    });
    const line = companyStatement(out.companyEntries).at(-1);
    expect(line).toMatchObject({
      kind: "fundShift",
      credit: "0",
      debit: "0",
      cash: "-20000",
      incentive: "20000",
      balance: "-50000",
    });
  });

  it("refuses more than the bill or more than a part holds, and gives money back freely", () => {
    const base = { bill: "100000", available: { damage: "0", incentive: "30000" } };
    const current = { damage: "0", incentive: "20000" };
    const shift = (wanted: { damage: string; incentive: string }) =>
      orderFundShift({ ...base, current, wanted });
    expect(shift({ damage: "0", incentive: "50000" })).toMatchObject({
      ok: true,
      incentive: "30000",
    });
    expect(shift({ damage: "0", incentive: "50000.01" })).toEqual({
      ok: false,
      reason: "incentive",
    });
    expect(shift({ damage: "1", incentive: "0" })).toEqual({ ok: false, reason: "damage" });
    expect(shift({ damage: "0", incentive: "100001" })).toEqual({ ok: false, reason: "bill" });
    expect(shift({ damage: "0", incentive: "5000" })).toMatchObject({
      ok: true,
      incentive: "-15000",
    });
    expect(shift({ damage: "0", incentive: "20000.00" })).toMatchObject({
      ok: true,
      incentive: "0",
    });
  });

  it("accepts the bill as shown (2 decimals) without going beyond the exact one", () => {
    const preview = orderFundingPreview("333.335", { incentive: "333.34" }, { incentive: "1000" });
    expect(preview).toEqual({ ok: true, damage: "0", incentive: "333.335", deposit: "0" });
  });

  it("swaps a full bill from one part to the other", () => {
    expect(
      orderFundShift({
        bill: "100",
        current: { damage: "0", incentive: "100" },
        wanted: { damage: "100", incentive: "0" },
        available: { damage: "100", incentive: "0" },
      }),
    ).toEqual({ ok: true, damage: "100", incentive: "-100" });
  });

  it("spreads the amounts over the lines, none beyond its bill", () => {
    expect(splitFundsOverLines(["100", "0", "50"], { damage: "30", incentive: "90" })).toEqual([
      { damage: "30", incentive: "70" },
      { damage: "0", incentive: "0" },
      { damage: "0", incentive: "20" },
    ]);
  });

  it("offers only what no later day needs", () => {
    const out = run([
      { date: "2026-12-01", products: { A: { orders: [order("1")] } } },
      {
        date: "2026-12-03",
        products: { A: { orders: [order("30", { fundAmounts: { incentive: "25000" } })] } },
      },
      { date: "2026-12-04", money: [{ kind: "companyIncentiveReceipt", amount: "8000" }] },
    ]);
    const opening = { damage: "10000", incentive: "30000" };
    const room = (from: string) => fundHeadroom(out.companyEntries, opening, from).incentive;
    expect(room("2026-12-01")).toBe("5000");
    expect(room("2026-12-04")).toBe("13000");
  });
});
