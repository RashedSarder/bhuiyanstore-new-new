import { changeBatchRateToday } from "@bsd/application";
import { handle, idempotencyKey, readJson } from "@/server/api";

type Params = { params: Promise<{ companyId: string; batchId: string }> };

/** D152: Super Admin changes a batch's rate from today (archives it, opens the next batch). */
export async function POST(request: Request, { params }: Params) {
  const { companyId, batchId } = await params;
  const body = await readJson(request);
  return handle(request, (ctx) =>
    changeBatchRateToday(ctx, companyId, batchId, body, idempotencyKey(request)),
  );
}
