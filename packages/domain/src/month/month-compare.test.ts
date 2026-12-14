import { describe, expect, it } from "vitest";
import { toDecimal } from "../decimal";
import type { SrProductSales } from "./day-summary";
import { figureChange, productSalesTotals, salesMoneyTotals } from "./month-compare";
import type { ProductId, StaffId } from "./types";

const row = (
  srId: string,
  productId: string,
  issued: string,
  returned: string,
  issuedValue: string,
  returnValue: string,
): SrProductSales => ({
  srId: srId as StaffId,
  productId: productId as ProductId,
  issued,
  returned,
  delivered: toDecimal(issued).sub(toDecimal(returned)).toString(),
  damaged: "0",
  issuedValue,
  returnValue,
  totalSales: toDecimal(issuedValue).sub(toDecimal(returnValue)).toFixed(2),
  damageSaleValue: "0.00",
  commission: "10.00",
  salesProfit: "5.50",
});

describe("month compare (D168)", () => {
  it("gives খ − ক and the change against |ক| to one place", () => {
    expect(figureChange("1000", "1250.5")).toEqual({
      a: "1000.00",
      b: "1250.50",
      diff: "250.50",
      percent: "25.1",
    });
    expect(figureChange("-200", "-100")).toEqual({
      a: "-200.00",
      b: "-100.00",
      diff: "100.00",
      percent: "50.0",
    });
    expect(figureChange("300", "0")).toMatchObject({ diff: "-300.00", percent: "-100.0" });
  });

  it("has no percent when month ক is zero", () => {
    expect(figureChange("0", "500")).toEqual({
      a: "0.00",
      b: "500.00",
      diff: "500.00",
      percent: null,
    });
  });

  it("keeps quantities unrounded", () => {
    expect(figureChange("24", "30.5", false)).toEqual({
      a: "24",
      b: "30.5",
      diff: "6.5",
      percent: "27.1",
    });
  });

  it("adds every SR's rows of a product and totals the taka", () => {
    const rows = [
      row("sr1", "p1", "48", "6", "960.00", "120.00"),
      row("sr2", "p2", "12", "0", "300.00", "0.00"),
      row("sr2", "p1", "24", "2", "480.00", "40.00"),
    ];
    const products = productSalesTotals(rows);
    expect(products.map((p) => p.productId)).toEqual(["p1", "p2"]);
    expect(products[0]).toMatchObject({
      issued: "72",
      returned: "8",
      delivered: "64",
      issuedValue: "1440.00",
      returnValue: "160.00",
      totalSales: "1280.00",
      commission: "20.00",
      salesProfit: "11.00",
    });
    expect(salesMoneyTotals(rows)).toEqual({
      issuedValue: "1740.00",
      returnValue: "160.00",
      totalSales: "1580.00",
      damageSaleValue: "0.00",
      commission: "30.00",
      salesProfit: "16.50",
    });
  });
});
