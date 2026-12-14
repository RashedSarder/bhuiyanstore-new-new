import { listMonthCloses } from "@bsd/application";
import { handle } from "@/server/api";

type Params = { params: Promise<{ companyId: string }> };

/** D169: close state of every month since go-live (সেটআপ → মাস বন্ধ). */
export async function GET(request: Request, { params }: Params) {
  const { companyId } = await params;
  return handle(request, (ctx) => listMonthCloses(ctx, companyId));
}
