"use client";

import type { HistoryDsrSrMonth } from "@bsd/contracts";
import { formatMonth, monthNames, t, toBengaliDigits } from "@bsd/i18n";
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
import { inputClass } from "@/components/field";
import { QueryError } from "@/components/query-error";
import { SummarySkeleton, TableSkeleton } from "@/components/skeleton";
import { StatePanel } from "@/components/state-panel";
import { TableScroller } from "@/components/table-scroller";
import { useHistoryDsrSrMonth } from "@/data/queries";
import { useToday } from "@/lib/today";

/** The first year the app has data for (same floor as History → সারাংশ). */
const FIRST_YEAR = 2026;

type SrSales = HistoryDsrSrMonth["srs"][number];
type ProductRow = SrSales["products"][number];

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * D157 History → ডিএসআর শিট: pick a year and one of its 12 months, then an SR card; the SR's
 * products for that month show below (pieces as কার্টন/পিস with the taka under them). Every
 * figure comes from the server (`srProductSales`, the dashboard SR table's lines and prices).
 */
export function DsrSrMonthHistory({ companyId }: { companyId: string }) {
  const today = useToday();
  const currentYear = today.slice(0, 4);
  const currentMonth = today.slice(0, 7);
  const years = Array.from(
    { length: Math.max(1, Number(currentYear) - FIRST_YEAR + 1) },
    (_, index) => String(FIRST_YEAR + index),
  ).reverse();
  const [month, setMonth] = useState(currentMonth);
  const [srId, setSrId] = useState<string | null>(null);
  const year = month.slice(0, 4);
  const query = useHistoryDsrSrMonth(companyId, month);
  const names = monthNames("long");

  function changeYear(next: string) {
    const candidate = `${next}-${month.slice(5, 7)}`;
    setMonth(candidate > currentMonth ? currentMonth : candidate);
  }

  const srs = query.data?.srs ?? [];
  const selected = srs.find((sr) => sr.srId === srId) ?? null;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-text-muted">{t("history.srMonth.description")}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-xs font-medium text-text-muted">{t("share.filter.year")}</span>
          <select
            className={`${inputClass} w-28`}
            value={year}
            onChange={(event) => changeYear(event.target.value)}
          >
            {years.map((option) => (
              <option key={option} value={option}>
                {toBengaliDigits(option)}
              </option>
            ))}
          </select>
        </label>
        <div
          className="flex flex-wrap gap-1.5"
          role="radiogroup"
          aria-label={t("history.srMonth.month")}
        >
          {names.map((name, index) => {
            const value = `${year}-${pad(index + 1)}`;
            const active = value === month;
            const future = value > currentMonth;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={future}
                onClick={() => setMonth(value)}
                className={`min-h-(--touch-target) rounded-lg border px-3 text-sm transition-colors ${
                  active
                    ? "border-brand bg-brand font-semibold text-brand-foreground"
                    : "border-border bg-surface text-text hover:border-border-strong hover:bg-surface-hover"
                } disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-surface`}
              >
                {name}
              </button>
            );
          })}
        </div>
      </div>

      {query.isPending ? (
        <div className="flex flex-col gap-4">
          <SummarySkeleton />
          <TableSkeleton rows={6} columns={7} />
        </div>
      ) : query.isError ? (
        <QueryError error={query.error} onRetry={() => void query.refetch()} />
      ) : srs.length === 0 ? (
        <StatePanel title={t("history.srMonth.empty")} />
      ) : (
        <>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {srs.map((sr) => (
              <li key={sr.srId}>
                <SrCard
                  sr={sr}
                  active={sr.srId === selected?.srId}
                  onSelect={() => setSrId(sr.srId === selected?.srId ? null : sr.srId)}
                />
              </li>
            ))}
          </ul>
          {selected ? (
            <SrProductsTable sr={selected} period={formatMonth(month)} />
          ) : (
            <p className="text-sm text-text-muted">{t("history.srMonth.pick")}</p>
          )}
        </>
      )}
    </div>
  );
}

