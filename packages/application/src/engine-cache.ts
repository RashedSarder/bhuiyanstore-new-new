import { createHash } from "node:crypto";
import { computeMonth, type MonthInput, type MonthOutput } from "@bsd/domain";
import type { AppContext, Tx } from "./context";

/**
 * T20: in-process reuse of month-engine runs, to save server CPU (Vercel Active CPU). Nothing
 * here changes a figure: a reused run is the same `computeMonth` result for the same posted facts.
 *
 * Two levels, both per server instance (no Redis, T19 stands):
 * 1. Engine memo: `computeMonth` is a pure function of its input, so its output is reused for an
 *    input with the same content hash. Always correct, also inside a write transaction.
 * 2. Range reuse: the input itself (the posted documents for a company and date range) is reused
 *    while a fingerprint of every row it is read from is unchanged. The fingerprint is each source
 *    table's row count plus a hash of every row's id and `xmin` (the transaction that last wrote
 *    it), so any insert, update, delete or status change gives a new fingerprint. Only the root
 *    client stores an input or shares a read in flight: inside a transaction the reader may see
 *    its own uncommitted rows. A transaction may reuse a stored input whose fingerprint matches
 *    its own view, so a posting replays only the months it changed.
 *
 * Every value handed out is a private copy, so a caller that sorts or edits a result can never
 * change what the next request reads. `BSD_ENGINE_CACHE=off` turns both levels off.
 */

type Db = AppContext["db"] | Tx;

/** Small least-recently-used map; an engine output for a busy month is a few MB in memory. */
class Lru<V> {
  private readonly entries = new Map<string, V>();
  constructor(private readonly max: number) {}

  get(key: string): V | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, value: V): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.max) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  clear(): void {
    this.entries.clear();
  }
}

type StoredInput = { input: MonthInput; outputKey: string };

const outputs = new Lru<MonthOutput>(24);
const inputs = new Lru<StoredInput>(24);
/**
 * Root-client range reads still in flight, by range key. Requests that start together (the
 * dashboard's twelve months, one field-day request per DSR) each replay the same earlier months;
 * the first one reads the rows and the others wait for that read instead of repeating it.
 */
const pendingInputs = new Map<string, Promise<StoredInput>>();

const enabled = () => process.env.BSD_ENGINE_CACHE !== "off";

const UNDEFINED = "\u0000undefined";

/** Content hash of a JSON-like value; a key present with `undefined` differs from a missing key. */
export function contentKey(value: unknown): string {
  const json = JSON.stringify(value, (_key, v: unknown) => (v === undefined ? UNDEFINED : v));
  return createHash("sha256").update(json).digest("base64url");
}

/** For tests: forget every reused run. */
export function clearEngineCache(): void {
  outputs.clear();
  inputs.clear();
  pendingInputs.clear();
}

/**
 * A private copy of an engine input or result. They hold only plain objects, arrays and primitives
 * (no Date, Map, Decimal or class instances; money is a string), for which this is 7-10x cheaper
 * than `structuredClone`: copying was 20-40% of the CPU of a warm read.
 */
export function copyPlain<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(copyPlain) as T;
  const copy: Record<string, unknown> = {};
  for (const key in value) copy[key] = copyPlain((value as Record<string, unknown>)[key]);
  return copy as T;
}

/** The engine output for `input` (internal shared object: never hand it out uncopied). */
function sharedOutput(input: MonthInput, key = contentKey(input)): MonthOutput {
  const hit = outputs.get(key);
  if (hit) return hit;
  const output = computeMonth(copyPlain(input));
  outputs.set(key, output);
  return output;
}

/** `computeMonth(input)`, reused for an input with the same content. */
export function computeMonthCached(input: MonthInput): MonthOutput {
  if (!enabled()) return computeMonth(input);
  return copyPlain(sharedOutput(input));
}

/** The root client has `$disconnect`; an interactive transaction client does not. */
function isRootClient(db: Db): boolean {
  return typeof (db as { $disconnect?: unknown }).$disconnect === "function";
}

type Row = { fp: string };

/**
 * One value that changes whenever any row the ledger's range input reads changes: the company's
 * products, packs, prices, batches and opening lines, the tenant's cash accounts, and the posted
 * documents (with their lines) dated inside [from, to]. Must cover every table `rangeInput` reads.
 */
