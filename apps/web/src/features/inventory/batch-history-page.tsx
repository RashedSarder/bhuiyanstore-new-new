"use client";

import type { BatchHistoryRow } from "@bsd/contracts";
import { toDecimal } from "@bsd/domain";
import { formatCount, formatRate, formatShortDate, t } from "@bsd/i18n";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/button";
import {
  CartonQty,
  ColumnHead,
  tableClass,
  tdClass,
  tdNum,
  thClass,
  theadClass,
} from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { QueryError } from "@/components/query-error";
import { Skeleton, TableSkeleton } from "@/components/skeleton";
import { StatePanel } from "@/components/state-panel";
import { StatusBadge } from "@/components/status-badge";
import { TableScroller } from "@/components/table-scroller";
import { useBatchHistory } from "@/data/queries";
import { batchName } from "@/features/daily/daily-kit";
import { NavGate } from "@/features/shell/nav-gate";
import { companyHref } from "@/features/shell/navigation";
import { useCurrentWorkspace } from "@/features/shell/workspace-context";
import { ProductCards } from "./stock-tracking-page";

const PATH = "history/batches";
const PAGE_SIZE = 10;

function Qty({ pieces, ppc }: { pieces: string; ppc: string }) {
  if (toDecimal(pieces).isZero()) return "—";
  return <CartonQty pieces={pieces} piecesPerCarton={ppc} />;
}

/** When the batch's rate was in force: from its start until its rate was changed. */
function Period({ row }: { row: BatchHistoryRow }) {
  const from = row.effectiveFrom ?? row.createdOn;
  return (
    <>
      <span className="block">
        {t("batchHistory.from")}: {formatShortDate(from)}
      </span>
      {row.archivedOn ? (
        <span className="block">
          {t("batchHistory.until")}: {formatShortDate(row.archivedOn)}
        </span>
      ) : null}
    </>
  );
}

function BatchTable({
  rows,
  piecesPerCarton,
  canSeeCost,
}: {
  rows: BatchHistoryRow[];
  piecesPerCarton: string;
  canSeeCost: boolean;
}) {
  return (
    <TableScroller>
      <table className={tableClass}>
        <thead className={theadClass}>
          <tr>
            <th scope="col" className={thClass}>
              {t("batchHistory.column.batch")}
            </th>
            <th scope="col" className={thClass}>
              {t("batchHistory.column.status")}
            </th>
            {canSeeCost ? <ColumnHead label={t("batchHistory.column.cost")} /> : null}
            <ColumnHead label={t("batchHistory.column.sale")} />
            <th scope="col" className={thClass}>
              {t("batchHistory.column.period")}
            </th>
            <ColumnHead label={t("batchHistory.column.stock")} quantity />
            <ColumnHead label={t("batchHistory.column.undelivered")} quantity />
            <ColumnHead label={t("batchHistory.column.sold")} quantity />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className="border-t border-border align-top">
              <th scope="row" className={`${tdClass} text-left font-medium`}>
                {batchName(row)}
                <span className="block text-xs font-normal text-text-muted">
                  {t(`batchHistory.source.${row.source}`)}
                  {row.replacesSeq !== null
                    ? ` · ${t("batchHistory.replaces")}: ${formatCount(row.replacesSeq)}`
                    : ""}
                </span>
              </th>
              <td className={tdClass}>
                <StatusBadge tone={row.status === "active" ? "success" : "muted"}>
                  {t(`batchHistory.status.${row.status}`)}
                </StatusBadge>
                {row.inactiveReason ? (
                  <span className="mt-1 block text-xs text-text-muted">
                    {t(`batchHistory.reason.${row.inactiveReason}`)}
                    {row.replacedBySeq !== null
                      ? ` → ${t("batchHistory.replacedBy")}: ${formatCount(row.replacedBySeq)}`
                      : ""}
                  </span>
                ) : null}
              </td>
              {canSeeCost ? (
                <td className={tdNum}>
                  {row.costPrice === null ? "—" : formatRate(row.costPrice)}
                </td>
              ) : null}
              <td className={tdNum}>{formatRate(row.salePrice)}</td>
              <td className={`${tdClass} text-xs whitespace-nowrap`}>
                <Period row={row} />
              </td>
              <td className={tdNum}>
                <Qty pieces={row.stock} ppc={piecesPerCarton} />
              </td>
              <td className={tdNum}>
                <Qty pieces={row.undelivered} ppc={piecesPerCarton} />
              </td>
              <td className={tdNum}>
                <Qty pieces={row.sold} ppc={piecesPerCarton} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableScroller>
  );
}

function ProductBatches({
  companyId,
  productId,
  onBack,
}: {
  companyId: string;
  productId: string;
  onBack: () => void;
}) {
  const [page, setPage] = useState(1);
  const history = useBatchHistory(companyId, productId, page, PAGE_SIZE);

  if (history.isPending) {
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-48" />
        <TableSkeleton rows={6} />
      </div>
    );
  }
  if (history.isError) {
    return <QueryError error={history.error} onRetry={() => void history.refetch()} />;
  }
  const data = history.data;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button onClick={onBack}>{t("stockTracking.back")}</Button>
        <h2 className="mt-3 text-lg font-semibold text-text">{data.productName}</h2>
        <p className="text-sm text-text-muted">
          {data.sku} · {t("batchHistory.activeCount")}:{" "}
          <span className="font-medium text-text">{formatCount(data.activeCount)}</span>
        </p>
      </div>
      {data.total === 0 ? (
        <StatePanel title={t("batchHistory.empty")} />
      ) : (
        <BatchTable
          rows={data.batches}
          piecesPerCarton={data.piecesPerCarton}
          canSeeCost={data.canSeeCost}
        />
      )}
      <Pager page={page} pages={Math.ceil(data.total / data.pageSize)} onChange={setPage} />
    </div>
  );
}

/** D152: History → ব্যাচ ইতিহাস: pick a product, see every batch and its rate over time. */
export function BatchHistoryPage() {
  const { company } = useCurrentWorkspace();
  const router = useRouter();
  const search = useSearchParams();
  const productId = search.get("product") ?? "";

  return (
    <NavGate path={PATH}>
      <div className="flex flex-col gap-4">
        <PageHeader title={t("nav.history.batches")} description={t("batchHistory.description")} />
        {productId ? (
          <ProductBatches
            companyId={company.id}
            productId={productId}
            onBack={() => router.push(companyHref(company.id, PATH))}
          />
        ) : (
          <ProductCards
            companyId={company.id}
            onSelect={(id) =>
              router.push(`${companyHref(company.id, PATH)}?product=${encodeURIComponent(id)}`)
            }
          />
        )}
      </div>
    </NavGate>
  );
}
