import { getOrderFunding, setOrderFunding } from "@bsd/application";
import { handle, idempotencyKey, readJson } from "@/server/api";

type Params = { params: Promise<{ companyId: string; entryId: string }> };

/** D171: how a posted নগদ order is paid from the company balance parts. */
export async function GET(request: Request, { params }: Params) {
  const { companyId, entryId } = await params;
  return handle(request, (ctx) => getOrderFunding(ctx, companyId, entryId));
}

/** D171: খাত ভাগ করুন — change how much each balance part pays. */
export async function POST(request: Request, { params }: Params) {
  const { companyId, entryId } = await params;
  return handle(request, async (ctx) =>
    setOrderFunding(ctx, companyId, entryId, await readJson(request), idempotencyKey(request)),
  );
}
