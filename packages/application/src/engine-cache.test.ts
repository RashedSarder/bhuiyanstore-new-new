import { computeMonth, type MonthInput } from "@bsd/domain";
import { afterEach, describe, expect, it } from "vitest";
import { clearEngineCache, computeMonthCached, contentKey, engineRange } from "./engine-cache";

const input = (amount: string): MonthInput => ({
  products: [],
  opening: { products: {}, cashAccounts: { cash: "1000" } },
  days: [
    {
      date: "2026-12-01",
      defaultCashAccount: "cash",
      money: [{ kind: "expense", amount, category: "rent" }],
    },
  ],
});

/** A client without `$disconnect`, like an interactive transaction: no fingerprint read. */
const txLike = {} as never;

afterEach(() => {
  clearEngineCache();
  delete process.env.BSD_ENGINE_CACHE;
});

describe("contentKey", () => {
  it("is equal for equal content and differs for any change", () => {
    expect(contentKey(input("100"))).toBe(contentKey(input("100")));
    expect(contentKey(input("100"))).not.toBe(contentKey(input("100.5")));
  });

  it("tells a key holding undefined from a missing key", () => {
    expect(contentKey({ a: undefined })).not.toBe(contentKey({}));
    expect(contentKey([undefined])).not.toBe(contentKey([null]));
  });
});

describe("computeMonthCached", () => {
  it("returns exactly what computeMonth returns, also when reused", () => {
    const expected = computeMonth(input("250"));
    expect(computeMonthCached(input("250"))).toEqual(expected);
    expect(computeMonthCached(input("250"))).toEqual(expected);
  });

  it("hands out copies: editing a result never changes the next one", () => {
    const first = computeMonthCached(input("250"));
    const expected = structuredClone(first);
    (first.days as unknown[]).length = 0;
    (first.closing as { companyPayable: string }).companyPayable = "999";
    expect(computeMonthCached(input("250"))).toEqual(expected);
  });

  it("recalculates for a changed input", () => {
    const a = computeMonthCached(input("100"));
    const b = computeMonthCached(input("300"));
    expect(b).toEqual(computeMonth(input("300")));
    expect(b).not.toEqual(a);
  });

  it("can be turned off", () => {
    process.env.BSD_ENGINE_CACHE = "off";
    expect(computeMonthCached(input("100"))).toEqual(computeMonth(input("100")));
  });
});

describe("engineRange", () => {
  const request = (amount: string, loads: { count: number }) => ({
    db: txLike,
    tenantId: "t",
    companyId: "c",
    from: "2026-12-01",
    to: "2026-12-01",
    opening: input(amount).opening,
    load: async () => {
      loads.count += 1;
      return input(amount);
    },
  });

  it("always reads the rows inside a transaction, and still matches computeMonth", async () => {
    const loads = { count: 0 };
    const first = await engineRange(request("100", loads));
    const second = await engineRange(request("100", loads));
    expect(loads.count).toBe(2);
    expect(first.output).toEqual(computeMonth(input("100")));
    expect(second).toEqual(first);
    expect(second.input).not.toBe(first.input);
  });
});
