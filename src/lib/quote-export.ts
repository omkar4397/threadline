import type { Cell, SheetSpec } from "./xlsx";

export type ExportLine = {
  vendor: string;
  item: string;
  detail: string;
  quantity: string;
  pricing: string;
  vendorRate: number;
  vendorTotal: number;
  /** null = client price not set */
  clientRate: number | null;
  clientTotal: number | null;
  clientInCurrency: number | null;
  margin: number | null;
  marginPct: number | null;
};

export type ExportTotals = {
  vendorTotal: number;
  fee: number | null;
  feeInCurrency: number | null;
  quotedInr: number;
  quotedInCurrency: number | null;
  serviceMargin: number;
  earned: number;
  earnedPct: number | null;
};

/** The quote as sheet rows: header, one row per line, fee, totals, then notes. */
export function quoteSheet(args: { title: string; currency: string; lines: ExportLine[]; totals: ExportTotals; notes: string[] }): SheetSpec {
  const { currency, lines, totals, notes } = args;
  const foreign = currency !== "INR";
  const cur = (cells: Cell[]) => (foreign ? cells : cells.filter((_, i) => i !== 10));

  const header = cur([
    "Vendor / designer",
    "Item",
    "Fabric / print / product",
    "Quantity",
    "Pricing",
    "Vendor price ₹",
    "Vendor total ₹",
    "Client price ₹",
    "Client total ₹",
    "Margin ₹",
    `Client total ${currency}`,
    "Margin %",
  ]);
  // Keep the margin columns last: move "Client total <currency>" before the margins.
  const order = (cells: Cell[]) => (foreign ? [...cells.slice(0, 9), cells[10], cells[9], cells[11]] : cells);

  const rows: Cell[][] = [order(header)];
  for (const l of lines) {
    rows.push(
      order(
        cur([
          l.vendor,
          l.item,
          l.detail,
          l.quantity,
          l.pricing,
          l.vendorRate,
          l.vendorTotal,
          l.clientRate ?? "not set",
          l.clientTotal,
          l.margin,
          l.clientInCurrency,
          l.marginPct === null ? null : Math.round(l.marginPct * 1000) / 1000,
        ]),
      ),
    );
  }
  if (totals.fee !== null) {
    rows.push(order(cur(["Consulting fee", "", "", "", "", null, null, null, totals.fee, totals.fee, totals.feeInCurrency, null])));
  }
  const totalRow = rows.length;
  rows.push(
    order(
      cur([
        `Total · ${lines.length} line${lines.length === 1 ? "" : "s"}`,
        "",
        "",
        "",
        "",
        null,
        totals.vendorTotal,
        null,
        totals.quotedInr,
        totals.earned,
        totals.quotedInCurrency,
        totals.earnedPct === null ? null : Math.round(totals.earnedPct * 1000) / 1000,
      ]),
    ),
  );
  rows.push([]);
  for (const n of notes) rows.push([n]);

  const money = "#,##0.00";
  const formats = order(cur([undefined, undefined, undefined, undefined, undefined, money, money, money, money, money, "#,##0", "0%"])) as (string | undefined)[];
  const widths = order(cur([24, 16, 18, 14, 14, 14, 14, 14, 14, 12, 16, 10])) as number[];

  return { name: "Quote", rows, boldRows: [0, totalRow], widths, formats };
}
