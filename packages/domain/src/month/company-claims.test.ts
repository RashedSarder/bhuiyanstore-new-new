import { describe, expect, it } from "vitest";
import { companyClaimLedger } from "./company-claims";
import { monthKhorochTotal, monthNetProfit } from "./monthly-summary";

describe("company claims and receipts (D164)", () => {
  it("keeps a running pending per type; a date's claims come before its receipts", () => {
    const ledger = companyClaimLedger([
      { id: "r1", date: "2026-12-05", type: "incentive", side: "receipt", amount: "5000" },
      { id: "c1", date: "2026-12-02", type: "incentive", side: "claim", amount: "17751" },
      { id: "d1", date: "2026-12-03", type: "damage", side: "claim", amount: "2400.5" },
      { id: "c2", date: "2026-12-05", type: "incentive", side: "claim", amount: "1000" },
      { id: "r2", date: "2026-12-08", type: "damage", side: "receipt", amount: "2400.5" },
    ]);
    expect(ledger.lines.map((l) => [l.id, l.amount, l.pendingAfter])).toEqual([
      ["c1", "17751.00", "17751.00"],
      ["d1", "2400.50", "2400.50"],
      ["c2", "1000.00", "18751.00"],
      ["r1", "5000.00", "13751.00"],
      ["r2", "2400.50", "0.00"],
    ]);
    expect(ledger.incentive).toEqual({
      claimed: "18751.00",
      received: "5000.00",
      pending: "13751.00",
    });
    expect(ledger.damage).toEqual({ claimed: "2400.50", received: "2400.50", pending: "0.00" });
    expect(ledger.short).toBeNull();
  });

  it("reports the first date a type receives more than it is owed", () => {
    const ledger = companyClaimLedger([
      { id: "c1", date: "2026-12-02", type: "damage", side: "claim", amount: "100" },
      { id: "r1", date: "2026-12-01", type: "damage", side: "receipt", amount: "50" },
    ]);
    expect(ledger.short).toEqual({ type: "damage", date: "2026-12-01" });
    expect(ledger.damage.pending).toBe("50.00");
  });

  it("refuses a zero or negative amount", () => {
    expect(() =>
      companyClaimLedger([
        { id: "x", date: "2026-12-01", type: "damage", side: "claim", amount: "0" },
      ]),
    ).toThrow(RangeError);
  });
});

describe("মাসিক সারসংক্ষেপ নিট লাভ with received incentive (D164)", () => {
  const khoroch = {
    operating: "1000",
    categories: [{ categoryId: "rent", amount: "500" }],
    audit: "200",
    staffTotal: "3000",
  };

  it("adds the incentive received that month to the profit", () => {
    expect(monthKhorochTotal(khoroch)).toBe("4700.00");
    expect(monthNetProfit("10000", khoroch)).toBe("5300.00");
    expect(monthNetProfit("10000", khoroch, "1250.50")).toBe("6550.50");
  });
});
