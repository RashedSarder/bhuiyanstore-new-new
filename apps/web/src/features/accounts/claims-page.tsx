"use client";

import type { CompanyClaimLine, CompanyClaimType } from "@bsd/contracts";
import { toDecimal } from "@bsd/domain";
import { formatCount, formatShortDate, t } from "@bsd/i18n";
import { useId, useState } from "react";
import { Button } from "@/components/button";
import { useConfirm } from "@/components/confirm-dialog";
import {
  money,
  tableClass,
  tdClass,
  tdNum,
  thClass,
  thNum,
  theadClass,
} from "@/components/data-table";
import { DatePicker } from "@/components/date-picker";
import { Field, inputClass } from "@/components/field";
import { PageHeader } from "@/components/page-header";
import { QueryError } from "@/components/query-error";
import { TableSkeleton } from "@/components/skeleton";
import { StatTile } from "@/components/stat-tile";
import { StatePanel } from "@/components/state-panel";
import { StatusBadge } from "@/components/status-badge";
import { TableScroller } from "@/components/table-scroller";
import { describeError } from "@/data/ports/service-error";
import { useCompanyClaims, useDeleteMoneyEntry, usePostMoneyEntry } from "@/data/queries";
import { clean } from "@/features/daily/daily-kit";
import { NavGate } from "@/features/shell/nav-gate";
import { useCurrentWorkspace } from "@/features/shell/workspace-context";
import { useToday } from "@/lib/today";

const PATH = "finance/claims";
const TYPES: readonly CompanyClaimType[] = ["incentive", "damage"];
const RECEIPT_KIND = {
  incentive: "companyIncentiveReceipt",
  damage: "companyDamageReceipt",
} as const;

/**
 * D164 কোম্পানির হিসাব → ড্যামেজ ও ইনসেনটিভ রিসিভ. A money incentive, পুরোনো ড্যামেজ or ড্যামেজ জমা
 * stays pending; this page receives it by type, any amount on any date. Only received money
 * reaches the incentive / damage balance (usable on orders); received incentive is the month's
 * income in the মাসিক সারসংক্ষেপ. The server keeps a receipt within the pending (D164).
 */
export function ClaimsPage() {
  const { company, permissions, loginRoleKind } = useCurrentWorkspace();
  const id = useId();
  const confirm = useConfirm();
  const today = useToday();
  const claims = useCompanyClaims(company.id);
  const post = usePostMoneyEntry(company.id);
  const remove = useDeleteMoneyEntry(company.id);
  const [type, setType] = useState<CompanyClaimType>("incentive");
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  // Super Admin and Manager (the server refuses a DSR login).
  const canWrite = loginRoleKind !== "dsr" && permissions.includes("payment.post");
  const busy = post.isPending || remove.isPending;
  const totals = claims.data?.[type];
  const lines = (claims.data?.lines ?? []).filter((line) => line.type === type);

  function choose(next: CompanyClaimType) {
    setType(next);
    setAmount("");
    setError(undefined);
    setNotice(undefined);
  }

  async function submit() {
    setError(undefined);
    setNotice(undefined);
    const value = clean(amount);
    if (!/^\d+(\.\d{1,2})?$/.test(value) || !/[1-9]/.test(value)) {
      setError(t("validation.amountPositive"));
      return;
    }
    if (totals && toDecimal(value).gt(toDecimal(totals.pending))) {
      setError(t("validation.claim.exceedsPending"));
      return;
    }
    try {
      await post.mutateAsync({ date, kind: RECEIPT_KIND[type], amount: value });
      setAmount("");
      setNotice(t(`claims.posted.${type}`));
    } catch (e) {
      setError(describeError(e, []).form);
    }
  }

  async function deleteReceipt(line: CompanyClaimLine) {
    const ok = await confirm({
      title: t("common.confirmTitle"),
      message: t("claims.deleteConfirm"),
      confirmLabel: t("common.delete"),
    });
    if (!ok) return;
    setError(undefined);
    setNotice(undefined);
    try {
      await remove.mutateAsync(line.id);
    } catch (e) {
      setError(describeError(e, []).form);
    }
  }

  return (
    <NavGate path={PATH}>
      <PageHeader title={t("nav.finance.claims")} description={t("claims.description")} />
      <div className="flex flex-col gap-6">
        <div role="tablist" className="flex flex-wrap gap-2">
          {TYPES.map((item) => (
            <Button
              key={item}
              role="tab"
              aria-selected={item === type}
              variant={item === type ? "primary" : "secondary"}
              onClick={() => choose(item)}
            >
              {t(`claims.type.${item}`)}
              {claims.data ? ` · ${t("claims.pending")} ${money(claims.data[item].pending)}` : ""}
            </Button>
          ))}
        </div>
        {totals ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <StatTile label={t("claims.tile.claimed")} value={money(totals.claimed)} />
            <StatTile
              label={t("claims.tile.received")}
              value={money(totals.received)}
              tone="success"
            />
            <StatTile
              label={t("claims.tile.pending")}
              value={money(totals.pending)}
              tone={toDecimal(totals.pending).gt(0) ? "warning" : "plain"}
              large
            />
          </div>
        ) : null}
        {canWrite ? (
          <section className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
            <h2 className="text-base font-semibold">{t(`claims.form.${type}`)}</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:max-w-xl">
              <Field id={`${id}-date`} label={t("common.date")}>
                <DatePicker
                  id={`${id}-date`}
                  value={date}
                  max={today}
                  {...(claims.data?.cutoffDate ? { min: claims.data.cutoffDate } : {})}
                  onChange={setDate}
                />
              </Field>
              <Field
                id={`${id}-amount`}
                label={t("common.amount")}
                {...(totals
                  ? { hint: t("claims.maxHint").replace("{amount}", money(totals.pending)) }
                  : {})}
              >
                <input
                  id={`${id}-amount`}
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") void submit();
                  }}
                  className={inputClass}
                />
              </Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                disabled={busy || !totals || !toDecimal(totals.pending).gt(0)}
                onClick={() => void submit()}
              >
                {busy ? t("common.posting") : t("claims.receive")}
              </Button>
              {totals && toDecimal(totals.pending).gt(0) ? (
                <Button disabled={busy} onClick={() => setAmount(totals.pending)}>
                  {t("claims.receiveAll")}
                </Button>
              ) : null}
            </div>
          </section>
        ) : null}
        {error ? <StatePanel tone="error" title={error} /> : null}
        {notice ? <StatePanel title={notice} /> : null}
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">{t(`claims.history.${type}`)}</h2>
          {claims.isPending ? (
            <TableSkeleton rows={4} />
          ) : claims.isError ? (
            <QueryError error={claims.error} onRetry={() => void claims.refetch()} />
          ) : lines.length === 0 ? (
            <p className="text-sm text-text-muted">{t("claims.empty")}</p>
          ) : (
            <ClaimTable
              lines={lines}
              canWrite={canWrite}
              busy={busy}
              onDelete={(line) => void deleteReceipt(line)}
            />
          )}
        </section>
      </div>
    </NavGate>
  );
}

