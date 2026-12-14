"use client";

import type { ReportRange, StaffStatement, StaffStatementLine } from "@bsd/contracts";
import { firstOfMonth, lastOfMonth, monthOf, shiftMonth } from "@bsd/domain";
import { formatBusinessDate, formatMonth, t, type TranslationKey } from "@bsd/i18n";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/button";
import { DatePicker, MonthPicker, Popover } from "@/components/date-picker";
import { Field } from "@/components/field";
import { Icon } from "@/components/icons";
import { QueryError } from "@/components/query-error";
import { SummarySkeleton } from "@/components/skeleton";
import { StatePanel } from "@/components/state-panel";
import { useStaffStatement } from "@/data/queries";
import {
  money,
  tableClass,
  tdClass,
  tdNum,
  thClass,
  thNum,
  theadClass,
} from "@/components/data-table";
import { TableScroller } from "@/components/table-scroller";
import { StaffCashEntry } from "@/features/daily/staff-cash-entry";
import type { RowAction } from "@/features/reports/report-view";
import { PrintButton, PrintHeader } from "@/features/shell/print";
import { useCurrentWorkspace } from "@/features/shell/workspace-context";
import { useToday } from "@/lib/today";

export type StaffPerson = { staffId: string; staffName: string };

function Empty({ text }: { text: string }) {
  return (
    <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-text-muted">
      {text}
    </p>
  );
}

/** D163: a plain-language line for each kind on the বিবরণী (kinds without one show the label only). */
const EXPLAIN: Partial<Record<StaffStatementLine["kind"], TranslationKey>> = {
  staffAdvance: "staffStatement.explain.staffAdvance",
  staffLoan: "staffStatement.explain.staffLoan",
  staffShortage: "staffStatement.explain.staffShortage",
  staffRepayment: "staffStatement.explain.staffRepayment",
  staffExcess: "staffStatement.explain.staffExcess",
  staffCostPaid: "staffStatement.explain.staffCostPaid",
  staffCreditPaid: "staffStatement.explain.staffCreditPaid",
  staffAbsent: "staffStatement.explain.staffAbsent",
  salaryAccrual: "staffStatement.explain.salaryAccrual",
  salaryRecovery: "staffStatement.explain.salaryRecovery",
  salaryPaid: "staffStatement.explain.salaryPaid",
  staffOffset: "staffStatement.explain.staffOffset",
  srLoan: "staffStatement.explain.srLoan",
  srRepayment: "staffStatement.explain.srRepayment",
  srOwed: "staffStatement.explain.srOwed",
  srPayment: "staffStatement.explain.srPayment",
  srOffset: "staffStatement.explain.srOffset",
};

/** D163: which month's salary a payroll line was (often last month's, paid this month). */
const PAYROLL_EXPLAIN: Partial<Record<StaffStatementLine["kind"], TranslationKey>> = {
  salaryPaid: "staffStatement.payroll.salaryPaid",
  salaryAccrual: "staffStatement.payroll.salaryAccrual",
  salaryRecovery: "staffStatement.payroll.salaryRecovery",
};

const isZero = (value: string) => !/[1-9]/.test(value);
const abs = (value: string) => (value.startsWith("-") ? value.slice(1) : value);

/** D163: বেতন − অনুপস্থিতি ফি − আমাদের পাওনা = পাবে, the বিবরণী's one row under the table. */
function SalaryRow({ salary }: { salary: NonNullable<StaffStatement["salary"]> }) {
  const paid = !isZero(salary.paid);
  return (
    <tr className="border-t-2 border-border bg-surface-muted/50">
      <td className={tdClass} colSpan={6}>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 tabular-nums">
          <span className="text-text-muted">
            {formatMonth(salary.month)} {t("staffStatement.salary.title")}:
          </span>
          <span>
            {t("staffStatement.salary.salary")} {money(salary.salary)}
          </span>
          {!isZero(salary.bonus) ? (
            <span className="text-success">
              + {t("staffStatement.salary.bonus")} {money(salary.bonus)}
            </span>
          ) : null}
          <span className="text-error">
            − {t("staffStatement.salary.absent")} {money(salary.absent)}
          </span>
          <span className="text-error">
            − {t("staffStatement.salary.owed")} {money(salary.recovery)}
          </span>
          {paid ? (
            <>
              <span>
                = {t("staffStatement.salary.total")} {money(salary.cash)}
              </span>
              <span className="text-error">
                − {t("staffStatement.salary.paid")} {money(salary.paid)}
                {salary.paidDate ? ` (${formatBusinessDate(salary.paidDate)})` : null}
              </span>
              <span className="text-base font-semibold text-success">
                = {t("staffStatement.salary.remaining")} {money(salary.remaining)}
              </span>
            </>
          ) : (
            <span className="text-base font-semibold text-success">
              = {t("staffStatement.salary.cash")} {money(salary.cash)}
            </span>
          )}
        </div>
        {!salary.posted ? (
          <p className="mt-1 text-xs text-text-muted">{t("staffStatement.salary.proposed")}</p>
        ) : null}
        {!isZero(salary.carry) ? (
          <p className="mt-1 text-xs text-text-muted">
            {t("staffStatement.salary.carry").replace("{amount}", money(salary.carry))}
          </p>
        ) : null}
      </td>
    </tr>
  );
}

