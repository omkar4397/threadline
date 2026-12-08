import type { Cell, SheetSpec } from "./xlsx";

export type ExportLine = {
  vendor: string;
  item: string;
  detail: string;
  quantity: string;
  pricing: string;
  /** null = actual-cost line (no agreed price) */
  vendorRate: number | null;
  vendorTotal: number;
  /** INR paid to vendors on this line */
  paid: number;
  /** "✓ paid", "₹2,500 left", "₹500 over", "₹3,000 paid so far" */
  payStatus: string;
  /** null = client price not set */
  clientRate: number | null;
  clientTotal: number | null;
  clientInCurrency: number | null;
  margin: number | null;
  marginPct: number | null;
};

export type ExportTotals = {
  vendorTotal: number;
  paid: number;
  fee: number | null;
  feeInCurrency: number | null;
  quotedInr: number;
  quotedInCurrency: number | null;
  serviceMargin: number;
  earned: number;
  earnedPct: number | null;
};

type Column = {
  head: string;
  line: (l: ExportLine) => Cell;
  fee?: (t: ExportTotals) => Cell;
  total?: (t: ExportTotals) => Cell;
  format?: string;
  width: number;
};

const MONEY = "#,##0.00";
const pct = (p: number | null) => (p === null ? null : Math.round(p * 1000) / 1000);

/** The quote as sheet rows: header, one row per line, fee, totals, then notes. */
export function quoteSheet(args: { title: string; currency: string; lines: ExportLine[]; totals: ExportTotals; notes: string[] }): SheetSpec {
  const { currency, lines, totals, notes } = args;
  const columns: Column[] = [
    { head: "Vendor / designer", line: (l) => l.vendor, fee: () => "Consulting fee", total: () => `Total · ${lines.length} line${lines.length === 1 ? "" : "s"}`, width: 24 },
    { head: "Item", line: (l) => l.item, width: 16 },
    { head: "Fabric / print / product", line: (l) => l.detail, width: 22 },
    { head: "Quantity", line: (l) => l.quantity, width: 14 },
    { head: "Pricing", line: (l) => l.pricing, width: 14 },
    { head: "Vendor price ₹", line: (l) => l.vendorRate ?? "actual cost", format: MONEY, width: 14 },
    { head: "Vendor total ₹", line: (l) => l.vendorTotal, total: (t) => t.vendorTotal, format: MONEY, width: 14 },
    { head: "Paid ₹", line: (l) => l.paid, total: (t) => t.paid, format: MONEY, width: 13 },
    { head: "Payment", line: (l) => l.payStatus, width: 18 },
    { head: "Client price ₹", line: (l) => l.clientRate ?? "not set", format: MONEY, width: 14 },
    { head: "Client total ₹", line: (l) => l.clientTotal, fee: (t) => t.fee, total: (t) => t.quotedInr, format: MONEY, width: 14 },
    ...(currency !== "INR"
      ? [{ head: `Client total ${currency}`, line: (l: ExportLine) => l.clientInCurrency, fee: (t: ExportTotals) => t.feeInCurrency, total: (t: ExportTotals) => t.quotedInCurrency, format: "#,##0", width: 16 }]
      : []),
    { head: "Margin ₹", line: (l) => l.margin, fee: (t) => t.fee, total: (t) => t.earned, format: MONEY, width: 13 },
    { head: "Margin %", line: (l) => pct(l.marginPct), total: (t) => pct(t.earnedPct), format: "0%", width: 10 },
  ];

  const rows: Cell[][] = [columns.map((c) => c.head)];
  for (const l of lines) rows.push(columns.map((c) => c.line(l)));
  if (totals.fee !== null) rows.push(columns.map((c) => (c.fee ? c.fee(totals) : null)));
  const totalRow = rows.length;
  rows.push(columns.map((c) => (c.total ? c.total(totals) : null)));
  rows.push([]);
  for (const n of notes) rows.push([n]);

  return { name: "Quote", rows, boldRows: [0, totalRow], widths: columns.map((c) => c.width), formats: columns.map((c) => c.format) };
}
