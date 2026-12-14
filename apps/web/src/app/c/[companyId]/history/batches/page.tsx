import { Suspense } from "react";
import { PageSkeleton } from "@/components/skeleton";
import { BatchHistoryPage } from "@/features/inventory/batch-history-page";

export default function HistoryBatchesRoute() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <BatchHistoryPage />
    </Suspense>
  );
}
