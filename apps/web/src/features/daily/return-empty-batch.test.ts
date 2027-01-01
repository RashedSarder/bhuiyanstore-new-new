import type { DayView } from "@bsd/contracts";
import { describe, expect, it } from "vitest";
import {
  batchOverdrawn,
  batchStockRemaining,
  defaultReturnBatch,
  productBatchesForReturn,
  upsertEntry,
  type LineDraft,
} from "./dsr-sheet-entry";

const dsr = { id: "d1", name: "DSR" };

function viewOf(batches: { key: string; seq: number; quantity: string }[]): DayView {
  return {
    products: [
      {
        productId: "p1",
        piecesPerCarton: "10",
        costPrice: "8",
        salePrice: "10",
        batches: batches.map((b) => ({ ...b, costPrice: "8", salePrice: "10" })),
        lots: [],
      },
    ],
    persons: [
      { productId: "p1", staffId: "d1", allocations: [{ key: "b1", seq: 1, quantity: "100" }] },
    ],
  } as unknown as DayView;
}

const issued: LineDraft = {
  id: "l1",
  dsrStaffId: "d1",
  dsrStaffName: "DSR",
  productId: "p1",
  batchKey: "b1",
  issuedCartons: "10",
  issuedPieces: "",
  returnedCartons: "",
  returnedPieces: "",
  damaged: "",
  commission: "",
  salePrice: "9",
  entryStatus: "active",
};

const optionsOf = (view: DayView, draft: LineDraft[], baseline: LineDraft[]) =>
  view.products.flatMap((p) => productBatchesForReturn(p, view, "d1", draft, baseline, []));

const returnFive = (lines: LineDraft[]) =>
  upsertEntry({ lines, handedOver: "" }, "firot", {
    dsr,
    productId: "p1",
    batchKey: "b1",
    pieces: "5",
  }).lines;

describe("ফেরত on an empty batch (D172)", () => {
  it("offers a batch the draft emptied and takes the return", () => {
    const view = viewOf([{ key: "b1", seq: 1, quantity: "100" }]);
    const options = optionsOf(view, [issued], []);
    expect(options.map((b) => [b.key, b.quantity])).toEqual([["b1", "0"]]);
    const next = returnFive([issued]);
    expect(next).toHaveLength(1);
    expect(batchStockRemaining(view, next, [], "p1", "b1")).toBe("5");
  });

  it("offers a posted batch the day view has dropped, and starts on it", () => {
    const view = viewOf([{ key: "b2", seq: 2, quantity: "50" }]);
    const options = optionsOf(view, [issued], [issued]);
    expect(options.map((b) => [b.key, b.seq, b.quantity, b.salePrice])).toEqual([
      ["b1", 1, "0", "9"],
      ["b2", 2, "50", "10"],
    ]);
    expect(defaultReturnBatch(options, "p1", "d1", [issued])?.key).toBe("b1");
    expect(defaultReturnBatch(options, "p1", "other", [issued])?.key).toBe("b2");
  });

  it("puts a later day's return into the running batch (none of the product on the sheet)", () => {
    // b1 was sold out on an earlier day, so the view no longer has it.
    const view = viewOf([
      { key: "b2", seq: 2, quantity: "50" },
      { key: "b3", seq: 3, quantity: "80" },
    ]);
    const batch = defaultReturnBatch(optionsOf(view, [], []), "p1", "d1", []);
    expect(batch?.key).toBe("b2");
    const { lines } = upsertEntry({ lines: [], handedOver: "" }, "firot", {
      dsr,
      productId: "p1",
      batchKey: "b2",
      pieces: "5",
    });
    expect(batchStockRemaining(view, lines, [], "p1", "b2")).toBe("55");
    expect(batchOverdrawn(view, lines, [], "p1", "b2")).toBe(false);
  });

  it("uses the newest batch for a later day's return when none has stock", () => {
    const view = viewOf([{ key: "b3", seq: 3, quantity: "0" }]);
    expect(defaultReturnBatch(optionsOf(view, [], []), "p1", "d1", [])?.key).toBe("b3");
  });

  it("refuses only a higher take, not a return on a short batch", () => {
    const view = viewOf([{ key: "b1", seq: 1, quantity: "-20" }]);
    expect(batchOverdrawn(view, returnFive([issued]), [issued], "p1", "b1")).toBe(false);
    const more = [{ ...issued, issuedPieces: "1" }];
    expect(batchOverdrawn(view, more, [issued], "p1", "b1")).toBe(true);
  });

  it("checks a lowered return like a সামারি", () => {
    const view = viewOf([{ key: "b1", seq: 1, quantity: "0" }]);
    const posted = returnFive([issued]);
    expect(batchOverdrawn(view, [issued], posted, "p1", "b1")).toBe(true);
  });
});
