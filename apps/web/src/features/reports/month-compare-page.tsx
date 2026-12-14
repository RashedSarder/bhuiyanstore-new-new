"use client";

import type { HistoryMonthCompare } from "@bsd/contracts";
import { monthOf, shiftMonth } from "@bsd/domain";
import { formatMonth, formatShortDate, t, toBengaliDigits } from "@bsd/i18n";
import { useState } from "react";
import {
  CartonQty,
  ColumnHead,
  money,
  stickyCell,
  stickyHead,
  tableClass,
  tdClass,
  tdNum,
  thClass,
  theadClass,
} from "@/components/data-table";
import { MonthPicker } from "@/components/date-picker";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { SummarySkeleton, TableSkeleton } from "@/components/skeleton";
import { StatTile } from "@/components/stat-tile";
import { StatePanel } from "@/components/state-panel";
import { TableScroller } from "@/components/table-scroller";
import { useHistoryMonthCompare } from "@/data/queries";
import { NavGate } from "@/features/shell/nav-gate";
import { PrintButton, PrintHeader } from "@/features/shell/print";
import { useCurrentWorkspace } from "@/features/shell/workspace-context";
import { useToday } from "@/lib/today";

type Change = HistoryMonthCompare["totals"]["totalSales"];
type ComparedMonth = HistoryMonthCompare["a"];
type ProductRow = HistoryMonthCompare["products"][number];

/** Which way is good news: more sales is, more ফেরত / ড্যামেজ is not; commission is neutral. */
type Good = "up" | "down" | "neutral";

/**
 * D168 মাস তুলনা (its own sidebar module): DSR sales of two months side by side (totals, per product,
 * per SR) with পার্থক্য (খ − ক) and the % change. Every figure, the difference and the % come
 * from the server (`srProductSales`, the same rows as History → ডিএসআর শিট).
 */
export function MonthComparePage() {
  const { company } = useCurrentWorkspace();
  const today = useToday();
  const current = monthOf(today);
  const [a, setA] = useState(() => shiftMonth(current, -1));
  const [b, setB] = useState(current);
  const query = useHistoryMonthCompare(company.id, a, b);
  const title = t("nav.compare");

  return (
    <NavGate path="reports/month-compare">
      <PageHeader
        title={title}
        description={t("monthCompare.description")}
        actions={
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <MonthPicker
              id="month-compare-a"
              value={a}
              max={current}
              label={t("month.picker")}
              onChange={setA}
            />
            <span className="text-sm text-text-muted">↔</span>
            <MonthPicker
              id="month-compare-b"
              value={b}
              max={current}
              label={t("month.picker")}
              onChange={setB}
            />
            <PrintButton />
          </div>
        }
      />
      <PrintHeader
        title={`${title}: ${formatMonth(a)} ↔ ${formatMonth(b)}`}
        from={query.data ? earlier(query.data.a.from, query.data.b.from) : `${a}-01`}
        to={query.data ? later(query.data.a.to, query.data.b.to) : `${b}-01`}
      />
      {query.isPending ? (
        <div className="flex flex-col gap-6">
          <SummarySkeleton />
          <TableSkeleton rows={6} columns={6} />
        </div>
      ) : query.isError ? (
        <QueryError error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <CompareBody d={query.data} />
      )}
    </NavGate>
  );
}

const earlier = (x: string, y: string) => (x < y ? x : y);
const later = (x: string, y: string) => (x > y ? x : y);

