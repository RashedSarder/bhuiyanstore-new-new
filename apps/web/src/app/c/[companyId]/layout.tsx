import { CompanyShell } from "@/features/shell/company-shell";

/**
 * Every page below renders the same HTML for everyone (all data is fetched by the browser), so
 * each path is rendered once and then served from the CDN instead of costing server CPU per visit.
 */
export function generateStaticParams() {
  return [];
}

export default async function CompanyLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;
  // Keyed remount = the company state boundary (guide section 4.2 step 4).
  return (
    <CompanyShell key={companyId} companyId={companyId}>
      {children}
    </CompanyShell>
  );
}
