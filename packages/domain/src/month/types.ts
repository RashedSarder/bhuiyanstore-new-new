import type { DecimalInput } from "../decimal";

/** Inputs and results of the month engine (PLAN §2, §4). Quantities are pieces; money is BDT. */

export type ProductId = string;
export type StaffId = string;
export type ShopId = string;

export type PriceKind = "orderPrice" | "costPrice" | "salePrice";

export type CatalogProduct = {
  id: ProductId;
  /** Carton size snapshot for the month, used only for carton reports (PLAN §2.5). */
  piecesPerCarton: DecimalInput;
};

/**
 * One batch of a product (D49, D68): pieces bought or received at one cost and sale price.
 * `seq` numbers the product's batches 1, 2, … and continues across months.
 */
export type BatchInput = {
  /** D68: the stored batch id; absent = an automatic batch (`auto:<seq>`). */
  key?: string;
  seq: number;
  /** The day the batch started (`YYYY-MM-DD`), or `opening` for stock without a known date. */
  startDate: string;
  costPrice: DecimalInput;
  salePrice: DecimalInput;
  /** Pieces left; negative only for the newest batch while stock is short (deficit). */
  quantity: DecimalInput;
};

export type OpeningProduct = {
  stock: DecimalInput;
  /**
   * The FIFO batches, oldest first (D49). Without them non-zero `stock` becomes one batch at
   * `costPrice` / `salePrice`; when given (and not empty) they replace `stock`.
   */
  batches?: readonly BatchInput[];
  /** Goods ordered from the company and not yet received (Excel "Balance Quantity"). */
  dueFromCompany: DecimalInput;
  /**
   * Billed value of the undelivered goods (D48). Defaults to `dueFromCompany` × `orderPrice`.
   * The opening company payable already includes it (it is the balance after that billing).
   */
  dueFromCompanyValue?: DecimalInput;
  /** The previous month's last prices; day 1 carries them forward until changed. */
  orderPrice?: DecimalInput;
  costPrice?: DecimalInput;
  salePrice?: DecimalInput;
  /** Damaged pieces held in the godown, not saleable (D53); default 0. */
  damagedStock?: DecimalInput;
  /** Damaged pieces at the company waiting for its decision (D53); default 0. */
  damageAtCompany?: DecimalInput;
  /**
   * D109: damaged pieces still held, by the rate they were stored at. Absent in an opening or a
   * month-close snapshot from before this (read as none).
   */
  damageLots?: readonly { rate: DecimalInput; pieces: DecimalInput }[];
};

/** One person's money balances by type (D27, guide §11.9). Never one signed figure. */
export type StaffBalances = {
  advance?: DecimalInput;
  loan?: DecimalInput;
  shortage?: DecimalInput;
  /** We owe the person: excess handed in or business cost paid personally. */
  credit?: DecimalInput;
  salaryPayable?: DecimalInput;
  srLoan?: DecimalInput;
  owedToSr?: DecimalInput;
};

export type MonthOpening = {
  products: Readonly<Record<ProductId, OpeningProduct>>;
  /** Market due (বাজারের বকেয়া) by DSR; the key `""` holds due not attributed to a DSR. */
  marketDue?: Readonly<Record<StaffId, DecimalInput>>;
  /** The same market due by shop, for due entered against a shop (D35); a subset of `marketDue`. */
  shopDue?: Readonly<Record<ShopId, DecimalInput>>;
  staff?: Readonly<Record<StaffId, StaffBalances>>;
  /**
   * Positive = we owe the company; negative = money deposited with it. The balance after the
   * undelivered opening goods were billed (D48).
   */
  companyPayable?: DecimalInput;
  /** D63: the damage and incentive parts of the money deposited with the company; default 0. */
  companyDamageBalance?: DecimalInput;
  companyIncentiveBalance?: DecimalInput;
  /** D166: still owed on company cheques (never part of companyPayable); default 0. */
  companyCheckDue?: DecimalInput;
  /**
   * Cash and bank book opening balance by account (D52), from the opening's cash lines. The key
   * `""` is the "no account" bucket.
   */
  cashAccounts?: Readonly<Record<string, DecimalInput>>;
  /**
   * True when the opening is a month-close snapshot stored before the cash book (D52) and so has
   * no account balances: the engine starts the accounts at 0 and warns once.
   */
  cashSnapshotMissing?: boolean;
};

