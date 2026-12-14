import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  Decimal,
  computeMonth,
  dashboardTotals,
  salesProfit,
  summarizeDay,
  type ProfitLine,
} from "@bsd/domain";
import ExcelJS, { type CellValue, type Worksheet } from "exceljs";
import { describe, expect, it } from "vitest";
import { monthOfSheetName, readMonthSheet } from "./month-sheet";

/**
 * Local-only: the software's own formulas (`salesProfit`, `dashboardTotals`, `summarizeDay`) run
 * on the real workbook's cells and compared with what Excel saved. Never part of `pnpm check`.
 *
 *   BSD_SHEETS="Aug 2026" pnpm verify:workbook
 */
const docs = resolve(import.meta.dirname, "../../../docs");
const workbookPath =
  process.env.BSD_WORKBOOK ??
  (() => {
    try {
      const file = readdirSync(docs).find((f) => f.endsWith(".xlsx") && !f.startsWith("~$"));
      return file ? join(docs, file) : undefined;
    } catch {
      return undefined;
    }
  })();
const sheets = (process.env.BSD_SHEETS ?? "Aug 2026").split(",").map((s) => s.trim());

const ZERO = new Decimal(0);
const D = (n: number) => new Decimal(Number.isFinite(n) ? n.toPrecision(15) : "0");

function num(v: CellValue): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") return Number(v.trim()) || 0;
  if (v && typeof v === "object" && "result" in v) {
    const r = (v as { result?: unknown }).result;
    return typeof r === "number" ? r : 0;
  }
  return 0;
}
const text = (v: CellValue) =>
  typeof v === "string"
    ? v
    : v && typeof v === "object" && "richText" in v
      ? v.richText.map((t) => t.text).join("")
      : "";
const formula = (v: CellValue) =>
  v && typeof v === "object" && ("formula" in v || "sharedFormula" in v)
    ? String(
        (v as { formula?: string }).formula ??
          `shared:${(v as { sharedFormula?: string }).sharedFormula}`,
      )
    : "";
const colName = (n: number) => {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
};
const colNumber = (name: string) => [...name].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);

type Block = {
  samari: number;
  firot: number;
  damage: number;
  sale: number;
  purchase: number;
  P: number;
  S: number;
};

function blocks(ws: Worksheet): Block[] {
  const header = ws.getRow(5);
  const out: Block[] = [];
  let cur: Partial<Block> | null = null;
  for (let c = 1; c <= ws.columnCount; c++) {
    const h = text(header.getCell(c).value).trim().toLowerCase().replace(/\s+/g, " ");
    if (h === "due quantity") {
      if (cur) out.push(cur as Block);
      cur = {};
    }
    if (h.startsWith("total receive amount")) break;
    if (!cur) continue;
    if (h === "samari") cur.samari = c;
    else if (h === "firot") cur.firot = c;
    else if (h === "damage product") cur.damage = c;
    else if (h === "sales unit price") cur.sale = c;
    else if (h === "purchase unit price" && cur.purchase === undefined) cur.purchase = c;
    else if (h === "total price sales price") cur.P = c;
    else if (h === "total profit") cur.S = c;
  }
  if (cur) out.push(cur as Block);
  return out.filter((b) => b.samari && b.firot && b.sale && b.purchase && b.P && b.S);
}

const tol = (a: Decimal, b: Decimal, t = "0.01") => a.sub(b).abs().lte(t);

