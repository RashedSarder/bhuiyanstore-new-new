-- D159: হাজিরা বোনাস on a payroll line. Given at Pay Now to a person with no absent fee that
-- month; it is part of the posted salary accrual and always paid in cash (never recovered).
-- Existing lines get 0, so their figures do not change.
ALTER TABLE "payroll_line" ADD COLUMN "attendance_bonus" DECIMAL(20,2) NOT NULL DEFAULT 0;
ALTER TABLE "payroll_line" ADD CONSTRAINT "payroll_line_attendance_bonus_nonnegative"
  CHECK ("attendance_bonus" >= 0);
