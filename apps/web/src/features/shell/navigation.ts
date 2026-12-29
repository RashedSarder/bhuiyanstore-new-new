import type { CompanyWorkspace, PermissionId, WorkspaceModuleId } from "@bsd/contracts";
import type { TranslationKey } from "@bsd/i18n";
import type { IconName } from "@/components/icons";

type NavItem = {
  /** Path below `/c/{companyId}`; "" is the dashboard. */
  path: string;
  labelKey: TranslationKey;
  permission: PermissionId;
};

type NavSection = {
  id: string;
  labelKey: TranslationKey;
  /** Sections without a module (dashboard, masters, administration) are permission-gated only. */
  module?: WorkspaceModuleId;
  items: NavItem[];
};

const item = (path: string, labelKey: TranslationKey, permission: PermissionId): NavItem => ({
  path,
  labelKey,
  permission,
});

/**
 * The single source of access rules (module + permission per path), in a fixed order across
 * companies. Where a path appears in the sidebar is `hubs`; access always comes from here. The SR
 * section follows the guide section 5.3 SR account workspace (loans, repayments, incentives,
 * payables; money only, D18). Only screens backed by the monthly workbook (plus sign-in) are
 * listed; reports live on the dashboard (D44). The opening is seeded with a new company (D73).
 */
export const navigation: readonly NavSection[] = [
  {
    id: "dashboard",
    labelKey: "nav.dashboard",
    items: [
      item("", "nav.dashboard", "company.view"),
      item("master/company-hishab", "nav.master.companyHishab", "company.view"),
      item("master/shareholders", "nav.master.shareholders", "company.view"),
      item("master/shareholders/history", "nav.master.shareholders.history", "company.view"),
      item("master/partner-payments", "nav.master.partnerPayments.month", "company.view"),
      item("master/partner-payments/history", "nav.master.partnerPayments.history", "company.view"),
      item("master/previous-due", "nav.master.previousDue", "company.view"),
      item("master/companies", "nav.master.companies", "company.view"),
    ],
  },
  {
    id: "sales",
    labelKey: "nav.sales",
    module: "sales",
    items: [
      item("sales/daily-summaries", "nav.sales.dailySummaries", "sale.view"),
      item("sales/shops", "nav.sales.shops", "company.view"),
      item("sales/sr", "nav.sales.sr", "sr_loan.view"),
    ],
  },
  {
    id: "history",
    labelKey: "nav.history",
    items: [
      item("history/summary", "nav.history.summary", "inventory.cost_view"),
      item("history/monthly-summary", "nav.history.monthlySummary", "report.profit_view"),
      item("history/salaries", "nav.history.salaries", "compensation.view"),
      item("history/orders", "nav.history.orders", "purchase.view"),
      item("history/stock", "nav.history.stock", "purchase.view"),
      item("history/stock-tracking", "nav.history.stockTracking", "inventory.view"),
      item("history/batches", "nav.history.batches", "inventory.view"),
      item("history/damage", "nav.history.damage", "purchase.view"),
      item("history/shop-dues", "nav.history.shopDues", "sale.view"),
      item("history/staff-cash", "nav.history.staffCash", "finance.view"),
      item("history/sr-cash", "nav.history.srCash", "sr_loan.view"),
      item("history/expenses", "nav.history.expenses", "finance.view"),
      item("history/rebate", "nav.history.rebate", "finance.view"),
      item("history/company-checks", "nav.history.companyChecks", "finance.view"),
      item("history/dsr-sheets", "nav.history.dsrSheets", "sale.view"),
      item("history/targets", "nav.history.targets", "company.manage"),
    ],
  },
  {
    // D168: মাস তুলনা, its own sidebar module (owner 2026-12-14). Profit columns need
    // inventory.cost_view + report.profit_view.
    id: "compare",
    labelKey: "nav.compare",
    module: "sales",
    items: [item("reports/month-compare", "nav.compare", "sale.view")],
  },
  {
    id: "purchases",
    labelKey: "nav.purchases",
    module: "purchases",
    items: [
      item("purchases/orders", "nav.purchases.orders", "purchase.view"),
      item("purchases/receipts", "nav.purchases.receipts", "purchase.view"),
    ],
  },
  {
    id: "inventory",
    labelKey: "nav.inventory",
    module: "inventory",
    items: [
      item("inventory/stock", "nav.inventory.stock", "inventory.view"),
      item("inventory/undelivered", "nav.inventory.undelivered", "inventory.view"),
      item("inventory/floor-damage", "nav.inventory.floorDamage", "damage.report"),
    ],
  },
  {
    id: "dsr-staff",
    labelKey: "nav.dsrStaff",
    module: "dsrStaff",
    items: [item("dsr/salary-recovery", "dsr.salaryRecovery", "compensation.view")],
  },
  {
    id: "finance",
    labelKey: "nav.finance",
    module: "finance",
    items: [
      item("finance/company-account", "nav.finance.companyAccount", "finance.view"),
      item("finance/cash-book", "nav.finance.cashBook", "finance.view"),
      // D155: entering needs payment.post too (the page hides its form without it).
      item("finance/monthly-expenses", "nav.finance.monthlyExpenses", "finance.view"),
      // D162: অডিট — entering needs payment.post too (the page hides its form without it).
      item("finance/audit", "nav.finance.audit", "finance.view"),
      item("finance/supplier-deposits", "finance.supplierDeposit", "finance.view"),
      item("finance/company-checks", "nav.finance.companyChecks", "finance.view"),
      // D163: পুরোনো ড্যামেজ — entering needs payment.post too (the page hides its form without it).
      item("finance/old-damage", "nav.finance.oldDamage", "finance.view"),
      // D164: ড্যামেজ ও ইনসেনটিভ রিসিভ — receiving needs payment.post too (form hidden without it).
      item("finance/claims", "nav.finance.claims", "finance.view"),
    ],
  },
  {
    id: "masters",
    labelKey: "nav.masters",
    items: [
      item("masters/products", "nav.masters.products", "product.view"),
      item("masters/cartons", "nav.masters.cartons", "product.view"),
      item("masters/targets", "nav.masters.targets", "company.view"),
      item("masters/staff", "nav.masters.staff", "company.view"),
      item("masters/lists", "nav.masters.lists", "company.view"),
      // D169: close / reopen months (owner 2026-12-15).
      item("masters/month-close", "nav.masters.monthClose", "period.close"),
      item("opening", "opening.title", "opening.prepare"),
      // Software-start money: an old rebate claim entered by date and amount only.
      item("opening/old-rebate", "oldRebate.title", "opening.prepare"),
    ],
  },
];

