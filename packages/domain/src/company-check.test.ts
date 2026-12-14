import { describe, expect, it } from "vitest";
import { checkDueRemaining, checkIsCompleted, checkLedger, checkShifts } from "./company-check";

describe("checkDueRemaining", () => {
  it("sums charges minus payments", () => {
    expect(checkDueRemaining(["1000.00", "500.50"], ["200.00"])).toBe("1300.50");
  });

  it("floors at zero for display", () => {
    expect(checkDueRemaining(["100"], ["100", "1"])).toBe("0.00");
  });

  it("is zero with no rows", () => {
    expect(checkDueRemaining([], [])).toBe("0.00");
  });
});

describe("checkIsCompleted", () => {
  it("needs at least one charge and zero remaining", () => {
    expect(checkIsCompleted([], [])).toBe(false);
    expect(checkIsCompleted(["100"], [])).toBe(false);
    expect(checkIsCompleted(["100"], ["100"])).toBe(true);
    expect(checkIsCompleted(["100", "50"], ["150"])).toBe(true);
  });
});

describe("checkLedger (D145)", () => {
  it("orders by date then creation and keeps the running due", () => {
    const lines = checkLedger([
      { kind: "payment", date: "2026-11-10", order: 3, amount: "400.00" },
      { kind: "charge", date: "2026-11-02", order: 1, amount: "1000.00" },
      { kind: "charge", date: "2026-11-10", order: 2, amount: "250.50" },
      { kind: "payment", date: "2026-11-20", order: 4, amount: "850.50" },
    ]);
    expect(lines.map((line) => [line.date, line.kind, line.balance])).toEqual([
      ["2026-11-02", "charge", "1000.00"],
      ["2026-11-10", "charge", "1250.50"],
      ["2026-11-10", "payment", "850.50"],
      ["2026-11-20", "payment", "0.00"],
    ]);
  });

  it("is empty for an unused cheque", () => {
    expect(checkLedger([])).toEqual([]);
  });
});

describe("checkLedger shifts (D165)", () => {
  it("adds a share moved in and subtracts a share moved out", () => {
    const lines = checkLedger([
      { kind: "charge", date: "2026-12-01", order: 1, amount: "1000.00" },
      { kind: "payment", date: "2026-12-02", order: 2, amount: "100.00" },
      { kind: "shiftOut", date: "2026-12-03", order: 3, amount: "400.00" },
      { kind: "shiftIn", date: "2026-12-04", order: 4, amount: "50.00" },
    ]);
    expect(lines.map((line) => line.balance)).toEqual(["1000.00", "900.00", "500.00", "550.00"]);
  });
});

describe("checkShifts (D165)", () => {
  it("moves part of one cheque's share onto a new cheque", () => {
    expect(
      checkShifts(
        [{ companyCheckId: "a", amount: "1000.00" }],
        [
          { companyCheckId: "a", amount: "600.00" },
          { companyCheckId: "b", amount: "400.00" },
        ],
      ),
    ).toEqual({
      ok: true,
      shifts: [
        { companyCheckId: "a", amount: "-400.00" },
        { companyCheckId: "b", amount: "400.00" },
      ],
    });
  });

  it("drops a cheque left out of the wanted shares", () => {
    const result = checkShifts(
      [
        { companyCheckId: "a", amount: "600.00" },
        { companyCheckId: "b", amount: "400.00" },
      ],
      [{ companyCheckId: "b", amount: "1000.00" }],
    );
    expect(result).toEqual({
      ok: true,
      shifts: [
        { companyCheckId: "a", amount: "-600.00" },
        { companyCheckId: "b", amount: "600.00" },
      ],
    });
  });

  it("refuses a different total, a negative share, a repeated cheque or no change", () => {
    const current = [{ companyCheckId: "a", amount: "1000.00" }];
    expect(checkShifts(current, [{ companyCheckId: "a", amount: "999.00" }])).toEqual({
      ok: false,
      reason: "total",
    });
    expect(
      checkShifts(current, [
        { companyCheckId: "a", amount: "1100.00" },
        { companyCheckId: "b", amount: "-100.00" },
      ]),
    ).toEqual({ ok: false, reason: "negative" });
    expect(
      checkShifts(current, [
        { companyCheckId: "a", amount: "500.00" },
        { companyCheckId: "a", amount: "500.00" },
      ]),
    ).toEqual({ ok: false, reason: "duplicate" });
    expect(checkShifts(current, [{ companyCheckId: "a", amount: "1000.00" }])).toEqual({
      ok: false,
      reason: "unchanged",
    });
  });
});
