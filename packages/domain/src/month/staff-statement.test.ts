import { describe, expect, it } from "vitest";
import { salaryPreview } from "./payroll";
import { staffNet, staffStatementView } from "./staff-statement";

describe("staff statement view (D163)", () => {
  it("adds the owed buckets on one side and what we owe on the other", () => {
    const net = staffNet({ advance: "100", loan: "50", shortage: "25", credit: "10" });
    expect(net.owesUs.toString()).toBe("175");
    expect(net.weOwe.toString()).toBe("10");
  });

  it("tracks আমাদের পাওনা line by line and sums what rose and what was cleared", () => {
    const view = staffStatementView({
      opening: { advance: "500", salaryPayable: "8737" },
      lines: [
        // অগ্রিম 1,000 given
        { balances: { advance: "1500", salaryPayable: "8737" } },
        // শর্ট 200
        { balances: { advance: "1500", shortage: "200", salaryPayable: "8737" } },
        // last month's salary paid: আমাদের পাওনা unchanged
        { balances: { advance: "1500", shortage: "200" } },
        // 1,700 recovered from salary
        { balances: {} },
      ],
    });
    expect(view.openingOwesUs).toBe("500");
    expect(view.lines.map((l) => [l.owesUs, l.owesUsChange])).toEqual([
      ["1500", "1000"],
      ["1700", "200"],
      ["1700", "0"],
      ["0", "-1700"],
    ]);
    expect(view).toMatchObject({ owesUsAdded: "1200", owesUsCleared: "1700", closingOwesUs: "0" });
  });

  it("keeps the opening as the closing when there are no lines", () => {
    const view = staffStatementView({ opening: { srLoan: "300" }, lines: [] });
    expect(view).toMatchObject({ openingOwesUs: "300", closingOwesUs: "300", owesUsAdded: "0" });
  });
});

describe("salary preview on the বিবরণী (D163)", () => {
  it("before payroll: salary − absent fee − আমাদের পাওনা = ক্যাশ পাবে", () => {
    expect(salaryPreview({ salary: "11000", absent: "366.66", owed: { shortage: "360" } })).toEqual(
      {
        salary: "11000",
        bonus: "0",
        absent: "366.66",
        owed: "360",
        recovery: "360",
        cash: "10273.34",
        paid: "0",
        remaining: "10273.34",
        carry: "0",
      },
    );
  });

  it("takes at most the salary after the absent fee; the rest carries forward", () => {
    expect(
      salaryPreview({ salary: "5000", absent: "1000", owed: { advance: "3000", loan: "2500" } }),
    ).toMatchObject({ owed: "5500", recovery: "4000", cash: "0", carry: "1500" });
  });

  it("after payroll: the run's bonus and recovery, minus what was paid, leaves nothing", () => {
    // November: 11,000 + 500 bonus, 2,763 recovered, 8,737 paid on 9 December.
    expect(
      salaryPreview({
        salary: "11000",
        absent: "0",
        bonus: "500",
        owed: { advance: "1000", shortage: "1763" },
        recovery: { advance: "1000", loan: "0", shortage: "1763" },
        paid: "8737",
      }),
    ).toMatchObject({ recovery: "2763", cash: "8737", paid: "8737", remaining: "0", carry: "0" });
  });
});
