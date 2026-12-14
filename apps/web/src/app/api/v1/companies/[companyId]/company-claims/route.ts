import { getCompanyClaims } from "@bsd/application";
import { handle } from "@/server/api";

type Params = { params: Promise<{ companyId: string }> };

/** D164 ড্যামেজ ও ইনসেনটিভ রিসিভ: every pending and received line, and the pending per type. */
export async function GET(request: Request, { params }: Params) {
  const { companyId } = await params;
  return handle(request, (ctx) => getCompanyClaims(ctx, companyId));
}
