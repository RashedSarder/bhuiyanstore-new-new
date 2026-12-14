import { getMonthCompare } from "@bsd/application";
import { handle } from "@/server/api";

type Params = { params: Promise<{ companyId: string }> };

/** D168 History → মাস তুলনা: DSR sales of `?a=YYYY-MM` and `?b=YYYY-MM` side by side. */
export async function GET(request: Request, { params }: Params) {
  const { companyId } = await params;
  const search = new URL(request.url).searchParams;
  return handle(request, (ctx) =>
    getMonthCompare(ctx, companyId, { a: search.get("a"), b: search.get("b") }),
  );
}