/**
 * One order placed with the company (D57): paid pieces at a carton rate plus free pieces. The
 * bill is `pieces × cartonRate ÷ piecesPerCarton`; free pieces add to the undelivered quantity.
 */
export type OrderInput = {
  pieces: DecimalInput;
  freePieces?: DecimalInput;
  /** Taka per carton. */
  cartonRate: DecimalInput;
  piecesPerCarton: DecimalInput;
  /** Caller's reference (e.g. the posted entry's id), echoed on the company ledger line. */
  ref?: string;
  /**
   * D63: the named balance parts that pay the bill first, always damage before incentive, each up
   * to what it holds; the rest comes from মোট জমা.
   */
  fundFrom?: readonly CompanyFund[];
  /** D171: the exact taka taken from each part (instead of `fundFrom`); the rest from মোট জমা. */
  fundAmounts?: FundAmounts;
  /** D63: orders posted together share a group, echoed on their ledger lines. */
  group?: string;
  /**
   * D129: bill is charged to a company cheque — do not raise `companyPayable` or consume
   * damage/incentive/deposit funds.
   */
  paidByCheck?: boolean;
};

/** D63: the named parts of the company balance an order may be paid from. */
export const companyFunds = ["damage", "incentive"] as const;
export type CompanyFund = (typeof companyFunds)[number];
export type FundAmounts = { readonly [K in CompanyFund]?: DecimalInput | undefined };

/**
 * D171: a later change of how a posted order was paid (History → অর্ডার → খাত ভাগ করুন). Signed:
 * + is taken from the part and goes back to মোট জমা, − is given back to the part.
 */
export type FundShiftInput = {
  /** The order's group (or its line's id when it has none). */
  group: string;
  damage: DecimalInput;
  incentive: DecimalInput;
  ref?: string;
};

export type ProductDayInput = {
  /** Pieces ordered at the current order price (importer/history); see `orders` (D57). */
  ordered?: DecimalInput;
  /** Orders with a carton rate and free goods (D57); each is billed on its day. */
  orders?: readonly OrderInput[];
  received?: DecimalInput;
  /**
   * D68: receipts into a named batch (an order lot) at the receipt's prices, which become the
   * batch's from that day. They count in `received` totals and the undelivered pool like it.
   */
  batchReceipts?: readonly BatchReceiptInput[];
  /** Damage recorded at product level (Excel column N); DSR lines may add their own. */
  damaged?: DecimalInput;
  /**
   * Pieces found damaged in the godown (D53, stock entry kind damage): saleable stock falls and
   * the cost is charged, so gross profit falls; no sales effect. They become damaged stock.
   */
  godownDamaged?: DecimalInput;
  /** Damaged pieces sent to the company (D53); leave damaged stock, wait at the company. */
  companyDispatched?: DecimalInput;
  /** Pieces the company rejected and sent back (D53); back in damaged stock, no longer at company. */
  companyRejected?: DecimalInput;
  /** Damaged pieces disposed of here with approval (D53); leave damaged stock. */
  writtenOff?: DecimalInput;
  /**
   * Good pieces handed to buyers straight from the godown for their damaged ones (D17). They
   * leave stock and count in the damage value; unlike `damaged` they were never issued, so sold
   * pieces and sales are unchanged.
   */
  replacedFromStock?: DecimalInput;
  /**
   * Company replacements for damaged goods, accepted into saleable stock (D17). No bill, no due
   * from company and no payable; quantity × reviewed unit cost is the replacement recovery.
   */
  replacements?: readonly { quantity: DecimalInput; unitCost: DecimalInput }[];
  /**
   * Free goods the company gave as an incentive (D16): saleable stock with no bill, no due from
   * company and no payable. Shown on the company ledger as a memo without an amount.
   */
  incentiveReceived?: DecimalInput;
  /**
   * Money the company returned for damaged goods sent to it (D33). Quantity × price per piece
   * lowers what we owe the company only (D47 amendment: not profit); stock and gross profit are
   * unchanged.
   */
  companyRefunds?: readonly {
    quantity: DecimalInput;
    unitCost: DecimalInput;
    ref?: string;
    /**
     * D164: a ড্যামেজ জমা (কোম্পানিতে জমা page): the pieces leave now, the money is pending until
     * received on the receive page. Without it (a damage case refund) the money is received.
     */
    claim?: boolean;
  }[];
  /**
   * D131: saleable floor stock returned to the company as money from a named batch. Pieces leave
   * that batch; quantity × unitCost raises the damage balance (same money effect as companyRefunds)
   * without touching damaged lots or charging godown damage cost.
   */
  batchDamageDeposits?: readonly {
    key: string;
    seq: number;
    quantity: DecimalInput;
    unitCost: DecimalInput;
    ref?: string;
  }[];
  /**
   * D152: batch rate changes of the day, applied at the end of the day in this order: every piece
   * left in `fromKey` moves into the new batch `key` at its prices (`fromKey` is archived).
   */
  batchRateChanges?: readonly (BatchPricing & { fromKey: string })[];
  /** A price present here changes it from this day on (carry-forward). */
  orderPrice?: DecimalInput;
  costPrice?: DecimalInput;
  salePrice?: DecimalInput;
};