export type HubId =
  | "dashboard"
  | "sales"
  | "goods"
  | "shops"
  | "money"
  | "ledgers"
  | "monthEnd"
  | "history"
  | "compare"
  | "setup"
  | "staff"
  | "companies"
  | "shares"
  | "shareholders"
  | "partnerPayments"
  | "previousDue";

type HubTab = {
  path: string;
  /** Tab label; the screen's own label when absent. */
  labelKey?: TranslationKey;
};

type Hub = {
  id: HubId;
  labelKey: TranslationKey;
  icon: IconName;
  /** Alt+n opens the hub (n = position, 1…9). */
  shortcut: number;
  tabs: readonly HubTab[];
};

const hubDefinitions: readonly Omit<Hub, "shortcut">[] = [
  { id: "dashboard", labelKey: "nav.dashboard", icon: "dashboard", tabs: [{ path: "" }] },
  {
    id: "sales",
    labelKey: "nav.hub.sales",
    icon: "sales",
    tabs: [{ path: "sales/daily-summaries" }, { path: "sales/sr" }],
  },
  {
    id: "goods",
    labelKey: "nav.hub.goods",
    icon: "inventory",
    tabs: [
      { path: "purchases/orders", labelKey: "nav.flow.orders" },
      { path: "purchases/receipts", labelKey: "nav.flow.receipts" },
      { path: "inventory/stock" },
      { path: "inventory/undelivered" },
      { path: "inventory/floor-damage" },
    ],
  },
  {
    id: "shops",
    labelKey: "nav.hub.shops",
    icon: "srAccounts",
    tabs: [{ path: "sales/shops" }],
  },
  {
    id: "money",
    labelKey: "nav.hub.money",
    icon: "finance",
    tabs: [
      { path: "finance/supplier-deposits" },
      { path: "finance/company-account" },
      { path: "finance/company-checks" },
      { path: "finance/old-damage" },
      { path: "finance/claims" },
    ],
  },
  {
    id: "ledgers",
    labelKey: "nav.flow.accounts",
    icon: "reports",
    tabs: [
      { path: "finance/cash-book" },
      { path: "finance/monthly-expenses" },
      { path: "finance/audit" },
      { path: "dsr/salary-recovery", labelKey: "nav.flow.payroll" },
    ],
  },
  {
    id: "history",
    labelKey: "nav.history",
    icon: "calendar",
    tabs: [
      { path: "history/summary" },
      { path: "history/monthly-summary" },
      { path: "history/salaries" },
      { path: "history/orders" },
      { path: "history/stock" },
      { path: "history/stock-tracking" },
      { path: "history/batches" },
      { path: "history/damage" },
      { path: "history/shop-dues" },
      { path: "history/staff-cash" },
      { path: "history/sr-cash" },
      { path: "history/expenses" },
      { path: "history/rebate" },
      { path: "history/company-checks" },
      { path: "history/dsr-sheets" },
      { path: "history/targets" },
    ],
  },
  {
    id: "compare",
    labelKey: "nav.compare",
    icon: "compare",
    tabs: [{ path: "reports/month-compare" }],
  },
  {
    id: "setup",
    labelKey: "nav.hub.setup",
    icon: "masters",
    tabs: [
      { path: "masters/products" },
      { path: "masters/cartons" },
      { path: "masters/targets" },
      { path: "masters/lists" },
      { path: "masters/month-close" },
      { path: "opening", labelKey: "opening.title" },
      { path: "opening/old-rebate", labelKey: "oldRebate.title" },
    ],
  },
];

