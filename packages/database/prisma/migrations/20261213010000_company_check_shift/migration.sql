-- D165: move part of a cheque order's bill to another cheque (History → অর্ডার → চেক যোগ করুন).
CREATE TABLE "company_check_shift" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "company_id" TEXT NOT NULL,
    "company_check_id" TEXT NOT NULL,
    "order_group" TEXT NOT NULL,
    "shift_group" TEXT NOT NULL,
    "amount" DECIMAL(20,2) NOT NULL,
    "date" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'posted',
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversed_at" TIMESTAMP(3),

    CONSTRAINT "company_check_shift_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "company_check_shift_company_check_id_idx" ON "company_check_shift"("company_check_id");

CREATE INDEX "company_check_shift_company_id_order_group_idx" ON "company_check_shift"("company_id", "order_group");

ALTER TABLE "company_check_shift" ADD CONSTRAINT "company_check_shift_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "company_check_shift" ADD CONSTRAINT "company_check_shift_company_check_id_fkey" FOREIGN KEY ("company_check_id") REFERENCES "company_check"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
