import { getPreviousDueMonth } from "@bsd/application";
import { handle } from "@/server/api";

type Params = { params: Promise<{ companyId: string }> };

/** D167: the month a পরিশোধ is taken from (?month=YYYY-MM). */
export async function GET(request: Request, { params }: Params) {
  const { companyId } = await params;
  const month = new URL(request.url).searchParams.get("month") ?? undefined;
  return handle(request, (ctx) => getPreviousDueMonth(ctx, companyId, month));
}