/** D68: a named batch and the per-piece prices a receipt or DSR line uses for it. */
export type BatchPricing = {
  key: string;
  seq: number;
  costPrice: DecimalInput;
  salePrice: DecimalInput;
};

export type BatchReceiptInput = BatchPricing & { quantity: DecimalInput };

/** A DSR line's batch; a missing price is the batch's current one. */
export type LineBatchInput = Omit<BatchPricing, "costPrice" | "salePrice"> &
  Partial<Pick<BatchPricing, "costPrice" | "salePrice">>;

/** Pieces sold at a price other than the day's sale price (D06). */
export type PriceSplitInput = { quantity: DecimalInput; unitPrice: DecimalInput };

export type DsrLineInput = {
  staffId: StaffId;
  /**
   * D154: the SR who owns the sheet this line was entered on (D122). Only copied to the result for
   * the dashboard's SR-wise table; no figure reads it. Absent = the line's own DSR.
   */
  srId?: StaffId;
  productId: ProductId;
  /** Samari: pieces issued (cartons × carton size + loose pieces, converted before input). */
  issued?: DecimalInput;
  /** Firot: unsold pieces returned. */
  returned?: DecimalInput;
  damaged?: DecimalInput;
  priceSplits?: readonly PriceSplitInput[];
  /** Taka given to shops on this line (D41); lowers its sales, cash and profit. */
  commission?: DecimalInput;
  /**
   * D109: taka per damaged piece stored for the company claim. Absent = the line's sale price.
   * It does not change the sheet's sales, profit or cash, and it does not reprice the batch.
   */
  damageRate?: DecimalInput;
  /**
   * D68: the batch the pieces come from, at these prices (sales at its sale price, cost at its
   * purchase price). Absent = the oldest batches first (FIFO, history).
   */
  batch?: LineBatchInput;
};

export type MoneyKind =
  | "marketDueNew"
  | "marketDueCollected"
  | "srIncentive"
  | "expense"
  | "staffAdvance"
  | "staffLoan"
  | "staffShortage"
  | "staffRepayment"
  | "staffExcess"
  | "staffCostPaid"
  | "staffCreditPaid"
  | "staffAbsent"
  | "salaryAccrual"
  | "salaryRecovery"
  | "salaryPaid"
  | "srLoan"
  | "srRepayment"
  | "srOwed"
  | "srPayment"
  | "staffOffset"
  | "srOffset"
  | "supplierDeposit"
  | "companyIncentive"
  | "cashTransfer"
  | "rebateClaim"
  /** D129: cash out to repay a company cheque due; does not touch companyPayable. */
  | "companyCheckPayment"
  /** D155: monthly operating cost (godown/garage rent, electricity): profit only, no cash. */
  | "monthlyExpense"
  /** D162: অডিট cost: profit only, no cash, no category. */
  | "auditExpense"
  /** D163/D164: পুরোনো ড্যামেজ money the company owes us: pending until received, no cash. */
  | "companyDamage"
  /** D164: incentive money received from the company (raises the incentive part, income). */
  | "companyIncentiveReceipt"
  /** D164: damage money received from the company (raises the damage part). */
  | "companyDamageReceipt";

