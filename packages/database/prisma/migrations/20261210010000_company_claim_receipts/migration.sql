-- D164: কোম্পানির হিসাব → ড্যামেজ ও ইনসেনটিভ রিসিভ. A money incentive, পুরোনো ড্যামেজ or ড্যামেজ জমা
-- is now pending; two new money kinds receive it (any amount, any date): companyIncentiveReceipt
-- and companyDamageReceipt lower what we owe the company and raise the incentive / damage part.
-- No cash or cash book effect. Existing money entries are not touched.
ALTER TABLE "money_entry" DROP CONSTRAINT "money_entry_kind";
ALTER TABLE "money_entry" ADD CONSTRAINT "money_entry_kind" CHECK ("kind" IN (
    'marketDueNew', 'marketDueCollected', 'srIncentive', 'expense', 'staffAdvance', 'staffLoan',
    'staffShortage', 'staffRepayment', 'staffExcess', 'staffCostPaid', 'staffCreditPaid',
    'staffAbsent', 'salaryAccrual', 'salaryRecovery', 'salaryPaid', 'srLoan', 'srRepayment',
    'srOwed', 'srPayment', 'staffOffset', 'srOffset', 'supplierDeposit', 'companyIncentive',
    'cashTransfer', 'rebateClaim', 'companyCheckPayment', 'monthlyExpense', 'auditExpense',
    'companyDamage', 'companyIncentiveReceipt', 'companyDamageReceipt'
));