function StatementBody({ statement }: { statement: StaffStatement }) {
  if (statement.lines.length === 0 && !statement.salary) return <Empty text={t("report.empty")} />;
  return (
    <TableScroller>
      <table className={tableClass}>
        <thead className={theadClass}>
          <tr>
            <th scope="col" className={thClass}>
              {t("common.date")}
            </th>
            <th scope="col" className={thClass}>
              {t("staffStatement.col.what")}
            </th>
            <th scope="col" className={thNum}>
              {t("common.amount")}
            </th>
            <th scope="col" className={thNum}>
              {t("staffStatement.col.up")}
            </th>
            <th scope="col" className={thNum}>
              {t("staffStatement.col.down")}
            </th>
            <th scope="col" className={thNum}>
              {t("staffStatement.col.total")}
            </th>
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-border bg-surface-muted/50 font-medium">
            <td className={tdClass} colSpan={5}>
              {t("staffStatement.row.opening")}
            </td>
            <td className={tdNum}>{money(statement.openingOwesUs)}</td>
          </tr>
          {statement.lines.map((line, index) => {
            const change = line.owesUsChange;
            const up = !change.startsWith("-") && !isZero(change) ? change : null;
            const down = change.startsWith("-") && !isZero(change) ? abs(change) : null;
            const payrollExplain = line.payrollMonth ? PAYROLL_EXPLAIN[line.kind] : undefined;
            const lastMonth =
              line.payrollMonth !== null &&
              line.payrollMonth === shiftMonth(monthOf(line.date), -1);
            const explanation =
              payrollExplain && line.payrollMonth
                ? t(payrollExplain).replace("{month}", formatMonth(line.payrollMonth))
                : (() => {
                    const key = EXPLAIN[line.kind];
                    return key ? t(key) : null;
                  })();
            return (
              <tr key={line.entryId ?? index} className="border-t border-border align-top">
                <td className={`${tdClass} whitespace-nowrap`}>{formatBusinessDate(line.date)}</td>
                <td className={tdClass}>
                  <div className="font-medium">
                    {lastMonth ? `${t("staffStatement.lastMonth")} ` : null}
                    {t(`money.kind.${line.kind}` as TranslationKey)}
                    {line.srLoanType ? (
                      <span className="font-normal text-text-muted">
                        {" "}
                        · {t(`money.srLoanType.${line.srLoanType}`)}
                      </span>
                    ) : null}
                  </div>
                  {explanation || line.payrollRunId ? (
                    <div className="text-xs text-text-muted">
                      {explanation}
                      {line.payrollRunId && !payrollExplain ? ` · ${t("payroll.fromRun")}` : null}
                    </div>
                  ) : null}
                </td>
                <td className={tdNum}>{money(line.amount)}</td>
                <td className={`${tdNum} ${up ? "text-error" : ""}`}>
                  {up ? `+${money(up)}` : "—"}
                </td>
                <td className={`${tdNum} ${down ? "text-success" : ""}`}>
                  {down ? `−${money(down)}` : "—"}
                </td>
                <td className={`${tdNum} font-semibold`}>{money(line.owesUs)}</td>
              </tr>
            );
          })}
          {statement.salary ? <SalaryRow salary={statement.salary} /> : null}
        </tbody>
      </table>
    </TableScroller>
  );
}

function Statement({
  companyId,
  staffId,
  range,
}: {
  companyId: string;
  staffId: string;
  range: ReportRange;
}) {
  const query = useStaffStatement(companyId, staffId, range);
  if (range.from > range.to)
    return <StatePanel tone="error" title={t("validation.period.endBeforeStart")} />;
  if (query.isPending) return <SummarySkeleton stats={4} rows={8} />;
  if (query.isError) return <QueryError error={query.error} onRetry={() => void query.refetch()} />;
  if (!query.data.cutoffDate) {
    return (
      <StatePanel
        tone="warning"
        title={t("daily.noOpening.title")}
        hint={t("daily.noOpening.hint")}
      />
    );
  }
  return <StatementBody statement={query.data} />;
}