/** The owed buckets in recovery/allocation order: advance, then loan, then shortage. */
export const owedBuckets = ["advance", "loan", "shortage"] as const;
export type OwedBucket = (typeof owedBuckets)[number];

export type MoneyEntryInput = {
  kind: MoneyKind;
  /** Always positive; the kind decides the direction (D27). */
  amount: DecimalInput;
  staffId?: StaffId;
  /** The shop of a market due entry (D35); it still counts under its DSR as well. */
  shopId?: ShopId;
  /** Expense category for `expense` and `staffCostPaid`. */
  category?: string;
  /** D105: the product a `companyIncentive` or `rebateClaim` is tagged to, for the statement. */
  productId?: ProductId;
  /** Explicit allocation for repayments and salary recovery; default advance → loan → shortage. */
  allocation?: Partial<Record<OwedBucket, DecimalInput>>;
  /** Caller's reference (e.g. the posted entry's id), echoed on staff ledger lines. */
  ref?: string;
  /**
   * The cash book account the money moves (D52): the source of a transfer, the account of a
   * deposit or of any kind with a cash effect. Omitted = the day's default account.
   */
  account?: string;
  /** The receiving account of a `cashTransfer`. */
  toAccount?: string;
};

export type DayInput = {
  /** Business date `YYYY-MM-DD`; days must be in ascending order. */
  date: string;
  products?: Readonly<Record<ProductId, ProductDayInput>>;
  dsrLines?: readonly DsrLineInput[];
  money?: readonly MoneyEntryInput[];
  /** D171: fund changes of posted orders, applied at the end of the day. */
  fundShifts?: readonly FundShiftInput[];
  /** The account that takes the day's sales cash and entries without one (D52); `""` when none. */
  defaultCashAccount?: string;
  /** Default account of a supplier deposit (the first bank account); falls back to the cash one. */
  defaultDepositAccount?: string;
};

export type MonthInput = {
  products: readonly CatalogProduct[];
  opening: MonthOpening;
  days: readonly DayInput[];
  /**
   * D65: false in a company run, whose staff balances only see that company's entries; the
   * tenant-wide staff run owns staff balances and their warnings. Default true.
   */
  staffWarnings?: boolean;
};

export type WarningCode =
  | "NEGATIVE_STOCK"
  | "MISSING_PRICE"
  | "NEGATIVE_MARKET_DUE"
  | "REPAYMENT_EXCEEDS_DUE"
  | "NEGATIVE_BALANCE"
  | "CASH_SNAPSHOT_MISSING";

export type EngineWarning = {
  code: WarningCode;
  date: string;
  productId?: ProductId;
  staffId?: StaffId;
  detail?: string;
};

export type ProductDayResult = {
  productId: ProductId;
  ordered: string;
  received: string;
  issued: string;
  returned: string;
  delivered: string;
  damaged: string;
  /** Pieces found damaged in the godown (D53); stock and cost fall, sales do not. */
  godownDamaged: string;
  sold: string;
  orderPrice: string | null;
  costPrice: string | null;
  salePrice: string | null;
  /** Shop commission on the day's DSR lines (D41); already taken out of `sales`. */
  commission: string;
  sales: string;
  cost: string;
  grossProfit: string;
  /** D60: samari value, issued × the day's sale price. */
  issuedValue: string;
  returnValue: string;
  orderValue: string;
  /** Excess receipt billed at once (D48): pieces received beyond what was ordered. */
  receiptBill: string;
  /** Billed value of the goods received: released undelivered value + `receiptBill`. */
  receiptValue: string;
  receiptSale: string;
  damageValue: string;
  /** Damage money refund + company replacement goods at unit cost (D47 memo; not profit). */
  damageRecovery: string;
  replacedFromStock: string;
  replacementReceived: string;
  incentiveReceived: string;
  dueFromCompany: string;
  /** Billed value of the goods not yet received (D48). */
  dueFromCompanyValue: string;
  stock: string;
  /** Σ batch quantity × batch cost (D49). */
  stockValue: string;
  /** The batches left at the end of the day, oldest first; the newest may be 0 (D49). */
  batches: BatchResult[];
  /** Damaged pieces held in the godown at the end of the day (D53). */
  damagedStock: string;
  /** Damaged pieces at the company awaiting its decision (D53). */
  damageAtCompany: string;
  /** D109: pieces still held at each stored rate. A deposited rate is omitted. */
  damageLots: { rate: string; pieces: string }[];
};