function CompareBody({ d }: { d: HistoryMonthCompare }) {
  const showProfit = d.totals.salesProfit !== undefined;
  const notes = [d.a, d.b].flatMap((m) => monthNote(m, d.cutoffDate));
  const months = { a: d.a.month, b: d.b.month };
  return (
    <div className="flex flex-col gap-8">
      {notes.length > 0 ? (
        <div className="flex flex-col gap-2">
          {[...new Set(notes)].map((note) => (
            <StatePanel key={note} compact tone="warning" title={note} />
          ))}
        </div>
      ) : null}

      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <ChangeTile
          months={months}
          label={t("dashboard.card.totalSales")}
          change={d.totals.totalSales}
        />
        {d.totals.salesProfit ? (
          <ChangeTile
            months={months}
            label={t("dashboard.card.salesProfit")}
            change={d.totals.salesProfit}
          />
        ) : null}
        <ChangeTile
          months={months}
          label={t("dashboard.card.commission")}
          change={d.totals.commission}
          good="neutral"
        />
      </dl>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold tracking-tight">{t("monthCompare.totalsTitle")}</h2>
        <TotalsTable d={d} />
      </section>

      {d.products.length === 0 && d.srs.length === 0 ? (
        <StatePanel title={t("monthCompare.empty")} />
      ) : (
        <>
          <section className="flex flex-col gap-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold tracking-tight">
                {t("monthCompare.productsTitle")}
              </h2>
              <p className="text-xs text-text-muted">{t("monthCompare.productsHint")}</p>
            </div>
            <ProductsTable d={d} showProfit={showProfit} />
          </section>
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold tracking-tight">{t("monthCompare.srsTitle")}</h2>
            <SrsTable d={d} showProfit={showProfit} />
          </section>
        </>
      )}
    </div>
  );
}

/** A month before go-live has no sales; the running month is shown as incomplete. */
function monthNote(m: ComparedMonth, cutoffDate: string | null): string[] {
  if (!cutoffDate || m.to < cutoffDate) {
    return [
      t("monthCompare.beforeCutoff")
        .replace("{month}", formatMonth(m.month))
        .replace("{date}", cutoffDate ? formatShortDate(cutoffDate) : "—"),
    ];
  }
  if (!m.complete) {
    return [
      t("monthCompare.partial")
        .replace("{from}", formatShortDate(m.from < cutoffDate ? cutoffDate : m.from))
        .replace("{to}", formatShortDate(m.to)),
    ];
  }
  return [];
}

function toneOf(change: Change, good: Good): "success" | "error" | "plain" {
  const sign = signOf(change.diff);
  if (good === "neutral" || sign === 0) return "plain";
  return sign > 0 === (good === "up") ? "success" : "error";
}

/** −1, 0 or 1 from a decimal string (display only; the value itself is never computed here). */
function signOf(value: string): -1 | 0 | 1 {
  if (/^-?0+(\.0+)?$/.test(value)) return 0;
  return value.startsWith("-") ? -1 : 1;
}

const TEXT_TONE = { success: "text-success", error: "text-error", plain: "text-text" } as const;

function arrow(value: string) {
  const sign = signOf(value);
  return sign > 0 ? "▲" : sign < 0 ? "▼" : "";
}

/** `+১২.৫%`, `−৩.০%`; «নতুন» when month ক had nothing; — when both are nothing. */
function percentText(change: Change): string {
  if (change.percent === null) return signOf(change.b) === 0 ? "—" : t("monthCompare.noBase");
  const sign = signOf(change.percent);
  const digits = toBengaliDigits(change.percent.replace(/^-/, ""));
  return `${sign > 0 ? "+" : sign < 0 ? "−" : ""}${digits}%`;
}

function ChangeTile({
  label,
  change,
  months,
  good = "up",
}: {
  label: string;
  change: Change;
  months: { a: string; b: string };
  good?: Good;
}) {
  const tone = toneOf(change, good);
  return (
    <StatTile
      tone={tone}
      label={label}
      value={`${arrow(change.diff)} ${percentText(change)}`.trim()}
      hint={`${formatMonth(months.a)} ${money(change.a)} → ${formatMonth(months.b)} ${money(change.b)} · ${t("monthCompare.diff")} ${money(change.diff)}`}
    />
  );
}

/** পার্থক্য (with arrow, coloured by `good`) and the % under it. */
function DiffCell({
  change,
  good = "up",
  pieces,
}: {
  change: Change;
  good?: Good;
  pieces?: { row: ProductRow; change: Change } | undefined;
}) {
  const tone = TEXT_TONE[toneOf(change, good)];
  return (
    <td className={`${tdNum} ${tone}`}>
      {pieces ? (
        <span className="block font-semibold">
          {arrow(pieces.change.diff)}{" "}
          <CartonQty pieces={pieces.change.diff} piecesPerCarton={pieces.row.piecesPerCarton} />
        </span>
      ) : null}
      <span className={`block ${pieces ? "text-xs font-medium" : "font-semibold"}`}>
        {pieces ? "" : `${arrow(change.diff)} `}
        {money(change.diff)}
      </span>
      <span className="block text-xs font-medium">{percentText(change)}</span>
    </td>
  );
}

