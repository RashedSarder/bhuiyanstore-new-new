import { describe, expect, it } from "vitest";
import { orderBatchCostPrice } from "./batch-lots";
import {
  stockEntryAmount,
  stockEntryCartonParts,
  stockEntryOrderCartons,
  sumCartons,
} from "./stock-entry-display";

describe("stockEntryAmount", () => {
  it("bills an order as pieces × carton rate ÷ carton size", () => {
    expect(
      stockEntryAmount({
        kind: "order",
        pieces: "48",
        cartonRate: "1200",
        piecesPerCarton: "24",
        costPrice: null,
        unitPrice: null,
      }),
    ).toBe("2400.00");
  });

  it("values a receipt at cost × pieces", () => {
    expect(
      stockEntryAmount({
        kind: "receipt",
        pieces: "10",
        cartonRate: null,
        piecesPerCarton: "24",
        costPrice: "5.5",
        unitPrice: null,
      }),
    ).toBe("55.00");
  });

  it("values a receipt's free pieces too, so it equals the order bill", () => {
    // 5 cartons of 12 at 3600 = 18,000 for 60 paid + 5 free; batch cost = 18000 / 65.
    expect(
      stockEntryAmount({
        kind: "receipt",
        pieces: "60",
        freePieces: "5",
        cartonRate: null,
        piecesPerCarton: "12",
        costPrice: orderBatchCostPrice({
          paid: "60",
          free: "5",
          cartonRate: "3600",
          piecesPerCarton: "12",
        }),
        unitPrice: null,
      }),
    ).toBe("18000.00");
  });

  it("treats incentive as zero value", () => {
    expect(
      stockEntryAmount({
        kind: "incentive",
        pieces: "24",
        cartonRate: null,
        piecesPerCarton: "24",
        costPrice: "5",
        unitPrice: null,
      }),
    ).toBe("0");
  });
});

describe("stockEntryCartonParts", () => {
  it("keeps cartons and loose pieces separate", () => {
    expect(stockEntryCartonParts("50", "24")).toEqual({ cartons: "2", loosePieces: "2" });
    expect(sumCartons(["2", "1"])).toBe("3");
  });

  it("treats all quantity as loose when carton size is unknown", () => {
    expect(stockEntryCartonParts("50", null)).toEqual({ cartons: "0", loosePieces: "50" });
  });
});

describe("stockEntryOrderCartons", () => {
  it("counts whole cartons toward a product-wise target (D115)", () => {
    expect(stockEntryOrderCartons("50", "24")).toBe("2");
    expect(stockEntryOrderCartons("24", "24")).toBe("1");
    expect(stockEntryOrderCartons("10", null)).toBe("0");
    expect(
      sumCartons([stockEntryOrderCartons("48", "24"), stockEntryOrderCartons("24", "12")]),
    ).toBe("4");
  });
});