/** A batch with what is left of it (D49). */
export type BatchResult = {
  /** D68: the stored batch id, or `auto:<seq>` for an automatic batch. */
  key: string;
  seq: number;
  startDate: string;
  costPrice: string;
  salePrice: string;
  quantity: string;
  /** quantity × costPrice. */
  value: string;
};

/** The pieces of one DSR line taken from one batch, in FIFO order (D49). */
export type LineAllocationResult = {
  key: string;
  seq: number;
  /** Negative only for a line that returns pieces (net below zero). */
  quantity: string;
  costPrice: string;
  salePrice: string;
};

export type PersonDayResult = {
  staffId: StaffId;
  /** D154: the line's sheet-owner SR, copied from the input; absent when the input had none. */
  srId?: StaffId;
  productId: ProductId;
  issued: string;
  returned: string;
  net: string;
  damaged: string;
  /** D119: claim rate for damaged pieces; null when none / legacy. */
  damageRate: string | null;
  /** Excel's person amount: net × sale price (+ split adjustment − commission); damaged included. */
  amount: string;
  /** issued − returned − damaged. */
  sold: string;
  commission: string;
  /** sold × sale price (+ split adjustment − commission): what the DSR sold for cash or due. */
  soldValue: string;
  /** FIFO allocation of `net` over the batches (D49); the first `sold` pieces are sold. */
  allocations: LineAllocationResult[];
};

/** One DSR's money for a day (D39 cash check): sales, dues and costs paid from that cash. */
export type DsrDayMoneyResult = {
  staffId: StaffId;
  sales: string;
  marketDueNew: string;
  marketDueCollected: string;
  /** `staffCostPaid` entries: business costs the DSR paid personally. */
  costPaid: string;
  /** D62: repayments − advances − shortages of the DSR that day (signed, adds to expected cash). */
  staffMoney: string;
};

export type DayMoneyResult = {
  /** Net of shop commission (D41). */
  sales: string;
  commission: string;
  marketDueNew: string;
  marketDueCollected: string;
  srIncentive: string;
  expenses: string;
  cashIn: string;
  cashOut: string;
  /** হাতে অবশিষ্ট টাকা: sales + cash in − cash out (PLAN §2.4). */
  cashLeft: string;
  banked: string;
};

export type DayResult = {
  date: string;
  products: ProductDayResult[];
  persons: PersonDayResult[];
  /** Per DSR with sheet lines or DSR-level money that day. */
  dsrs: DsrDayMoneyResult[];
  money: DayMoneyResult;
};

export type ProductMonthResult = {
  productId: ProductId;
  ordered: string;
  received: string;
  issued: string;
  returned: string;
  delivered: string;
  damaged: string;
  godownDamaged: string;
  sold: string;
  orderTotal: string;
  receiptTotal: string;
  receiptSaleTotal: string;
  commissionTotal: string;
  salesTotal: string;
  costTotal: string;
  profitTotal: string;
  returnValue: string;
  damageValue: string;
  damageRecovery: string;
  replacedFromStock: string;
  replacementReceived: string;
  replacementValue: string;
  incentiveReceived: string;
  salesCartons: string;
  closingStock: string;
  closingValue: string;
  closingAtSale: string;
  closingCartons: string;
  /** The batches at the end of the range, oldest first (D49). */
  closingBatches: BatchResult[];
  dueFromCompany: string;
  dueFromCompanyValue: string;
  /** Damaged goods stock in the godown, and damaged pieces at the company (D53). */
  damagedStock: string;
  damageAtCompany: string;
};

export type PersonMonthResult = {
  staffId: StaffId;
  products: { productId: ProductId; net: string; cartons: string; amount: string }[];
  amount: string;
};

export type StaffMonthResult = {
  staffId: StaffId;
  opening: StaffBalanceValues;
  closing: StaffBalanceValues;
  /** আমাদের পাওনা = advance + loan + shortage + SR loan. */
  owesUs: string;
  /** আমরা দেব = credit + salary payable + owed to SR. */
  weOwe: string;
};