/**
 * The master panel's hubs (D66, D67, D90): the dashboard, company add/edit/delete, Company Hishab
 * Reports, the শেয়ারহোল্ডার module and the global staff; everything else lives in the companies.
 */
const masterHubDefinitions: readonly Omit<Hub, "shortcut">[] = [
  { id: "dashboard", labelKey: "nav.master.dashboard", icon: "dashboard", tabs: [{ path: "" }] },
  {
    id: "shares",
    labelKey: "nav.master.companyHishab",
    icon: "finance",
    tabs: [{ path: "master/company-hishab", labelKey: "nav.master.companyHishab" }],
  },
  {
    id: "shareholders",
    labelKey: "nav.master.shareholders",
    icon: "srAccounts",
    tabs: [
      { path: "master/shareholders", labelKey: "nav.master.shareholders.list" },
      { path: "master/shareholders/history", labelKey: "nav.master.shareholders.history" },
    ],
  },
  {
    id: "partnerPayments",
    labelKey: "nav.master.partnerPayments",
    icon: "finance",
    tabs: [
      { path: "master/partner-payments", labelKey: "nav.master.partnerPayments.month" },
      { path: "master/partner-payments/history", labelKey: "nav.master.partnerPayments.history" },
    ],
  },
  {
    id: "previousDue",
    labelKey: "nav.master.previousDue",
    icon: "finance",
    tabs: [{ path: "master/previous-due", labelKey: "nav.master.previousDue" }],
  },
  {
    id: "staff",
    labelKey: "nav.master.staff",
    icon: "srAccounts",
    tabs: [{ path: "masters/staff", labelKey: "nav.master.staff" }],
  },
  {
    id: "companies",
    labelKey: "nav.master.companies",
    icon: "masters",
    tabs: [{ path: "master/companies", labelKey: "nav.master.companies" }],
  },
];

const withShortcuts = (definitions: readonly Omit<Hub, "shortcut">[]): readonly Hub[] =>
  definitions.map((hub, index) => ({ ...hub, shortcut: index + 1 }));

/**
 * The sidebar: exactly these hubs in this order (Alt+1…n), each a row of tabs. Every built
 * company screen is a tab of exactly one hub; access still comes from `navigation`. Presentation
 * only. The master company has its own set (`masterHubs`).
 */
export const hubs: readonly Hub[] = withShortcuts(hubDefinitions);

export const masterHubs: readonly Hub[] = withShortcuts(masterHubDefinitions);

const hubsFor = (master: boolean) => (master ? masterHubs : hubs);

export type VisibleTab = { path: string; labelKey: TranslationKey };

export type VisibleHub = {
  id: HubId;
  labelKey: TranslationKey;
  icon: IconName;
  shortcut: number;
  /** The first tab this person may open; where the hub's sidebar link goes. */
  path: string;
  tabs: VisibleTab[];
};

/** The hub whose tabs include this path (in the master panel's hubs when `master`). */
export function hubOfPath(path: string, master = false): Hub | undefined {
  return hubsFor(master).find((hub) => hub.tabs.some((tab) => tab.path === path));
}

/** Hubs a Manager must not see (owner 2026-11-08; amends D112 UI). */
const MANAGER_HIDDEN_HUBS: ReadonlySet<HubId> = new Set(["money", "ledgers", "history", "setup"]);

