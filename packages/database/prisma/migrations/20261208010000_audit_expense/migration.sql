-- D162: বেতন ও খরচ → অডিট. New money kind auditExpense (date, reason in note, amount): lowers that
-- month's নিট প্রফিট like monthlyExpense, never cash left, হাতে জমা or the cash book.
-- Existing money entries are not touched.
ALTER TABLE "money_entry" DROP CONSTRAINT "money_entry_kind";
ALTER TABLE "money_entry" ADD CONSTRAINT "money_entry_kind" CHECK ("kind" IN (
    'marketDueNew', 'marketDueCollected', 'srIncentive', 'expense', 'staffAdvance', 'staffLoan',
    'staffShortage', 'staffRepayment', 'staffExcess', 'staffCostPaid', 'staffCreditPaid',
    'staffAbsent', 'salaryAccrual', 'salaryRecovery', 'salaryPaid', 'srLoan', 'srRepayment',
    'srOwed', 'srPayment', 'staffOffset', 'srOffset', 'supplierDeposit', 'companyIncentive',
    'cashTransfer', 'rebateClaim', 'companyCheckPayment', 'monthlyExpense', 'auditExpense'
));