const totalRowClass = "border-t-2 border-border font-semibold";

function TotalsTable({ d }: { d: HistoryMonthCompare }) {
  const rows: { key: string; label: string; change: Change; good: Good; strong?: boolean }[] = [
    {
      key: "issued",
      label: t("dashboard.card.issued"),
      change: d.totals.issuedValue,
      good: "up",
    },
    {
      key: "returned",
      label: t("dashboard.card.returned"),
      change: d.totals.returnValue,
      good: "down",
    },
    {
      key: "sales",
      label: t("dashboard.card.totalSales"),
      change: d.totals.totalSales,
      good: "up",
      strong: true,
    },
    {
      key: "damage",
      label: t("dashboard.card.damage"),
      change: d.totals.damageSaleValue,
      good: "down",
    },
    {
      key: "commission",
      label: t("dashboard.card.commission"),
      change: d.totals.commission,
      good: "neutral",
    },
    ...(d.totals.salesProfit
      ? [
          {
            key: "profit",
            label: t("dashboard.card.salesProfit"),
            change: d.totals.salesProfit,
            good: "up" as const,
            strong: true,
          },
        ]
      : []),
  ];
  return (
    <TableScroller>
      <table className={tableClass}>
        <thead className={theadClass}>
          <tr>
            <th scope="col" className={`${thClass} ${stickyHead}`}>
              {t("monthCompare.figure")}
            </th>
            <ColumnHead label={formatMonth(d.a.month)} />
            <ColumnHead label={formatMonth(d.b.month)} />
            <ColumnHead label={`${t("monthCompare.diff")} / ${t("monthCompare.percent")}`} />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.key}
              className={`border-t border-border align-top ${row.strong ? "font-semibold" : ""}`}
            >
              <th scope="row" className={`${tdClass} ${stickyCell} text-left font-medium`}>
                {row.label}
              </th>
              <td className={tdNum}>{money(row.change.a)}</td>
              <td className={tdNum}>{money(row.change.b)}</td>
              <DiffCell change={row.change} good={row.good} />
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroller>
  );
}

function QtyMoney({ pieces, amount, row }: { pieces: string; amount: string; row: ProductRow }) {
  return (
    <td className={tdNum}>
      <span className="block font-semibold">
        <CartonQty pieces={pieces} piecesPerCarton={row.piecesPerCarton} />
      </span>
      <span className="block text-xs font-medium text-text-muted">{money(amount)}</span>
    </td>
  );
}