async function rangeFingerprint(
  db: Db,
  tenantId: string,
  companyId: string,
  from: string,
  to: string,
): Promise<string> {
  const rows = await db.$queryRaw<Row[]>`
    SELECT concat_ws('|',
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM product t WHERE t.company_id = ${companyId}),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM product_pack t JOIN product p ON p.id = t.product_id WHERE p.company_id = ${companyId}),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM price_change t JOIN product p ON p.id = t.product_id WHERE p.company_id = ${companyId}),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM product_batch t WHERE t.company_id = ${companyId}),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM stock_entry t
        WHERE t.company_id = ${companyId} AND t.date BETWEEN ${from}::date AND ${to}::date),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM dsr_day t
        WHERE t.company_id = ${companyId} AND t.date BETWEEN ${from}::date AND ${to}::date),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM dsr_line t JOIN dsr_day d ON d.id = t.dsr_day_id
        WHERE d.company_id = ${companyId} AND d.date BETWEEN ${from}::date AND ${to}::date),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM dsr_price_split t JOIN dsr_line l ON l.id = t.line_id JOIN dsr_day d ON d.id = l.dsr_day_id
        WHERE d.company_id = ${companyId} AND d.date BETWEEN ${from}::date AND ${to}::date),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM money_entry t
        WHERE t.company_id = ${companyId} AND t.date BETWEEN ${from}::date AND ${to}::date),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM damage_event t
        WHERE t.company_id = ${companyId} AND t.date BETWEEN ${from}::date AND ${to}::date),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM company_fund_shift t
        WHERE t.company_id = ${companyId} AND t.date BETWEEN ${from}::date AND ${to}::date),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM damage_case_line t JOIN damage_event e ON e.line_id = t.id
        WHERE e.company_id = ${companyId} AND e.date BETWEEN ${from}::date AND ${to}::date),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM cash_account t WHERE t.tenant_id = ${tenantId}),
      (SELECT count(*) || ':' || coalesce(sum(hashtextextended(t.id || ':' || t.xmin::text, 0)), 0)
         FROM opening_balance_line t JOIN opening_session s ON s.id = t.session_id
        WHERE s.company_id = ${companyId})
    ) AS fp`;
  return rows[0]?.fp ?? "";
}

export type RangeRequest<I extends MonthInput> = {
  db: Db;
  tenantId: string;
  companyId: string;
  from: string;
  to: string;
  /** The range's opening; part of the key, so a different opening never reuses a run. */
  opening: unknown;
  /** Reads the range input from the database (the uncached path). */
  load: () => Promise<I>;
};

/** Shared input and output for a range (internal objects: copy before handing out). */
async function sharedRange<I extends MonthInput>(
  request: RangeRequest<I>,
): Promise<{ input: I; output: MonthOutput }> {
  const { db, tenantId, companyId, from, to } = request;
  const root = isRootClient(db);
  // The fingerprint is read before the rows: a write landing in between gives the stored entry a
  // fingerprint no later read can produce, so it is simply never reused.
  const fingerprint = await rangeFingerprint(db, tenantId, companyId, from, to);
  const key = `${companyId}|${from}|${to}|${contentKey(request.opening)}|${fingerprint}`;
  // Every caller passes `rangeInput`'s result, so the stored input has the caller's type.
  const reuse = (stored: StoredInput) => ({
    input: stored.input as I,
    output: sharedOutput(stored.input, stored.outputKey),
  });
  const hit = inputs.get(key);
  // Also inside a transaction: a row the transaction wrote itself has that transaction's `xmin`,
  // so its fingerprint matches a stored entry only when it sees exactly the committed rows.
  if (hit) return reuse(hit);
  if (!root) {
    // Never stored or shared: these rows may include the transaction's own uncommitted writes.
    const input = await request.load();
    return { input, output: sharedOutput(input) };
  }
  const pending = pendingInputs.get(key);
  if (pending) {
    try {
      return reuse(await pending);
    } catch {
      // Another request's read failed; this request reads for itself, as it would alone.
    }
  }
  const read = (async (): Promise<StoredInput> => {
    const input = copyPlain(await request.load());
    const stored = { input, outputKey: contentKey(input) };
    inputs.set(key, stored);
    return stored;
  })();
  pendingInputs.set(key, read);
  try {
    return reuse(await read);
  } finally {
    // A failed read is not kept: the next request reads again.
    if (pendingInputs.get(key) === read) pendingInputs.delete(key);
  }
}

/** Range input and engine output, reused while the range's rows are unchanged. */
export async function engineRange<I extends MonthInput>(
  request: RangeRequest<I>,
): Promise<{ input: I; output: MonthOutput }> {
  if (!enabled()) {
    const input = await request.load();
    return { input, output: computeMonth(input) };
  }
  const shared = await sharedRange(request);
  return { input: copyPlain(shared.input), output: copyPlain(shared.output) };
}

/** Only the range's closing (the next month's opening): copies far less than `engineRange`. */
export async function engineClosing<I extends MonthInput>(
  request: RangeRequest<I>,
): Promise<MonthOutput["closing"]> {
  if (!enabled()) return computeMonth(await request.load()).closing;
  return copyPlain((await sharedRange(request)).output.closing);
}
