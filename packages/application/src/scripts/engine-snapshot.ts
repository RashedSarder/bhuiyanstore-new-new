import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { createDatabase } from "@bsd/database";
import { todayBusinessDate } from "@bsd/domain";
import type { CompanyAccess } from "../access";
import { batchDueDetail } from "../batches";
import { rangeRun, runLedger } from "../ledger";

/**
 * Read-only: every company's engine output from its cutoff through `--to` (default today), written
 * as JSON so two runs (before and after an engine change) can be diffed figure by figure. Two
 * paths per company: one full recalculation from posted documents (`rangeRun`, closed-month
 * snapshots ignored) and the month-by-month path the app uses (`runLedger` at each month end,
 * closed months from their snapshots). Also the per-batch due from the company.
 *
 *   pnpm --filter @bsd/application engine-snapshot -- --out=before.json [--to=2026-12-01]
 */
config({ path: fileURLToPath(new URL("../../../../.env", import.meta.url)), quiet: true });

const args = process.argv.slice(2);
const out = args.find((a) => a.startsWith("--out="))?.slice("--out=".length);
if (!out) throw new Error("Pass --out=<file.json>");
const to = args.find((a) => a.startsWith("--to="))?.slice("--to=".length) ?? todayBusinessDate();

const url = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
if (!url) throw new Error("DIRECT_URL or DATABASE_URL is not set");
const db = createDatabase(url);

const monthEnd = (month: string): string => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, "0")}`;
};
const nextMonth = (month: string): string => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};

try {
  const companies = await db.company.findMany({
    where: { isMaster: false },
    include: { modules: true },
    orderBy: { createdAt: "asc" },
  });
  const result: Record<string, unknown> = { to };
  for (const company of companies) {
    const access: CompanyAccess = { company, permissions: [], loginRoleKind: null };
    const full = await rangeRun(db, access, "0000-01-01", to);
    if (!full) {
      result[company.id] = { name: company.name, opening: null };
      continue;
    }
    const months: Record<string, unknown> = {};
    for (
      let month = full.cutoffDate.slice(0, 7);
      month <= to.slice(0, 7);
      month = nextMonth(month)
    ) {
      const end = monthEnd(month) < to ? monthEnd(month) : to;
      const run = await runLedger(db, access, end);
      months[month] = run?.output ?? null;
    }
    result[company.id] = {
      name: company.name,
      cutoffDate: full.cutoffDate,
      full: full.output,
      months,
      batchDue: Object.fromEntries(
        [...(await batchDueDetail(db, company.id, to))].sort(([a], [b]) => a.localeCompare(b)),
      ),
    };
    console.log(`${company.name}: ${full.cutoffDate} → ${to}`);
  }
  writeFileSync(out, JSON.stringify(result, null, 1));
  console.log(`written ${out}`);
} finally {
  await db.$disconnect();
}