export type MonthResult = {
  products: ProductMonthResult[];
  totals: {
    orderTotal: string;
    receiptTotal: string;
    commissionTotal: string;
    salesTotal: string;
    costTotal: string;
    profitTotal: string;
    damageValue: string;
    damageRecovery: string;
    replacementValue: string;
    closingValue: string;
  };
  persons: PersonMonthResult[];
  marketDue: {
    opening: string;
    added: string;
    collected: string;
    closing: string;
    byDsr: {
      staffId: StaffId;
      opening: string;
      added: string;
      collected: string;
      closing: string;
    }[];
    byShop: {
      shopId: ShopId;
      opening: string;
      added: string;
      collected: string;
      closing: string;
    }[];
  };
  staff: StaffMonthResult[];
  companyPayable: {
    opening: string;
    /** Σ order bills (D48): an order is billed on its day. */
    orders: string;
    /** Σ excess receipt bills: goods received beyond what was ordered. */
    receipts: string;
    deposits: string;
    /** Incentive money that lowered the balance: rebates and received incentive (D164). */
    incentives: string;
    /** Damage money that lowered the balance: floor damage deposits and received damage (D164). */
    damageRefunds: string;
    /** D164: incentive / damage money the company now owes us (pending when entered). */
    incentiveClaims: string;
    damageClaims: string;
    /** D133/D164: damage value handed to the company: damage claims + floor damage deposits. */
    damageDeposited: string;
    /** D63: money put in so a deposit never takes the cash book below zero. */
    investments: string;
    closing: string;
    /** D63: the damage and incentive parts of the deposited money at the start and end. */
    damageBalanceOpening: string;
    incentiveBalanceOpening: string;
    damageBalance: string;
    incentiveBalance: string;
    /** Billed value of goods ordered and not yet received, at the start and end of the range. */
    undeliveredOpening: string;
    undeliveredClosing: string;
    /** D166: owed on company cheques at the start and end; cheque-paid bills and repayments. */
    checkDueOpening: string;
    checkOrders: string;
    checkPayments: string;
    checkDueClosing: string;
  };
  profit: {
    gross: string;
    salaries: string;
    expenses: string;
    expensesByCategory: Record<string, string>;
    srIncentive: string;
    /** gross − salaries − expenses − SR incentive (D20); damage recovery is not profit (D47). */
    net: string;
    /** Net before the SR incentive (Excel's monthly profit, PLAN §2.5). */
    netWithoutIncentive: string;
  };
  cashLeftTotal: string;
  /** The cash and bank book per account over the range (D52). */
  cashBook: CashBookAccountResult[];
};

export type CashBookAccountResult = {
  /** The account id, or `""` for money with no account. */
  accountId: string;
  opening: string;
  /** Σ money in (including transfers in and the day's sales cash). */
  in: string;
  out: string;
  closing: string;
};

export type StaffBalanceValues = Required<Record<keyof StaffBalances, string>>;

/** A batch as the closing carries it into the next opening (D49). */
export type BatchCarry = {
  key?: string;
  seq: number;
  startDate: string;
  costPrice: string;
  salePrice: string;
  quantity: string;
};

/** Next month's opening; assignable to `MonthOpening`. */
export type MonthClosing = {
  products: Record<
    ProductId,
    {
      stock: string;
      dueFromCompany: string;
      dueFromCompanyValue: string;
      /** D49: the FIFO batches; absent in snapshots stored before batches (one is derived). */
      batches?: BatchCarry[];
      /** D53: absent in snapshots stored before damaged-goods stock; read as 0. */
      damagedStock?: string;
      damageAtCompany?: string;
      /** D109: absent in snapshots stored before rate-wise damage; read as none. */
      damageLots?: { rate: string; pieces: string }[];
    } & Partial<Record<PriceKind, string>>
  >;
  marketDue: Record<StaffId, string>;
  shopDue: Record<ShopId, string>;
  staff: Record<StaffId, StaffBalanceValues>;
  companyPayable: string;
  /**
   * D166: still owed on company cheques. Absent in snapshots stored before it: the application
   * fills it from the cheque tables.
   */
  companyCheckDue?: string;
  /** D63: absent in snapshots stored before the balance parts; read as 0. */
  companyDamageBalance?: string;
  companyIncentiveBalance?: string;
  /** Cash and bank book balances by account (D52); absent in snapshots stored before it. */
  cashAccounts?: Record<string, string>;
};

