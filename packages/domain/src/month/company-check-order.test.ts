import { describe, expect, it } from "vitest";
import { companyStatement } from "./company-statement";
import { computeMonth } from "./compute-month";

describe("D129 cheque-funded orders", () => {
  it("does not raise companyPayable for paidByCheck orders", () => {
    const out = computeMonth({
      products: [{ id: "p1", piecesPerCarton: "12" }],
      opening: {
        products: {
          p1: {
            stock: "0",
            dueFromCompany: "0",
            orderPrice: "10",
            costPrice: "8",
            salePrice: "12",
          },
        },
        companyPayable: "0",
      },
      days: [
        {
          date: "2026-03-01",
          products: {
            p1: {
              orders: [
                {
                  pieces: "24",
                  cartonRate: "120",
                  piecesPerCarton: "12",
                  paidByCheck: true,
                },
              ],
            },
          },
        },
      ],
    });
    expect(out.closing.companyPayable).toBe("0");
    expect(out.month.companyPayable.closing).toBe("0");
    expect(out.month.companyPayable.orders).toBe("240");
    // Undelivered goods still tracked.
    expect(out.closing.products.p1?.dueFromCompany).toBe("24");
  });

  it("still raises companyPayable for cash orders", () => {
    const out = computeMonth({
      products: [{ id: "p1", piecesPerCarton: "12" }],
      opening: {
        products: {
          p1: {
            stock: "0",
            dueFromCompany: "0",
            orderPrice: "10",
            costPrice: "8",
            salePrice: "12",
          },
        },
        companyPayable: "0",
      },
      days: [
        {
          date: "2026-03-01",
          products: {
            p1: {
              orders: [{ pieces: "24", cartonRate: "120", piecesPerCarton: "12" }],
            },
          },
        },
      ],
    });
    expect(out.closing.companyPayable).toBe("240");
  });

  it("companyCheckPayment lowers cash book but not companyPayable", () => {
    const out = computeMonth({
      products: [{ id: "p1", piecesPerCarton: "12" }],
      opening: {
        products: { p1: { stock: "0", dueFromCompany: "0" } },
        companyPayable: "500",
        cashAccounts: { cash: "1000" },
      },
      days: [
        {
          date: "2026-03-01",
          money: [{ kind: "companyCheckPayment", amount: "200", account: "cash" }],
        },
      ],
    });
    expect(out.closing.companyPayable).toBe("500");
    expect(out.closing.cashAccounts?.cash).toBe("800");
  });

  it("D166: shows cheque orders and repayments on the statement with the cheque due", () => {
    const out = computeMonth({
      products: [{ id: "p1", piecesPerCarton: "12" }],
      opening: {
        products: { p1: { stock: "0", dueFromCompany: "0", orderPrice: "10" } },
        companyPayable: "100",
        companyCheckDue: "50",
        cashAccounts: { cash: "1000" },
      },
      days: [
        {
          date: "2026-03-01",
          products: {
            p1: {
              orders: [
                { pieces: "24", cartonRate: "120", piecesPerCarton: "12", paidByCheck: true },
              ],
            },
          },
        },
        {
          date: "2026-03-02",
          money: [{ kind: "companyCheckPayment", amount: "90", account: "cash", ref: "C-1" }],
        },
      ],
    });
    expect(out.month.companyPayable).toMatchObject({
      closing: "100",
      checkDueOpening: "50",
      checkOrders: "240",
      checkPayments: "90",
      checkDueClosing: "200",
    });
    expect(out.closing.companyCheckDue).toBe("200");
    const lines = companyStatement(out.companyEntries, out.month.companyPayable.checkDueOpening);
    expect(
      lines.map((line) => [
        line.kind,
        line.credit,
        line.debit,
        line.check,
        line.balance,
        line.checkDue,
        line.totalOwed,
      ]),
    ).toEqual([
      ["order", "240", "0", "240", "100", "290", "390"],
      ["checkPayment", "0", "90", "0", "100", "200", "300"],
    ]);
  });
});
