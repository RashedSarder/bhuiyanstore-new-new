import { getDsrSrMonth } from "@bsd/application";
import { handle } from "@/server/api";

type Params = { params: Promise<{ companyId: string }> };

/** D157 History → ডিএসআর শিট: SR × product totals for `?month=YYYY-MM` (posted sheets). */
export async function GET(request: Request, { params }: Params) {
  const { companyId } = await params;
  const month = new URL(request.url).searchParams.get("month");
  return handle(request, (ctx) => getDsrSrMonth(ctx, companyId, month));
}
