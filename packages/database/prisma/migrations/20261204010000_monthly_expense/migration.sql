-- D155: monthly operating cost. গোডাউন ভাড়া, গ্যারেজ ভাড়া and বিদ্যুৎ বিল leave the daily sheet
-- for বেতন ও খরচ → মাসিক খরচ. They lower নিট প্রফিট only, never the day's হাতে জমা.
-- Existing money entries are not touched: past daily-sheet rows stay kind 'expense'.

-- A category is entered either on the daily sheet or on the monthly page.
ALTER TABLE "expense_category" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'daily';
ALTER TABLE "expense_category" ADD CONSTRAINT "expense_category_kind"
  CHECK ("kind" IN ('daily', 'monthly'));
UPDATE "expense_category" SET "kind" = 'monthly'
  WHERE "name" IN ('গোডাউন ভাড়া', 'গ্যারেজ ভাড়া', 'বিদ্যুৎ বিল');

-- New money kind monthlyExpense. companyCheckPayment (D129) was never added to this list; it is
-- added here too so the check-payment posting the app already does is allowed by the database.
ALTER TABLE "money_entry" DROP CONSTRAINT "money_entry_kind";
ALTER TABLE "money_entry" ADD CONSTRAINT "money_entry_kind" CHECK ("kind" IN (
    'marketDueNew', 'marketDueCollected', 'srIncentive', 'expense', 'staffAdvance', 'staffLoan',
    'staffShortage', 'staffRepayment', 'staffExcess', 'staffCostPaid', 'staffCreditPaid',
    'staffAbsent', 'salaryAccrual', 'salaryRecovery', 'salaryPaid', 'srLoan', 'srRepayment',
    'srOwed', 'srPayment', 'staffOffset', 'srOffset', 'supplierDeposit', 'companyIncentive',
    'cashTransfer', 'rebateClaim', 'companyCheckPayment', 'monthlyExpense'
));