/** A modal `<dialog>` opened on mount; closing it (Esc, the close button) calls `onClose`. */
export function StaffDialog({
  person,
  description,
  printTitle,
  actions,
  onClose,
  children,
}: {
  person: StaffPerson;
  description: string;
  /** Print heading; the dialog prints only when given. */
  printTitle?: { title: string; range?: ReportRange };
  actions?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      data-print={printTitle ? true : undefined}
      onClose={onClose}
      aria-label={person.staffName}
      className="m-auto w-full max-w-5xl rounded-2xl border border-border bg-surface p-0 text-text shadow-raised"
    >
      <div className="flex flex-col gap-4 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 sm:flex-nowrap">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-tight">{person.staffName}</h2>
            <p className="text-sm text-text-muted">{description}</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2 print:hidden">
            {actions}
            {printTitle ? <PrintButton /> : null}
            <Button onClick={() => ref.current?.close()}>{t("nav.close")}</Button>
          </div>
        </div>
        {printTitle ? <PrintHeader title={printTitle.title} {...printTitle.range} /> : null}
        {children}
      </div>
    </dialog>
  );
}

const menuItem =
  "flex min-h-(--touch-target) w-full items-center px-4 text-left text-sm hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none";

/**
 * D75: the ⋮ menu of a staff balance row (এন্ট্রি, বিবরণী) and the dialog it opens. Rows without
 * an id get no menu.
 */
export function useStaffRowActions(): { rowAction: RowAction; dialog: React.ReactNode } {
  const { permissions } = useCurrentWorkspace();
  const canEnter = permissions.includes("payment.post");
  const [open, setOpen] = useState<{ person: StaffPerson; mode: "entry" | "statement" } | null>(
    null,
  );
  const rowAction: RowAction = (row) => {
    if (!row.id) return null;
    const person = { staffId: row.id, staffName: row.cells.staff ?? "" };
    const pick = (mode: "entry" | "statement", close: () => void) => {
      close();
      setOpen({ person, mode });
    };
    return (
      <Popover
        label={`${person.staffName}: ${t("common.actions")}`}
        align="end"
        triggerClassName="inline-flex size-9 items-center justify-center rounded-md text-text-muted transition-colors hover:bg-surface-muted hover:text-text aria-expanded:bg-surface-muted"
        trigger={<Icon name="dots" />}
      >
        {({ close }) => (
          <div className="flex min-w-40 flex-col py-1">
            {canEnter ? (
              <button type="button" className={menuItem} onClick={() => pick("entry", close)}>
                {t("staffEntry.entry")}
              </button>
            ) : null}
            <button type="button" className={menuItem} onClick={() => pick("statement", close)}>
              {t("accounts.statement")}
            </button>
          </div>
        )}
      </Popover>
    );
  };
  const dialog = !open ? null : open.mode === "entry" ? (
    <EntryDialog person={open.person} onClose={() => setOpen(null)} />
  ) : (
    <StatementDialog person={open.person} onClose={() => setOpen(null)} />
  );
  return { rowAction, dialog };
}

/** D75: a staff member's advance, shortage, returns and absent fee for a chosen date. */
export function EntryDialog({ person, onClose }: { person: StaffPerson; onClose: () => void }) {
  const { company } = useCurrentWorkspace();
  const today = useToday();
  const [date, setDate] = useState(today);
  return (
    <StaffDialog person={person} description={t("staffEntry.description")} onClose={onClose}>
      <Field id="staff-entry-date" label={t("common.date")} className="w-56">
        <DatePicker
          id="staff-entry-date"
          value={date}
          max={today}
          label={t("common.date")}
          onChange={(next) => next && setDate(next)}
          className="w-full"
        />
      </Field>
      <StaffCashEntry companyId={company.id} staffId={person.staffId} date={date} />
    </StaffDialog>
  );
}

/** One person's ledger lines, date by date, with the running balance of every bucket (D73). */
export function StatementDialog({ person, onClose }: { person: StaffPerson; onClose: () => void }) {
  const { company } = useCurrentWorkspace();
  const today = useToday();
  const current = monthOf(today);
  const [month, setMonth] = useState(current);
  // D163 (owner 2026-12-09): the বিবরণী covers one month (picked by month and year), up to today.
  const monthEnd = lastOfMonth(month);
  const range = { from: firstOfMonth(month), to: monthEnd > today ? today : monthEnd };

  // D163 (owner 2026-12-09): no CSV / Excel export on the বিবরণী; print stays.
  return (
    <StaffDialog
      person={person}
      description={t("accounts.statementDescription")}
      printTitle={{ title: `${t("accounts.statement")} — ${person.staffName}`, range }}
      onClose={onClose}
    >
      <div className="print:hidden">
        <MonthPicker
          id="staff-statement-month"
          value={month}
          max={current}
          label={t("monthlyExpense.month")}
          onChange={setMonth}
        />
      </div>
      <Statement companyId={company.id} staffId={person.staffId} range={range} />
    </StaffDialog>
  );
}