function ProductsTable({ d, showProfit }: { d: HistoryMonthCompare; showProfit: boolean }) {
  return (
    <TableScroller>
      <table className={tableClass}>
        <thead className={theadClass}>
          <tr>
            <th scope="col" className={`${thClass} ${stickyHead}`}>
              {t("product.name")}
            </th>
            <ColumnHead label={formatMonth(d.a.month)} quantity />
            <ColumnHead label={formatMonth(d.b.month)} quantity />
            <ColumnHead
              label={`${t("monthCompare.diff")} / ${t("monthCompare.percent")}`}
              quantity
            />
            {showProfit ? (
              <>
                <ColumnHead
                  label={`${t("dashboard.card.salesProfit")} — ${formatMonth(d.a.month)}`}
                />
                <ColumnHead
                  label={`${t("dashboard.card.salesProfit")} — ${formatMonth(d.b.month)}`}
                />
                <ColumnHead
                  label={`${t("dashboard.card.salesProfit")} — ${t("monthCompare.diff")}`}
                />
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {d.products.map((row) => (
            <tr key={row.productId} className="border-t border-border align-top">
              <th scope="row" className={`${tdClass} ${stickyCell} text-left font-medium`}>
                {row.productName}
                {row.sku ? (
                  <span className="block text-xs font-normal text-text-muted">{row.sku}</span>
                ) : null}
              </th>
              <QtyMoney pieces={row.delivered.a} amount={row.totalSales.a} row={row} />
              <QtyMoney pieces={row.delivered.b} amount={row.totalSales.b} row={row} />
              <DiffCell change={row.totalSales} pieces={{ row, change: row.delivered }} />
              {showProfit && row.salesProfit ? (
                <>
                  <td className={tdNum}>{money(row.salesProfit.a)}</td>
                  <td className={tdNum}>{money(row.salesProfit.b)}</td>
                  <DiffCell change={row.salesProfit} />
                </>
              ) : null}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className={totalRowClass}>
            <th scope="row" className={`${tdClass} ${stickyCell} text-left`}>
              {t("common.total")}
            </th>
            <td className={tdNum}>{money(d.totals.totalSales.a)}</td>
            <td className={tdNum}>{money(d.totals.totalSales.b)}</td>
            <DiffCell change={d.totals.totalSales} />
            {showProfit && d.totals.salesProfit ? (
              <>
                <td className={tdNum}>{money(d.totals.salesProfit.a)}</td>
                <td className={tdNum}>{money(d.totals.salesProfit.b)}</td>
                <DiffCell change={d.totals.salesProfit} />
              </>
            ) : null}
          </tr>
        </tfoot>
      </table>
    </TableScroller>
  );
}

function SrsTable({ d, showProfit }: { d: HistoryMonthCompare; showProfit: boolean }) {
  return (
    <TableScroller>
      <table className={tableClass}>
        <thead className={theadClass}>
          <tr>
            <th scope="col" className={`${thClass} ${stickyHead}`}>
              {t("monthCompare.srsTitle")}
            </th>
            <ColumnHead label={`${t("dashboard.card.totalSales")} — ${formatMonth(d.a.month)}`} />
            <ColumnHead label={`${t("dashboard.card.totalSales")} — ${formatMonth(d.b.month)}`} />
            <ColumnHead label={`${t("monthCompare.diff")} / ${t("monthCompare.percent")}`} />
            <ColumnHead label={`${t("dashboard.card.commission")} — ${formatMonth(d.a.month)}`} />
            <ColumnHead label={`${t("dashboard.card.commission")} — ${formatMonth(d.b.month)}`} />
            {showProfit ? (
              <>
                <ColumnHead
                  label={`${t("dashboard.card.salesProfit")} — ${formatMonth(d.a.month)}`}
                />
                <ColumnHead
                  label={`${t("dashboard.card.salesProfit")} — ${formatMonth(d.b.month)}`}
                />
                <ColumnHead
                  label={`${t("dashboard.card.salesProfit")} — ${t("monthCompare.diff")}`}
                />
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {d.srs.map((sr) => (
            <tr key={sr.srId} className="border-t border-border align-top">
              <th scope="row" className={`${tdClass} ${stickyCell} text-left font-medium`}>
                {sr.srName}
              </th>
              <td className={tdNum}>{money(sr.totalSales.a)}</td>
              <td className={tdNum}>{money(sr.totalSales.b)}</td>
              <DiffCell change={sr.totalSales} />
              <td className={tdNum}>{money(sr.commission.a)}</td>
              <td className={tdNum}>{money(sr.commission.b)}</td>
              {showProfit && sr.salesProfit ? (
                <>
                  <td className={tdNum}>{money(sr.salesProfit.a)}</td>
                  <td className={tdNum}>{money(sr.salesProfit.b)}</td>
                  <DiffCell change={sr.salesProfit} />
                </>
              ) : null}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className={totalRowClass}>
            <th scope="row" className={`${tdClass} ${stickyCell} text-left`}>
              {t("common.total")}
            </th>
            <td className={tdNum}>{money(d.totals.totalSales.a)}</td>
            <td className={tdNum}>{money(d.totals.totalSales.b)}</td>
            <DiffCell change={d.totals.totalSales} />
            <td className={tdNum}>{money(d.totals.commission.a)}</td>
            <td className={tdNum}>{money(d.totals.commission.b)}</td>
            {showProfit && d.totals.salesProfit ? (
              <>
                <td className={tdNum}>{money(d.totals.salesProfit.a)}</td>
                <td className={tdNum}>{money(d.totals.salesProfit.b)}</td>
                <DiffCell change={d.totals.salesProfit} />
              </>
            ) : null}
          </tr>
        </tfoot>
      </table>
    </TableScroller>
  );
}
