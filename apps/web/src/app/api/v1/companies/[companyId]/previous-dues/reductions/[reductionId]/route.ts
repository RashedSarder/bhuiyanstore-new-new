import { cancelPreviousDueReduction } from "@bsd/application";
import { handle } from "@/server/api";

type Params = { params: Promise<{ companyId: string; reductionId: string }> };

/** D167: cancel a পরিশোধ (refused once partners are paid for its month). */
export async function DELETE(request: Request, { params }: Params) {
  const { companyId, reductionId } = await params;
  return handle(request, (ctx) => cancelPreviousDueReduction(ctx, companyId, reductionId));
}