/** D155 (owner 2026-12-04): screens a Manager opens inside those hubs (only these tabs show). */
const MANAGER_HIDDEN_HUB_EXCEPTIONS: ReadonlySet<string> = new Set([
  "finance/monthly-expenses",
  // D162 (owner 2026-12-08): অডিট, entered by Manager and Super Admin.
  "finance/audit",
  // D163 (owner 2026-12-09): পুরোনো ড্যামেজ, entered by Manager and Super Admin.
  "finance/old-damage",
  // D164 (owner 2026-12-10): ড্যামেজ ও ইনসেনটিভ রিসিভ, entered by Manager and Super Admin.
  "finance/claims",
]);

const managerHides = (workspace: CompanyWorkspace, hub: Hub, path: string) =>
  workspace.loginRoleKind === "manager" &&
  MANAGER_HIDDEN_HUBS.has(hub.id) &&
  !MANAGER_HIDDEN_HUB_EXCEPTIONS.has(path);

/**
 * D112: DSR only opens the dashboard and দৈনিক বিক্রয় হিসাব (sheet money/dues live on that
 * page). Other hubs/paths are forbidden even by URL.
 */
const DSR_ALLOWED_PATHS: ReadonlySet<string> = new Set(["", "sales/daily-summaries"]);

/** TSM: dashboard + অর্ডার ও মজুদ (orders / stock / undelivered / floor damage — not মাল গ্রহণ). */
const TSM_ALLOWED_PATHS: ReadonlySet<string> = new Set([
  "",
  "purchases/orders",
  "inventory/stock",
  "inventory/undelivered",
  "inventory/floor-damage",
]);

/** The hubs with at least one screen this person may open in this company, tabs cut down too. */
export function visibleHubs(workspace: CompanyWorkspace): VisibleHub[] {
  return hubsFor(workspace.company.isMaster).flatMap((hub): VisibleHub[] => {
    if (workspace.loginRoleKind === "dsr" && hub.id !== "dashboard" && hub.id !== "sales") {
      return [];
    }
    if (workspace.loginRoleKind === "tsm" && hub.id !== "dashboard" && hub.id !== "goods") {
      return [];
    }
    const tabs = hub.tabs.flatMap((tab): VisibleTab[] => {
      if (managerHides(workspace, hub, tab.path)) return [];
      if (workspace.loginRoleKind === "dsr" && !DSR_ALLOWED_PATHS.has(tab.path)) return [];
      if (workspace.loginRoleKind === "tsm" && !TSM_ALLOWED_PATHS.has(tab.path)) return [];
      const found = findNavEntry(tab.path);
      if (!found || navAccess(workspace, found.section, found.item) !== "ok") return [];
      return [{ path: tab.path, labelKey: tab.labelKey ?? found.item.labelKey }];
    });
    const first = tabs[0];
    if (!first) return [];
    return [
      {
        id: hub.id,
        labelKey: hub.labelKey,
        icon: hub.icon,
        shortcut: hub.shortcut,
        path: first.path,
        tabs,
      },
    ];
  });
}

type NavAccess = "ok" | "moduleUnavailable" | "forbidden";

export function findNavEntry(path: string): { section: NavSection; item: NavItem } | undefined {
  for (const section of navigation) {
    const match = section.items.find((i) => i.path === path);
    if (match) return { section, item: match };
  }
  return undefined;
}

/**
 * Effective visibility = enabled module ∩ authorized permission (guide section 4.3); a
 * super-admin opens every module (D59). A company opens only company screens and the master
 * company only its own (D66).
 */
export function navAccess(
  workspace: CompanyWorkspace,
  section: NavSection,
  navItem: NavItem,
): NavAccess {
  const hub = hubOfPath(navItem.path, workspace.company.isMaster);
  if (!hub) return "forbidden";
  if (managerHides(workspace, hub, navItem.path)) return "forbidden";
  if (workspace.loginRoleKind === "dsr" && !DSR_ALLOWED_PATHS.has(navItem.path)) {
    return "forbidden";
  }
  if (workspace.loginRoleKind === "tsm" && !TSM_ALLOWED_PATHS.has(navItem.path)) {
    return "forbidden";
  }
  if (
    section.module &&
    !workspace.allModules &&
    !workspace.company.modules.includes(section.module)
  ) {
    return "moduleUnavailable";
  }
  return workspace.permissions.includes(navItem.permission) ? "ok" : "forbidden";
}

/**
 * Where to land after switching company: the same screen when the destination supports it,
 * otherwise its dashboard (guide section 4.2 step 6).
 */
export function equivalentPath(path: string, destination: CompanyWorkspace): string {
  const entry = findNavEntry(path);
  return entry && navAccess(destination, entry.section, entry.item) === "ok" ? path : "";
}

export function companyHref(companyId: string, path = ""): string {
  return path ? `/c/${companyId}/${path}` : `/c/${companyId}`;
}
