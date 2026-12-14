-- D163: কোম্পানির হিসাব → পুরোনো ড্যামেজ. New money kind companyDamage (date, amount): raises the
-- damage part (ড্যামেজ ব্যালান্স) and lowers what we owe the company like a damage money return;
-- no cash, cash book, stock or profit effect. Existing money entries are not touched.
ALTER TABLE "money_entry" DROP CONSTRAINT "money_entry_kind";
ALTER TABLE "money_entry" ADD CONSTRAINT "money_entry_kind" CHECK ("kind" IN (
    'marketDueNew', 'marketDueCollected', 'srIncentive', 'expense', 'staffAdvance', 'staffLoan',
    'staffShortage', 'staffRepayment', 'staffExcess', 'staffCostPaid', 'staffCreditPaid',
    'staffAbsent', 'salaryAccrual', 'salaryRecovery', 'salaryPaid', 'srLoan', 'srRepayment',
    'srOwed', 'srPayment', 'staffOffset', 'srOffset', 'supplierDeposit', 'companyIncentive',
    'cashTransfer', 'rebateClaim', 'companyCheckPayment', 'monthlyExpense', 'auditExpense',
    'companyDamage'
));
