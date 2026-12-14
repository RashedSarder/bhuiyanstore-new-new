import { getDsrSrRange } from "@bsd/application";
import { handle } from "@/server/api";

type Params = { params: Promise<{ companyId: string }> };

/** D160 dashboard এসআর অনুযায়ী → 👁: SR × product totals for `?from=&to=` (posted sheets). */
export async function GET(request: Request, { params }: Params) {
  const { companyId } = await params;
  const search = new URL(request.url).searchParams;
  return handle(request, (ctx) =>
    getDsrSrRange(ctx, companyId, { from: search.get("from"), to: search.get("to") }),
  );
}