/** One market due entry against a shop, in posting order, with the shop's due after it. */
export type ShopEntryResult = {
  date: string;
  ref?: string;
  shopId: ShopId;
  staffId?: StaffId;
  kind: "marketDueNew" | "marketDueCollected";
  amount: string;
  balance: string;
};

/** One money entry's effect on a person's account (D27 statement line), in posting order. */
export type StaffEntryResult = {
  date: string;
  ref?: string;
  staffId: StaffId;
  kind: MoneyKind;
  amount: string;
  /** Signed change per balance made by this entry. */
  change: StaffBalanceValues;
  /** Balances after this entry. */
  balances: StaffBalanceValues;
};

export type CompanyEntryKind =
  | "order"
  | "receipt"
  | "deposit"
  | "incentive"
  | "rebate"
  | "damageRefund"
  /** D163/D164: পুরোনো ড্যামেজ money (no product): pending, a memo until received. */
  | "damage"
  /** D164: incentive / damage money received from the company (the receive page). */
  | "incentiveReceived"
  | "damageReceived"
  /** D166: a cheque repayment: lowers the cheque due, never the balance. */
  | "checkPayment"
  /** D171: a posted order's bill moved between the balance parts; the balance is unchanged. */
  | "fundShift"
  | "freeGoods"
  | "replacement"
  | "investment";

/**
 * One movement of what we owe the company, in posting order (D48): an order bill and the bill of
 * goods received beyond the order (`receipt`, amount may be 0) raise it; a deposit, a cash
 * incentive or a damage money return lower it. `freeGoods` (amount 0), `replacement` (amount
 * = quantity × unit cost) and `investment` (D63, money put in before a deposit) are memos that do
 * not move the balance.
 */
export type CompanyEntryResult = {
  date: string;
  kind: CompanyEntryKind;
  amount: string;
  ref?: string;
  /** The product of an order, receipt, damage money return, free goods or replacement. */
  productId?: ProductId;
  /** Pieces ordered (paid), received, given free or replaced. */
  quantity?: string;
  /**
   * Receipt only (D82): billed value of ordered goods now in hand. It lowers the undelivered
   * value and does not move the company balance. `amount` on that row is only the excess bill.
   */
  released?: string;
  /** Order only (D57): free pieces ordered with it, and the carton rate. */
  freeQuantity?: string;
  cartonRate?: string;
  /**
   * Order (D63): the bill paid from the damage part, the incentive part and মোট জমা. A
   * `fundShift` (D171) carries the signed changes, which add up to zero.
   */
  fromDamage?: string;
  fromIncentive?: string;
  fromDeposit?: string;
  /** Order only (D166): the bill paid by company cheque (moves the cheque due, not the balance). */
  fromCheck?: string;
  /** Order or fund change: the group of orders posted together (D63). */
  group?: string;
  /**
   * D164: money the company owes us, not yet received (a money incentive, পুরোনো ড্যামেজ or a
   * ড্যামেজ জমা of damaged pieces). A memo: it moves no balance until received.
   */
  pending?: boolean;
  /** What we owe the company after this entry (negative = money deposited with it). */
  balance: string;
  /** D63: the damage and incentive parts of the deposited money after this entry. */
  damageBalance: string;
  incentiveBalance: string;
  /** Billed value of goods ordered and not yet received, after this entry. */
  undelivered: string;
};

export type CashEntryType = "sales" | "investment" | MoneyKind;

/**
 * One movement of a cash book account (D52): a day's sales cash, a money entry or one side of a
 * transfer, in posting order, with that account's balance after it.
 */
export type CashEntryResult = {
  date: string;
  ref?: string;
  /** `sales` (the day's sales cash), `investment` (D63) or the money kind. */
  type: CashEntryType;
  account: string;
  in: string;
  out: string;
  balance: string;
  /** For a transfer, the other account. */
  counterAccount?: string;
};

export type MonthOutput = {
  days: DayResult[];
  month: MonthResult;
  closing: MonthClosing;
  staffEntries: StaffEntryResult[];
  companyEntries: CompanyEntryResult[];
  shopEntries: ShopEntryResult[];
  cashEntries: CashEntryResult[];
  warnings: EngineWarning[];
};
