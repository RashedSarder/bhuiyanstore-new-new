-- D171: the exact taka an order takes from the damage / incentive part of the company balance, and
-- later dated changes of it on a posted order (History → অর্ডার → খাত ভাগ করুন). Existing orders keep
-- null amounts and their "fund_from" rule, so no stored figure changes.
ALTER TABLE "stock_entry" ADD COLUMN "fund_damage" DECIMAL(20,6);
ALTER TABLE "stock_entry" ADD COLUMN "fund_incentive" DECIMAL(20,6);
ALTER TABLE "stock_entry" ADD CONSTRAINT "stock_entry_fund_amounts" CHECK (
    ("kind" = 'order' OR ("fund_damage" IS NULL AND "fund_incentive" IS NULL))
    AND ("fund_damage" IS NULL OR "fund_damage" >= 0)
    AND ("fund_incentive" IS NULL OR "fund_incentive" >= 0)
);

CREATE TABLE "company_fund_shift" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "order_group" TEXT NOT NULL,
    "damage" DECIMAL(20,6) NOT NULL,
    "incentive" DECIMAL(20,6) NOT NULL,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'posted',
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversed_at" TIMESTAMP(3),

    CONSTRAINT "company_fund_shift_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "company_fund_shift_company_id_date_idx" ON "company_fund_shift"("company_id", "date");

CREATE INDEX "company_fund_shift_company_id_order_group_idx" ON "company_fund_shift"("company_id", "order_group");

ALTER TABLE "company_fund_shift" ADD CONSTRAINT "company_fund_shift_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
