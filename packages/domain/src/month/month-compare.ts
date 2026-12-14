import { Decimal, toDecimal, type DecimalInput } from "../decimal";
import { roundSettlement } from "../money";
import type { SrProductSales } from "./day-summary";
import type { ProductId } from "./types";

/**
 * D168 History → মাস তুলনা: two months' DSR sales side by side. Read model only; every input is
 * `srProductSales` (D157, the dashboard SR table's lines and prices).
 */

/** One figure in month ক (`a`) and month খ (`b`): পার্থক্য = খ − ক, % = পার্থক্য ÷ |ক| × ১০০. */
export type FigureChange = {
  a: string;
  b: string;
  diff: string;
  /** One decimal place; null when ক is zero (no base to compare against). */
  percent: string | null;
};

/** `money`: values and difference rounded like settlement amounts (2 places). */
export function figureChange(a: DecimalInput, b: DecimalInput, money = true): FigureChange {
  const from = toDecimal(a);
  const to = toDecimal(b);
  const diff = to.sub(from);
  const show = (value: Decimal) => (money ? roundSettlement(value) : value.toString());
  return {
    a: show(from),
    b: show(to),
    diff: show(diff),
    percent: from.isZero() ? null : diff.div(from.abs()).mul(100).toFixed(1),
  };
}

export type SalesMoneyKey =
  "issuedValue" | "returnValue" | "totalSales" | "damageSaleValue" | "commission" | "salesProfit";

export const SALES_MONEY_KEYS: readonly SalesMoneyKey[] = [
  "issuedValue",
  "returnValue",
  "totalSales",
  "damageSaleValue",
  "commission",
  "salesProfit",
];

type SalesPieceKey = "issued" | "returned" | "delivered" | "damaged";

const PIECE_KEYS: readonly SalesPieceKey[] = ["issued", "returned", "delivered", "damaged"];

export type SalesMoney = Record<SalesMoneyKey, string>;

/** Σ of the taka columns of `rows` (each already rounded per SR × product). */
export function salesMoneyTotals(rows: readonly Pick<SrProductSales, SalesMoneyKey>[]): SalesMoney {
  const sum = (key: SalesMoneyKey) =>
    roundSettlement(rows.reduce((acc, row) => acc.add(toDecimal(row[key])), new Decimal(0)));
  return Object.fromEntries(SALES_MONEY_KEYS.map((key) => [key, sum(key)])) as SalesMoney;
}

export type ProductSalesTotal = SalesMoney &
  Record<SalesPieceKey, string> & {
    productId: ProductId;
  };

/** Every SR's rows of a product added into one row per product (first-appearance order). */
export function productSalesTotals(rows: readonly SrProductSales[]): ProductSalesTotal[] {
  const groups = new Map<ProductId, SrProductSales[]>();
  for (const row of rows) {
    const group = groups.get(row.productId) ?? [];
    group.push(row);
    groups.set(row.productId, group);
  }
  return [...groups].map(([productId, group]) => {
    const pieces = Object.fromEntries(
      PIECE_KEYS.map((key) => [
        key,
        group.reduce((acc, row) => acc.add(toDecimal(row[key])), new Decimal(0)).toString(),
      ]),
    ) as Record<SalesPieceKey, string>;
    return { productId, ...pieces, ...salesMoneyTotals(group) };
  });
}
