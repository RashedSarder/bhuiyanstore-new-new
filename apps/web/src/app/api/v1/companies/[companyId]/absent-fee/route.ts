import { getAbsentFee } from "@bsd/application";
import { handle } from "@/server/api";

type Params = { params: Promise<{ companyId: string }> };

/** D162 suggested অনুপস্থিতি ফি for `?staffId=…&date=YYYY-MM-DD&part=half|full`. */
export async function GET(request: Request, { params }: Params) {
  const { companyId } = await params;
  const search = new URL(request.url).searchParams;
  const query = {
    staffId: search.get("staffId"),
    date: search.get("date"),
    part: search.get("part"),
  };
  return handle(request, (ctx) => getAbsentFee(ctx, companyId, query));
}