function describeLine(line: CompanyClaimLine): string {
  const label = t(`claims.source.${line.source}`);
  const product = line.productName
    ? line.pieces
      ? `${line.productName} · ${formatCount(line.pieces)} ${t("common.pieces")}`
      : line.productName
    : null;
  return [label, product, line.note].filter(Boolean).join(" — ");
}

function ClaimTable({
  lines,
  canWrite,
  busy,
  onDelete,
}: {
  lines: CompanyClaimLine[];
  canWrite: boolean;
  busy: boolean;
  onDelete: (line: CompanyClaimLine) => void;
}) {
  return (
    <TableScroller>
      <table className={tableClass}>
        <thead className={theadClass}>
          <tr>
            <th scope="col" className={thClass}>
              {t("common.date")}
            </th>
            <th scope="col" className={thClass}>
              {t("claims.col.what")}
            </th>
            <th scope="col" className={thNum}>
              {t("claims.col.claimed")}
            </th>
            <th scope="col" className={thNum}>
              {t("claims.col.received")}
            </th>
            <th scope="col" className={thNum}>
              {t("claims.col.pending")}
            </th>
            {canWrite ? (
              <th scope="col" className={thClass}>
                <span className="sr-only">{t("common.delete")}</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={`${line.source}-${line.id}`} className="border-t border-border">
              <td className={`${tdClass} whitespace-nowrap`}>{formatShortDate(line.date)}</td>
              <td className={tdClass}>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={line.side === "receipt" ? "success" : "brand"}>
                    {t(`claims.side.${line.side}`)}
                  </StatusBadge>
                  <span>{describeLine(line)}</span>
                </div>
              </td>
              <td className={`${tdNum} text-warning`}>
                {line.side === "claim" ? `+${money(line.amount)}` : ""}
              </td>
              <td className={`${tdNum} text-success`}>
                {line.side === "receipt" ? `−${money(line.amount)}` : ""}
              </td>
              <td className={`${tdNum} font-semibold`}>{money(line.pendingAfter)}</td>
              {canWrite ? (
                <td className={`${tdClass} text-right`}>
                  {line.side === "receipt" ? (
                    <Button variant="danger" disabled={busy} onClick={() => onDelete(line)}>
                      {t("common.delete")}
                    </Button>
                  ) : null}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroller>
  );
}
