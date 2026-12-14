import type { OrderTarget } from "@bsd/contracts";
import { describe, expect, it } from "vitest";
import { isPastRange, targetsForRange } from "./range-targets";

const target = (id: string, startDate: string, endDate: string, extra: Partial<OrderTarget> = {}) =>
  ({
    id,
    companyId: "c1",
    kind: "overall",
    products: [],
    amount: "100000",
    quantityCartons: null,
    startDate,
    endDate,
    showOnDashboard: true,
    status: "active",
    progress: {
      ordered: "0",
      remaining: "100000",
      ratio: "0",
      daysLeft: 0,
      daysTotal: 30,
      status: "overdue",
    },
    createdAt: "",
    updatedAt: "",
    ...extra,
  }) as OrderTarget;

const november = { from: "2026-11-01", to: "2026-11-30" };

describe("isPastRange", () => {
  it("is past only when the range ends before today", () => {
    expect(isPastRange(november, "2026-12-08")).toBe(true);
    expect(isPastRange({ from: "2026-12-01", to: "2026-12-08" }, "2026-12-08")).toBe(false);
    expect(isPastRange({ from: "2026-12-08", to: "2026-12-08" }, "2026-12-08")).toBe(false);
  });
});

describe("targetsForRange", () => {
  it("keeps targets that ran on any day of the range", () => {
    const ended = [
      target("inside", "2026-11-05", "2026-11-20"),
      target("overlapStart", "2026-10-20", "2026-11-01"),
      target("before", "2026-10-01", "2026-10-31"),
    ];
    const live = [target("overlapEnd", "2026-11-30", "2026-12-20")];
    expect(targetsForRange(live, ended, november).map((t) => t.id)).toEqual([
      "overlapEnd",
      "inside",
    ]);
  });

  it("leaves out archived and unpinned targets", () => {
    const ended = [
      target("archived", "2026-11-01", "2026-11-30", { status: "archived" }),
      target("unpinned", "2026-11-01", "2026-11-30", { showOnDashboard: false }),
      target("pinned", "2026-11-01", "2026-11-30"),
    ];
    expect(targetsForRange([], ended, november).map((t) => t.id)).toEqual(["pinned"]);
  });

  it("shows at most two", () => {
    const ended = ["a", "b", "c"].map((id) => target(id, "2026-11-01", "2026-11-30"));
    expect(targetsForRange([], ended, november)).toHaveLength(2);
  });

  it("is empty when no target ran in the range", () => {
    expect(targetsForRange([], [target("dec", "2026-12-01", "2026-12-31")], november)).toEqual([]);
  });
});
