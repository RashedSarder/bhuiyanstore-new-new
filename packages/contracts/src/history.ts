import { z } from "zod";
import {
  batchOriginSchema,
  dsrDaySchema,
  moneyEntrySchema,
  stockEntryKinds,
  stockEntrySchema,
} from "./daily";
import { monthSchema } from "./month";
import { businessDateSchema, decimalStringSchema, idSchema } from "./primitives";

/** Status filter on History lists. `all` = no status filter. */
export const historyStatusFilters = ["all", "posted", "reversed"] as const;
export type HistoryStatusFilter = (typeof historyStatusFilters)[number];

const statusFilterSchema = z.preprocess(
  (v) => (v === undefined || v === null || v === "" ? undefined : v),
  z.enum(historyStatusFilters).optional(),
);

/** Shared page query: 1-based page, optional single date and status filter. */
export const historyPageQuerySchema = z.object({
  page: z.preprocess(
    (v) => (v === undefined || v === null || v === "" ? 1 : v),
    z.coerce.number().int().positive(),
  ),
  pageSize: z.preprocess(
    (v) => (v === undefined || v === null || v === "" ? 25 : v),
    z.coerce
      .number()
      .int()
      .refine((n) => [25, 50, 100].includes(n), {
        message: "validation.history.pageSize",
      }),
  ),
  /** Single business date; omit or blank = every date. */
  date: z.preprocess(
    (v) => (v === undefined || v === null || v === "" ? undefined : v),
    businessDateSchema.optional(),
  ),
  /** Money history only: one calendar month `YYYY-MM`; ignored when `date` is set. */
  month: z.preprocess(
    (v) => (v === undefined || v === null || v === "" ? undefined : v),
    z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional(),
  ),
  /** UI default is posted; send `all` for every status. Omit also means posted (server). */
  status: statusFilterSchema,
});

export type HistoryPageQuery = z.infer<typeof historyPageQuerySchema>;

/** Status-only query for date-summary cards (orders / stock). */
export const historyStatusQuerySchema = z.object({
  status: statusFilterSchema,
});

export type HistoryStatusQuery = z.infer<typeof historyStatusQuerySchema>;

function pageOf<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    total: z.number().int().nonnegative(),
    page: z.number().int().positive(),
    pageSize: z.number().int().positive(),
  });
}

/**
 * Stock history row with display carton / loose-piece split and money value.
 * `pieces` on the base entry stays the stored base quantity; `cartons` and `loosePieces`
 * are the separate display columns (খুচরা is not carton×size).
 */
export const historyStockLineSchema = stockEntrySchema.extend({
  cartons: decimalStringSchema,
  loosePieces: decimalStringSchema,
  amount: decimalStringSchema,
  /** D170, receipts only: when the batch's goods were ordered (null on other kinds). */
  batchOrigin: batchOriginSchema.nullable(),
});
export type HistoryStockLine = z.infer<typeof historyStockLineSchema>;

export const historyStockPageSchema = pageOf(historyStockLineSchema);
export type HistoryStockPage = z.infer<typeof historyStockPageSchema>;

export const historyMoneyPageSchema = pageOf(moneyEntrySchema);
export type HistoryMoneyPage = z.infer<typeof historyMoneyPageSchema>;

export const historyDsrPageSchema = pageOf(dsrDaySchema);
export type HistoryDsrPage = z.infer<typeof historyDsrPageSchema>;

/**
 * One date that has stock entries, with totals for the History date-card list.
 * `cartons` and `pieces` (খুচরা) are summed separately — cartons are never converted to pieces.
 * Orders (D141): paymentMethod / checkDue / paymentEntryIds for the date card.
 */
export const historyStockDateSummarySchema = z.object({
  date: businessDateSchema,
  count: z.number().int().nonnegative(),
  /** Loose pieces only (খুচরা), not carton contents. */
  pieces: decimalStringSchema,
  cartons: decimalStringSchema,
  amount: decimalStringSchema,
  /** Orders only: নগদ / চেক / mixed when that date has both. */
  paymentMethod: z.enum(["cash", "check", "mixed"]).optional(),
  /** Orders only: remaining due on linked cheque(s); "0.00" when চেক is fully paid. */
  checkDue: decimalStringSchema.optional(),
  /** Orders only: one seed stock-entry id per orderGroup for D130 payment correct. */
  paymentEntryIds: z.array(idSchema).optional(),
  /** D165: one seed line per cheque-paid order group (চেক যোগ করুন). */
  checkEntryIds: z.array(idSchema).optional(),
  /** D171: one seed line per নগদ order group (খাত ভাগ করুন). */
  cashEntryIds: z.array(idSchema).optional(),
  /** Orders only: cheque id when every order that day uses the same cheque. */
  companyCheckId: idSchema.nullable().optional(),
});
export type HistoryStockDateSummary = z.infer<typeof historyStockDateSummarySchema>;

export const historyStockDateSummariesSchema = z.object({
  items: z.array(historyStockDateSummarySchema),
});
export type HistoryStockDateSummaries = z.infer<typeof historyStockDateSummariesSchema>;

/** Stock kinds a History tab may filter to. */
export const historyStockKindGroups = {
  orders: ["order"],
  stock: ["receipt", "incentive"],
  damage: ["damage", "damageDeposit", "floorDamageDeposit"],
} as const satisfies Record<string, readonly (typeof stockEntryKinds)[number][]>;