function SrCard({ sr, active, onSelect }: { sr: SrSales; active: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onSelect}
      className={`flex w-full flex-col gap-2 rounded-xl border p-4 text-left shadow-card transition-[border-color,background-color,box-shadow] ${
        active
          ? "border-brand bg-brand/8"
          : "border-border bg-surface hover:border-border-strong hover:bg-surface-hover"
      }`}
    >
      <span className="flex items-baseline justify-between gap-2">
        <span className="truncate text-base font-semibold text-text">{sr.srName}</span>
        <span className="shrink-0 text-xs text-text-muted">
          {t("history.srMonth.productCount").replace(
            "{count}",
            toBengaliDigits(String(sr.products.length)),
          )}
        </span>
      </span>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div className="min-w-0">
          <dt className="text-[11px] text-text-muted">{t("dashboard.card.totalSales")}</dt>
          <dd className="truncate font-semibold tabular-nums">{money(sr.totals.totalSales)}</dd>
        </div>
        {sr.totals.salesProfit !== undefined ? (
          <div className="min-w-0">
            <dt className="text-[11px] text-text-muted">{t("dashboard.card.salesProfit")}</dt>
            <dd className="truncate font-semibold tabular-nums">{money(sr.totals.salesProfit)}</dd>
          </div>
        ) : null}
      </dl>
    </button>
  );
}

/** Pieces as কার্টন/পিস on top, the taka under them: small but readable. */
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

const totalRowClass = "border-t-2 border-border font-semibold";

/**
 * One SR's products: কার্টন/পিস with the taka under them, totals in taka. `period` is the shown
 * month or date range (History → ডিএসআর শিট, and the dashboard এসআর অনুযায়ী 👁 dialog, D160).
 */
export function SrProductsTable({ sr, period }: { sr: SrSales; period: string }) {
  const showProfit = sr.totals.salesProfit !== undefined;
  return (
    <section className="flex flex-col gap-2" aria-labelledby="sr-products-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="sr-products-title" className="text-base font-semibold text-text">
          {t("history.srMonth.products").replace("{name}", sr.srName).replace("{month}", period)}
        </h2>
        <p className="text-xs text-text-muted">{t("history.srMonth.qtyHint")}</p>
      </div>
      <TableScroller>
        <table className={tableClass}>
          <thead className={theadClass}>
            <tr>
              <th scope="col" className={`${thClass} ${stickyHead}`}>
                {t("product.name")}
              </th>
              <ColumnHead label={t("dashboard.card.issued")} quantity />
              <ColumnHead label={t("dashboard.card.returned")} quantity />
              <ColumnHead label={t("dashboard.card.totalSales")} quantity />
              <ColumnHead label={t("dashboard.card.damage")} quantity />
              <ColumnHead label={t("dashboard.card.commission")} />
              {showProfit ? <ColumnHead label={t("dashboard.card.salesProfit")} /> : null}
            </tr>
          </thead>
          <tbody>
            {sr.products.map((row) => (
              <tr key={row.productId} className="border-t border-border align-top">
                <th scope="row" className={`${tdClass} ${stickyCell} text-left font-medium`}>
                  {row.productName}
                  {row.sku ? (
                    <span className="block text-xs font-normal text-text-muted">{row.sku}</span>
                  ) : null}
                </th>
                <QtyMoney pieces={row.issued} amount={row.issuedValue} row={row} />
                <QtyMoney pieces={row.returned} amount={row.returnValue} row={row} />
                <QtyMoney pieces={row.delivered} amount={row.totalSales} row={row} />
                <QtyMoney pieces={row.damaged} amount={row.damageSaleValue} row={row} />
                <td className={tdNum}>{money(row.commission)}</td>
                {showProfit ? (
                  <td className={`${tdNum} font-semibold`}>{money(row.salesProfit ?? "0")}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className={totalRowClass}>
              <th scope="row" className={`${tdClass} ${stickyCell} text-left`}>
                {t("common.total")}
              </th>
              <td className={tdNum}>{money(sr.totals.issuedValue)}</td>
              <td className={tdNum}>{money(sr.totals.returnValue)}</td>
              <td className={tdNum}>{money(sr.totals.totalSales)}</td>
              <td className={tdNum}>{money(sr.totals.damageSaleValue)}</td>
              <td className={tdNum}>{money(sr.totals.commission)}</td>
              {showProfit ? <td className={tdNum}>{money(sr.totals.salesProfit ?? "0")}</td> : null}
            </tr>
          </tfoot>
        </table>
      </TableScroller>
    </section>
  );
}
