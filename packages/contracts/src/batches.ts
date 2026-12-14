import { z } from "zod";
import { unitPriceSchema } from "./catalog";
import { businessDateSchema, decimalStringSchema, idSchema } from "./primitives";

/**
 * D152: Super Admin changes a batch's rate from গুদামের মজুদ. Per-piece prices; the batch is
 * archived and the next batch opens at this rate with the remaining stock and due (from today).
 */
export const batchRateChangeRequestSchema = z.object({
  costPrice: unitPriceSchema,
  salePrice: unitPriceSchema,
});

export type BatchRateChangeRequest = z.infer<typeof batchRateChangeRequestSchema>;

export const batchRateChangeResultSchema = z.object({
  /** The archived batch. */
  previousSeq: z.number().int().positive(),
  /** The new batch that holds the goods now. */
  batchId: idSchema,
  seq: z.number().int().positive(),
  effectiveFrom: businessDateSchema,
});

export type BatchRateChangeResult = z.infer<typeof batchRateChangeResultSchema>;

export const batchSources = ["order", "opening", "rateChange"] as const;
export const batchStatuses = ["active", "inactive"] as const;
/** Why a batch is inactive: its rate was changed (archived) or nothing is left of it. */
export const batchInactiveReasons = ["rateChanged", "soldOut"] as const;

/**
 * One batch on the batch history page (D152). `costPrice` is null without
 * `inventory.cost_view`. `stock` is the godown stock and `undelivered` what is still due from the
 * company, both at the end of `asOf`; `sold` is the posted DSR lines' net pieces (issued −
 * returned) that named this batch.
 */
export const batchHistoryRowSchema = z.object({
  id: idSchema,
  seq: z.number().int().positive(),
  source: z.enum(batchSources),
  costPrice: decimalStringSchema.nullable(),
  salePrice: decimalStringSchema,
  createdOn: businessDateSchema,
  /** The day a rate change started this batch. */
  effectiveFrom: businessDateSchema.nullable(),
  /** The day this batch's rate was changed. */
  archivedOn: businessDateSchema.nullable(),
  replacesSeq: z.number().int().positive().nullable(),
  replacedBySeq: z.number().int().positive().nullable(),
  status: z.enum(batchStatuses),
  inactiveReason: z.enum(batchInactiveReasons).nullable(),
  stock: decimalStringSchema,
  undelivered: decimalStringSchema,
  sold: decimalStringSchema,
});

export type BatchHistoryRow = z.infer<typeof batchHistoryRowSchema>;

export const batchHistorySchema = z.object({
  asOf: businessDateSchema,
  productId: idSchema,
  sku: z.string(),
  productName: z.string(),
  piecesPerCarton: z.string(),
  canSeeCost: z.boolean(),
  activeCount: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  total: z.number().int().nonnegative(),
  /** Newest first. */
  batches: z.array(batchHistoryRowSchema),
});

export type BatchHistory = z.infer<typeof batchHistorySchema>;