export type HistoryStockKindGroup = keyof typeof historyStockKindGroups;

/** Groups that open as date cards first (no date picker). */
export const historyStockDateCardGroups = [
  "orders",
  "stock",
] as const satisfies readonly HistoryStockKindGroup[];
export type HistoryStockDateCardGroup = (typeof historyStockDateCardGroups)[number];

/** Money kind groups for History tabs. */
export const historyMoneyKindGroups = {
  shopDues: ["marketDueNew", "marketDueCollected"],
  staffCash: ["staffAdvance", "staffShortage", "staffRepayment", "staffAbsent"],
  srCash: ["srLoan", "srRepayment"],
  // D155: মাসিক খরচ shows with the daily operating cost (its kind label tells them apart).
  // D162: অডিট too (the kind label and note tell them apart).
  expenses: ["expense", "monthlyExpense", "auditExpense"],
  // রিবেট ক্লেইম by month, including পুরোনো রিবেট (amount only, no pieces).
  rebate: ["rebateClaim"],
} as const;

export type HistoryMoneyKindGroup = keyof typeof historyMoneyKindGroups;

/** D157 History → ডিএসআর শিট: the taka columns of one SR (row or total). */
const srSalesMoneySchema = z.object({
  issuedValue: decimalStringSchema,
  returnValue: decimalStringSchema,
  /** মোট বিক্রি = সামারি − ফেরত (taka), as on the dashboard SR table (D154). */
  totalSales: decimalStringSchema,
  damageSaleValue: decimalStringSchema,
  commission: decimalStringSchema,
  /** Present only with `inventory.cost_view` + `report.profit_view`. */
  salesProfit: decimalStringSchema.optional(),
});

/** D157: one product on one SR's posted sheets over the month; quantities are pieces. */
export const srMonthProductSchema = srSalesMoneySchema.extend({
  productId: idSchema,
  productName: z.string(),
  sku: z.string(),
  piecesPerCarton: decimalStringSchema,
  issued: decimalStringSchema,
  returned: decimalStringSchema,
  /** সামারি − ফেরত (pieces). */
  delivered: decimalStringSchema,
  damaged: decimalStringSchema,
});
export type SrMonthProduct = z.infer<typeof srMonthProductSchema>;

export const srMonthSalesSchema = z.object({
  srId: idSchema,
  srName: z.string(),
  /** Σ of `products` (taka only; pieces of different products do not add up). */
  totals: srSalesMoneySchema,
  products: z.array(srMonthProductSchema),
});
export type SrMonthSales = z.infer<typeof srMonthSalesSchema>;

/** D157 History → ডিএসআর শিট for one calendar month (posted sheets only). */
export const historyDsrSrMonthSchema = z.object({
  month: monthSchema,
  from: businessDateSchema,
  to: businessDateSchema,
  srs: z.array(srMonthSalesSchema),
});
export type HistoryDsrSrMonth = z.infer<typeof historyDsrSrMonthSchema>;

/** D160: the same SR × product totals for any report range (dashboard এসআর অনুযায়ী → 👁). */
export const historyDsrSrRangeSchema = z.object({
  from: businessDateSchema,
  to: businessDateSchema,
  srs: z.array(srMonthSalesSchema),
});
export type HistoryDsrSrRange = z.infer<typeof historyDsrSrRangeSchema>;

/** D168: one figure in month ক (`a`) and month খ (`b`); পার্থক্য = খ − ক, % against |ক|. */
export const figureChangeSchema = z.object({
  a: decimalStringSchema,
  b: decimalStringSchema,
  diff: decimalStringSchema,
  /** One decimal place; null when ক is zero. */
  percent: decimalStringSchema.nullable(),
});
export type FigureChange = z.infer<typeof figureChangeSchema>;

/** D168: the D157 taka chain of both months; `salesProfit` only with cost + profit view. */
const salesMoneyChangeSchema = z.object({
  issuedValue: figureChangeSchema,
  returnValue: figureChangeSchema,
  totalSales: figureChangeSchema,
  damageSaleValue: figureChangeSchema,
  commission: figureChangeSchema,
  salesProfit: figureChangeSchema.optional(),
});

const comparedMonthSchema = z.object({
  month: monthSchema,
  from: businessDateSchema,
  /** Today for the current month. */
  to: businessDateSchema,
  /** False while the month is still running (`to` is before its last day). */
  complete: z.boolean(),
});

/** D168 History → মাস তুলনা: DSR sales (posted sheets) of two months side by side. */
export const historyMonthCompareSchema = z.object({
  a: comparedMonthSchema,
  b: comparedMonthSchema,
  /** Go-live date; months wholly before it have no sales. */
  cutoffDate: businessDateSchema.nullable(),
  totals: salesMoneyChangeSchema,
  products: z.array(
    z.object({
      productId: idSchema,
      productName: z.string(),
      sku: z.string(),
      piecesPerCarton: decimalStringSchema,
      /** বিক্রি = সামারি − ফেরত, in pieces. */
      delivered: figureChangeSchema,
      totalSales: figureChangeSchema,
      salesProfit: figureChangeSchema.optional(),
    }),
  ),
  srs: z.array(
    z.object({
      srId: idSchema,
      srName: z.string(),
      totalSales: figureChangeSchema,
      commission: figureChangeSchema,
      salesProfit: figureChangeSchema.optional(),
    }),
  ),
});
export type HistoryMonthCompare = z.infer<typeof historyMonthCompareSchema>;