describe.skipIf(!workbookPath)("dashboard formulas vs workbook (local only)", () => {
  it("prints row, day and month comparisons", async () => {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(workbookPath as string);
    for (const name of sheets) {
      const ws = wb.getWorksheet(name);
      const month = monthOfSheetName(name);
      if (!ws || !month) continue;
      const [y, m] = month.split("-").map(Number) as [number, number];
      const days = new Date(y, m, 0).getDate();
      const bl = blocks(ws).slice(0, days);
      const lines: string[] = [`\n##### ${name}: ${bl.length} day blocks`];

      // ---- 1) per product row: Excel P (sales after damage) and S (profit) vs salesProfit()
      let rows = 0;
      let rowP = 0;
      let rowS = 0;
      const rowMiss: string[] = [];
      let xlProfit = ZERO;
      let ourProfit = ZERO;
      let xlSales = ZERO;
      let ourSales = ZERO;
      let ourDamageMargin = ZERO;
      const dayFigures: { issued: Decimal; returned: Decimal; damage: Decimal; profit: Decimal }[] =
        [];
      bl.forEach((b, i) => {
        const day = { issued: ZERO, returned: ZERO, damage: ZERO, profit: ZERO };
        for (let r = 7; r <= 39; r++) {
          const row = ws.getRow(r);
          const k = num(row.getCell(b.samari).value);
          const l = num(row.getCell(b.firot).value);
          const n = b.damage ? num(row.getCell(b.damage).value) : 0;
          if (!k && !l && !n) continue;
          const line: ProfitLine = {
            issued: D(k).toString(),
            returned: D(l).toString(),
            damaged: D(n).toString(),
            commission: "0",
            salePrice: D(num(row.getCell(b.sale).value)).toString(),
            costPrice: D(num(row.getCell(b.purchase).value)).toString(),
          };
          const parts = salesProfit([line]);
          const ours = new Decimal(parts.issuedValue).sub(parts.returnValue).sub(parts.damageValue);
          const xlP = D(num(row.getCell(b.P).value));
          const xlS = D(num(row.getCell(b.S).value));
          rows++;
          const okP = tol(ours, xlP);
          const okS = tol(new Decimal(parts.profit), xlS);
          if (okP) rowP++;
          if (okS) rowS++;
          if ((!okP || !okS) && rowMiss.length < 4) {
            rowMiss.push(
              `day ${i + 1} row ${r} ${text(row.getCell(2).value)}: sales ours ${ours} xl ${xlP} (${formula(row.getCell(b.P).value)}); profit ours ${parts.profit} xl ${xlS} (${formula(row.getCell(b.S).value)})`,
            );
          }
          xlProfit = xlProfit.add(xlS);
          ourProfit = ourProfit.add(parts.profit);
          xlSales = xlSales.add(xlP);
          ourSales = ourSales.add(ours);
          ourDamageMargin = ourDamageMargin.add(parts.damageMargin);
          day.issued = day.issued.add(parts.issuedValue);
          day.returned = day.returned.add(parts.returnValue);
          day.damage = day.damage.add(parts.damageValue);
          day.profit = day.profit.add(parts.profit);
        }
        dayFigures.push(day);
      });
      lines.push(
        `[row] sales after damage (M−N)×O: ${rowP}/${rows} match; profit (M−N)×(O−H): ${rowS}/${rows} match`,
      );
      for (const s of rowMiss) lines.push(`      ${s}`);
      lines.push(
        `[month, Excel prices] Σ sales ours ${ourSales.toFixed(2)} xl ${xlSales.toFixed(2)}; Σ profit ours ${ourProfit.toFixed(2)} xl ${xlProfit.toFixed(2)}; ড্যামেজ × (বিক্রয় − ক্রয়) ${ourDamageMargin.toFixed(2)}`,
      );
      const headerCol = (want: string, from = 1) => {
        for (let c = from; c <= ws.columnCount; c++) {
          const h = text(ws.getRow(5).getCell(c).value).trim().toLowerCase().replace(/\s+/g, " ");
          if (h === want) return c;
        }
        return 0;
      };
      const saleCol = headerCol("total sale in tk");
      const profitCol = headerCol("total profit", saleCol);
      const vu40 = D(num(ws.getRow(40).getCell(saleCol).value));
      const vv40 = D(num(ws.getRow(40).getCell(profitCol).value));
      lines.push(
        `[month cells] Excel ${colName(saleCol)}40 total sale ${vu40.toFixed(2)}, ${colName(profitCol)}40 total profit ${vv40.toFixed(2)}`,
      );
      // Excel's own month-end: Khoroch list (salary − absent, cash pabe + sort, operating, rent…).
      const khorochCol = headerCol("khoroch", profitCol);
      const labelCol = khorochCol ? khorochCol - 4 : 0;
      let xlKhoroch = ZERO;
      let xlComitionRow = ZERO;
      const khorochItems: string[] = [];
      for (let r = 7; r <= 25 && khorochCol; r++) {
        const label = text(ws.getRow(r).getCell(labelCol).value).trim();
        const v = D(num(ws.getRow(r).getCell(khorochCol).value));
        if (!label && v.isZero()) continue;
        xlKhoroch = xlKhoroch.add(v);
        if (/comi?ss?ion|comition/i.test(label)) xlComitionRow = xlComitionRow.add(v);
        if (!v.isZero()) khorochItems.push(`${label} ${v.toFixed(0)}`);
      }
      lines.push(
        `[Excel month-end] Profit ${vv40.toFixed(2)} − Khoroch ${xlKhoroch.toFixed(2)} (${khorochItems.join(", ")}) = ${vv40.sub(xlKhoroch).toFixed(2)}`,
      );

      // ---- 2) per day: Excel WX "Total Amount" vs dashboardTotals().cashInHand
      const head = ws.getRow(5);
      let whCol = 0;
      let wxCol = 0;
      for (let c = colNumber("UA"); c <= ws.columnCount; c++) {
        const h = text(head.getCell(c).value).trim().toLowerCase();
        if (h === "per day sales in amount") whCol = c;
        if (whCol && h === "total amount" && !wxCol) wxCol = c;
      }
      let dayOk = 0;
      let dayN = 0;
      const dayMiss: string[] = [];
      const money = { commission: ZERO, expenses: ZERO, staff: ZERO, due: ZERO, credit: ZERO };
      lastSigns = null;
      for (let d = 1; d <= bl.length; d++) {
        const r = 6 + d;
        const wx = ws.getRow(r).getCell(wxCol).value;
        const f = formula(wx).replace(/\$/g, "");
        const parsed = /^\(([^)]*)\)-\(([^)]*)\)$/.exec(
          f.startsWith("shared:") ? "" : f.replace(/\s+/g, ""),
        );
        // Shared formulas: reuse the sign split of the nearest explicit formula above.
        const signs: RegExpExecArray | null = parsed ?? lastSigns;
        if (!signs) continue;
        lastSigns = signs;
        const plus = (signs[1] ?? "").split("+").map((x) => x.replace(/\d+$/, ""));
        const minus = (signs[2] ?? "").split("+").map((x) => x.replace(/\d+$/, ""));
        const cell = (col: string) => D(num(ws.getRow(r).getCell(colNumber(col)).value));
        const hdr = (col: string) =>
          text(head.getCell(colNumber(col)).value)
            .trim()
            .toLowerCase();
        const v = { commission: ZERO, expenses: ZERO, staff: ZERO, due: ZERO, credit: ZERO };
        for (const col of minus) {
          const h = hdr(col);
          if (h === "due") v.due = v.due.add(cell(col));
          else if (h === "d:comition") v.commission = v.commission.add(cell(col));
          else if (h === "operating cost") v.expenses = v.expenses.add(cell(col));
          else v.staff = v.staff.add(cell(col));
        }
        for (const col of plus) {
          if (colNumber(col) === whCol) continue;
          if (hdr(col) === "credit") v.credit = v.credit.add(cell(col));
          else v.staff = v.staff.sub(cell(col));
        }
        const fig = dayFigures[d - 1];
        if (!fig) continue;
        const totals = dashboardTotals({
          issuedValue: fig.issued.toString(),
          returnValue: fig.returned.toString(),
          damageSaleValue: fig.damage.toString(),
          commission: v.commission.toString(),
          expenses: v.expenses.toString(),
          monthlyExpenses: "0", // the workbook has no মাসিক খরচ (D155)
          staffCost: v.staff.toString(),
          marketDueCreated: v.due.toString(),
          oldDuesCollected: v.credit.toString(),
          salesProfit: fig.profit.toString(),
        });
        const xl = D(num(wx));
        const wh = D(num(ws.getRow(r).getCell(whCol).value));
        if (xl.isZero() && wh.isZero() && fig.issued.isZero()) continue;
        dayN++;
        if (tol(new Decimal(totals.cashInHand), xl)) dayOk++;
        else if (dayMiss.length < 4)
          dayMiss.push(
            `day ${d}: হাতে জমা ours ${totals.cashInHand} xl ${xl.toFixed(2)} (xl day sales ${wh.toFixed(2)} via ${formula(ws.getRow(r).getCell(whCol).value)}, ours ${fig.issued.sub(fig.returned).sub(fig.damage).toFixed(2)})`,
          );
        money.commission = money.commission.add(v.commission);
        money.expenses = money.expenses.add(v.expenses);
        money.staff = money.staff.add(v.staff);
        money.due = money.due.add(v.due);
        money.credit = money.credit.add(v.credit);
      }
      lines.push(`[day] হাতে জমা (dashboardTotals) vs Excel Total Amount: ${dayOk}/${dayN} match`);
      for (const s of dayMiss) lines.push(`      ${s}`);

      // ---- 3) month net on Excel prices: dashboard (cash staff cost) and monthly summary
      // (salary − absent, D148) vs Excel's Profit − Khoroch.
      const month3 = dashboardTotals({
        issuedValue: "0",
        returnValue: "0",
        damageSaleValue: "0",
        commission: money.commission.toString(),
        expenses: money.expenses.toString(),
        monthlyExpenses: "0",
        staffCost: money.staff.toString(),
        marketDueCreated: "0",
        oldDuesCollected: "0",
        salesProfit: ourProfit.sub(money.commission).toString(), // line profit has commission off
      });
      lines.push(
        `[month dashboard, Excel prices] মোট প্রফিট (line profit) ${ourProfit.sub(money.commission).toFixed(2)}; daily D:Comition ${money.commission.toFixed(2)}, অপারেটিং ${money.expenses.toFixed(2)}, ডিএসআর/স্টাফ (cash) ${money.staff.toFixed(2)} → অপারেটিং + ডিএসআর ${month3.profitCost}, নিট ${month3.netProfit}`,
      );
      // Same salary/operating/rent as Excel's Khoroch list, but the software takes the daily
      // D:Comition off the profit where Excel takes its own «Comition» row.
      const softwareNet = ourProfit.sub(money.commission).sub(xlKhoroch.sub(xlComitionRow));
      lines.push(
        `[month net] Excel ${vv40.sub(xlKhoroch).toFixed(2)}; software rule (line profit − same Khoroch without the «Comition» row) ${softwareNet.toFixed(2)}; diff ${softwareNet.sub(vv40.sub(xlKhoroch)).toFixed(2)} = Excel Comition row ${xlComitionRow.toFixed(2)} − daily D:Comition ${money.commission.toFixed(2)}`,
      );
      // Line commission not taken off the profit (Excel style), salary/operating/rent as Excel.
      const xlNet = vv40.sub(xlKhoroch);
      const noCommission = ourProfit.sub(xlKhoroch.sub(xlComitionRow));
      const withRow = noCommission.sub(xlComitionRow);
      lines.push(
        `[commission test] Excel নিট ${xlNet.toFixed(2)} | কমিশন বাদ না দিয়ে ${noCommission.toFixed(2)} (diff ${noCommission.sub(xlNet).toFixed(2)}) | + Comition লাইন খরচ হিসেবে ${withRow.toFixed(2)} (diff ${withRow.sub(xlNet).toFixed(2)}) | দৈনিক কমিশন ${money.commission.toFixed(2)}, Comition লাইন ${xlComitionRow.toFixed(2)}`,
      );

      // ---- 4) the real engine path (FIFO batch prices) through summarizeDay
      const read = readMonthSheet(wb, name);
      const out = computeMonth(read.input);
      let engProfit = ZERO;
      let engMargin = ZERO;
      let engSales = ZERO;
      out.days.forEach((day, i) => {
        const input = read.input.days[i];
        if (!input) return;
        const s = summarizeDay(day, input);
        engProfit = engProfit.add(s.salesProfit);
        engMargin = engMargin.add(s.damageMargin);
        engSales = engSales.add(s.issuedValue).sub(s.returnValue).sub(s.damageSaleValue);
      });
      lines.push(
        `[engine, FIFO prices] Σ sales after damage ${engSales.toFixed(2)}; Σ line profit ${engProfit.toFixed(2)} (Excel VV40 ${vv40.toFixed(2)}, diff ${engProfit.sub(vv40).toFixed(2)}); ড্যামেজ × (বিক্রয় − ক্রয়) ${engMargin.toFixed(2)}`,
      );
      process.stdout.write(`${lines.join("\n")}\n`);
    }
    expect(true).toBe(true);
  });
});

let lastSigns: RegExpExecArray | null = null;
