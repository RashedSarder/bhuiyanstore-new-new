import { computeMonth, type MonthInput } from "@bsd/domain";
import { afterEach, describe, expect, it } from "vitest";
import {
  clearEngineCache,
  computeMonthCached,
  contentKey,
  copyPlain,
  engineRange,
} from "./engine-cache";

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

/**
 * Fake clients whose fingerprint read returns `rows.fp`. The root client has `$disconnect`; an
 * interactive transaction client does not.
 */
const rows = { fp: "v1" };
const fingerprintRead = async () => [{ fp: rows.fp }];
const rootLike = { $disconnect: async () => undefined, $queryRaw: fingerprintRead } as never;
const txLike = { $queryRaw: fingerprintRead } as never;

afterEach(() => {
  clearEngineCache();
  rows.fp = "v1";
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

describe("copyPlain", () => {
  it("copies an engine result exactly as structuredClone does, sharing no object", () => {
    const value = { input: input("250"), output: computeMonth(input("250")), gone: undefined };
    const copy = copyPlain(value);
    expect(copy).toStrictEqual(structuredClone(value));
    expect(contentKey(copy)).toBe(contentKey(value));
    expect(copy.output.days).not.toBe(value.output.days);
    expect(copy.output.days[0]).not.toBe(value.output.days[0]);
    expect(copy.input.opening.cashAccounts).not.toBe(value.input.opening.cashAccounts);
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
  const request = (
    db: never,
    amount: string,
    loads: { count: number },
    load: () => Promise<MonthInput> = async () => input(amount),
  ) => ({
    db,
    tenantId: "t",
    companyId: "c",
    from: "2026-12-01",
    to: "2026-12-01",
    opening: input(amount).opening,
    load: async () => {
      loads.count += 1;
      return load();
    },
  });

  it("reads the rows once while the fingerprint is unchanged, and again after a change", async () => {
    const loads = { count: 0 };
    const first = await engineRange(request(rootLike, "100", loads));
    const second = await engineRange(request(rootLike, "100", loads));
    expect(loads.count).toBe(1);
    expect(first.output).toEqual(computeMonth(input("100")));
    expect(second).toEqual(first);
    expect(second.input).not.toBe(first.input);
    rows.fp = "v2";
    await engineRange(request(rootLike, "100", loads));
    expect(loads.count).toBe(2);
  });

  it("shares one read between requests that start together", async () => {
    const loads = { count: 0 };
    const results = await Promise.all(
      Array.from({ length: 12 }, () => engineRange(request(rootLike, "100", loads))),
    );
    expect(loads.count).toBe(1);
    const expected = computeMonth(input("100"));
    for (const result of results) expect(result.output).toEqual(expected);
    // Each request still gets its own copy.
    expect(results[0]?.output).not.toBe(results[1]?.output);
  });

  it("does not hand a failed read to the requests waiting on it", async () => {
    const loads = { count: 0 };
    let fail = true;
    const flaky = async () => {
      // Yield first, so the second request starts while the first read is in flight.
      await Promise.resolve();
      if (fail) {
        fail = false;
        throw new Error("connection reset");
      }
      return input("100");
    };
    const [first, second] = await Promise.allSettled([
      engineRange(request(rootLike, "100", loads, flaky)),
      engineRange(request(rootLike, "100", loads, flaky)),
    ]);
    expect(first.status).toBe("rejected");
    expect(second.status).toBe("fulfilled");
    if (second.status === "fulfilled") {
      expect(second.value.output).toEqual(computeMonth(input("100")));
    }
    // The failure is not kept: a later request reads again (and hits the second read's entry).
    await engineRange(request(rootLike, "100", loads));
    expect(loads.count).toBe(2);
  });

  it("never stores rows read inside a transaction", async () => {
    const loads = { count: 0 };
    const first = await engineRange(request(txLike, "100", loads));
    const second = await engineRange(request(txLike, "100", loads));
    expect(loads.count).toBe(2);
    expect(first.output).toEqual(computeMonth(input("100")));
    expect(second).toEqual(first);
    // Nor does a root request reuse them.
    await engineRange(request(rootLike, "100", loads));
    expect(loads.count).toBe(3);
  });

  it("lets a transaction reuse committed rows only while its fingerprint matches", async () => {
    const loads = { count: 0 };
    const stored = await engineRange(request(rootLike, "100", loads));
    const reused = await engineRange(request(txLike, "100", loads));
    expect(loads.count).toBe(1);
    expect(reused).toEqual(stored);
    // The transaction wrote a row of this range: its own view has a new fingerprint.
    rows.fp = "v1+own-write";
    await engineRange(request(txLike, "100", loads));
    expect(loads.count).toBe(2);
  });

  it("does not let a transaction wait on a root read in flight", async () => {
    const loads = { count: 0 };
    await Promise.all([
      engineRange(request(rootLike, "100", loads)),
      engineRange(request(txLike, "100", loads)),
    ]);
    expect(loads.count).toBe(2);
  });
});
