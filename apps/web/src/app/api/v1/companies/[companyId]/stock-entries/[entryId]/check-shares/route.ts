import { getOrderCheckShares, setOrderCheckShares } from "@bsd/application";
import { handle, idempotencyKey, readJson } from "@/server/api";

type Params = { params: Promise<{ companyId: string; entryId: string }> };

/** D165: the cheques a cheque-paid order is split over. */
export async function GET(request: Request, { params }: Params) {
  const { companyId, entryId } = await params;
  return handle(request, (ctx) => getOrderCheckShares(ctx, companyId, entryId));
}

/** D165: চেক যোগ করুন — re-split the order's bill over cheques. */
export async function POST(request: Request, { params }: Params) {
  const { companyId, entryId } = await params;
  return handle(request, async (ctx) =>
    setOrderCheckShares(ctx, companyId, entryId, await readJson(request), idempotencyKey(request)),
  );
}
