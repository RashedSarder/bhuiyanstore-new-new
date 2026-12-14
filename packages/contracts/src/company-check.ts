import { z } from "zod";
import {
  amountSchema,
  amountStringSchema,
  businessDateSchema,
  decimalStringSchema,
  idSchema,
  positiveAmountStringSchema,
} from "./primitives";

/**
 * One dated record on a cheque (D129; D145 adds the running balance): an order bill charged to it
 * or a cash repayment. Lines are oldest first; `balance` is the cheque due after this line.
 */
export const companyCheckHistoryLineSchema = z.object({
  /** D165: `shiftIn` / `shiftOut` = part of an order's bill moved onto / off this cheque. */
  kind: z.enum(["charge", "payment", "shiftIn", "shiftOut"]),
  id: idSchema,
  date: businessDateSchema,
  amount: decimalStringSchema,
  note: z.string(),
  balance: decimalStringSchema,
});
export type CompanyCheckHistoryLine = z.infer<typeof companyCheckHistoryLineSchema>;

/**
 * D129: registered company cheque (no face value). D145: the active page lists every cheque with
 * an open due (never one that has no order bill yet) with its dated records.
 */
export const companyCheckSchema = z.object({
  id: idSchema,
  bankName: z.string(),
  checkNumber: z.string(),
  /** Sum of posted charges. */
  chargedTotal: decimalStringSchema,
  /** Sum of posted payments. */
  paidTotal: decimalStringSchema,
  /** chargedTotal − paidTotal (floored at 0). */
  due: decimalStringSchema,
  createdAt: z.string(),
  /** D145: every posted charge and payment, oldest first, with the running due. */
  lines: z.array(companyCheckHistoryLineSchema),
});
export type CompanyCheckRecord = z.infer<typeof companyCheckSchema>;

const checkBankName = z
  .string()
  .trim()
  .min(1, { message: "validation.companyCheck.bankName" })
  .max(80, { message: "validation.companyCheck.bankName" });

const checkNumber = z
  .string()
  .trim()
  .min(1, { message: "validation.companyCheck.checkNumber" })
  .max(40, { message: "validation.companyCheck.checkNumber" });

export const companyCheckCreateRowSchema = z.object({
  bankName: checkBankName,
  checkNumber: checkNumber,
});
export type CompanyCheckCreateRow = z.input<typeof companyCheckCreateRowSchema>;

/** Bulk register cheques on the company-checks page. */
export const companyCheckBulkCreateRequestSchema = z.object({
  rows: z.array(companyCheckCreateRowSchema).min(1).max(100),
});
export type CompanyCheckBulkCreateRequest = z.input<typeof companyCheckBulkCreateRequestSchema>;

export const companyCheckListSchema = z.object({
  items: z.array(companyCheckSchema),
});
export type CompanyCheckList = z.infer<typeof companyCheckListSchema>;

/** Open cheques for the order picker (not fully paid). */
export const companyCheckPickerListSchema = z.object({
  items: z.array(
    z.object({
      id: idSchema,
      bankName: z.string(),
      checkNumber: z.string(),
      due: decimalStringSchema,
      label: z.string(),
    }),
  ),
});
export type CompanyCheckPickerList = z.infer<typeof companyCheckPickerListSchema>;

export const companyCheckPaymentRequestSchema = z.object({
  companyCheckId: idSchema,
  date: businessDateSchema,
  amount: positiveAmountStringSchema("validation.amountPositive"),
});
export type CompanyCheckPaymentRequest = z.input<typeof companyCheckPaymentRequestSchema>;

export const companyCheckPaymentSchema = z.object({
  id: idSchema,
  companyCheckId: idSchema,
  amount: decimalStringSchema,
  date: businessDateSchema,
  moneyEntryId: idSchema,
});
export type CompanyCheckPaymentRecord = z.infer<typeof companyCheckPaymentSchema>;

/** Completed cheques (due 0 after charges) for History. */
export const companyCheckHistoryItemSchema = z.object({
  id: idSchema,
  bankName: z.string(),
  checkNumber: z.string(),
  chargedTotal: decimalStringSchema,
  paidTotal: decimalStringSchema,
  /** D145: when the cheque was registered. */
  createdAt: z.string(),
  completedAt: z.string(),
  /** D145: business date of the record that brought the due to zero. */
  completedDate: businessDateSchema,
  lines: z.array(companyCheckHistoryLineSchema),
});
export type CompanyCheckHistoryItem = z.infer<typeof companyCheckHistoryItemSchema>;

export const companyCheckHistoryListSchema = z.object({
  items: z.array(companyCheckHistoryItemSchema),
});
export type CompanyCheckHistoryList = z.infer<typeof companyCheckHistoryListSchema>;

/**
 * D165: one cheque's share of a cheque-paid order (History → অর্ডার → চেক যোগ করুন). `paid` is
 * everything repaid on that cheque (a share may not drop below what the cheque can still carry).
 */
export const orderCheckShareSchema = z.object({
  companyCheckId: idSchema,
  bankName: z.string(),
  checkNumber: z.string(),
  label: z.string(),
  amount: decimalStringSchema,
  /** The cheque's whole due now (all its orders), for the dialog. */
  due: decimalStringSchema,
});
export type OrderCheckShare = z.infer<typeof orderCheckShareSchema>;

/** D165: the cheques one cheque-paid order is split over (one order group). */
export const orderCheckSharesSchema = z.object({
  /** Seed line of the order group (pass it back when saving). */
  entryId: idSchema,
  orderDate: businessDateSchema,
  /** The order's whole bill; the shares always add up to it. */
  total: decimalStringSchema,
  shares: z.array(orderCheckShareSchema),
});
export type OrderCheckShares = z.infer<typeof orderCheckSharesSchema>;

/** D165: the wanted split; a cheque left out gives up its whole share. */
export const orderCheckSharesRequestSchema = z.object({
  date: businessDateSchema,
  shares: z
    .array(
      z.object({
        companyCheckId: idSchema,
        amount: amountStringSchema("validation.companyCheck.shareAmount"),
      }),
    )
    .min(1, { message: "validation.companyCheck.required" })
    .max(20),
});
export type OrderCheckSharesRequest = z.input<typeof orderCheckSharesRequestSchema>;

/** Kept for request typing symmetry with other money posts. */
export const companyCheckAmountSchema = amountSchema;
