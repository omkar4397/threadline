import { inrPerUnit, type RateMap } from "@/lib/fx";
import type { Enum } from "@/lib/database.types";

export type PricingUnit = Enum<"pricing_unit">;
export type PricingDetail = Enum<"pricing_detail">;
export type PricingBasis = Enum<"pricing_basis">;
export type PricingCostBasis = Enum<"pricing_cost_basis">;

export const PRICING_UNITS: PricingUnit[] = ["metre", "piece", "design", "shipment", "set", "kg", "flat"];

export const UNIT_LABEL: Record<PricingUnit, { one: string; many: string; per: string }> = {
  metre: { one: "metre", many: "metres", per: "per metre" },
  piece: { one: "piece", many: "pieces", per: "per piece" },
  design: { one: "design", many: "designs", per: "per design" },
  shipment: { one: "shipment", many: "shipments", per: "per shipment" },
  set: { one: "set", many: "sets", per: "per set" },
  kg: { one: "kg", many: "kg", per: "per kg" },
  flat: { one: "flat amount", many: "flat amount", per: "flat amount" },
};

/** What the free-text detail of an item type is called ("Fabric", "Print name"). */
export function detailLabel(typeName: string | null | undefined) {
  const name = (typeName ?? "").toLowerCase();
  if (name.includes("fabric")) return "Fabric";
  if (name.includes("design") || name.includes("print")) return "Print name";
  return "Name";
}

export const DETAIL_LABEL: Record<PricingDetail, string> = {
  none: "No extra detail",
  text: "Free-text name",
  product: "Product list",
};

/** "40 metres", "3 designs", "1 piece"; flat amounts have no quantity. */
export function formatQuantity(quantity: number, unit: PricingUnit) {
  if (unit === "flat") return "Flat";
  const q = Number(quantity);
  const text = q.toLocaleString("en-IN", { maximumFractionDigits: 3 });
  return `${text} ${q === 1 ? UNIT_LABEL[unit].one : UNIT_LABEL[unit].many}`;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export type LineLike = {
  quantity: number;
  unit: PricingUnit;
  vendor_rate: number;
  /** Client price in INR (per unit, or the lump sum). Null = not set, unless an old-style price is present. */
  client_rate_inr?: number | null;
  /** Old-style client price in `client_currency`, from before quotes were entered in INR. */
  client_rate: number;
  client_currency: string;
  /** "total": the rates are lump sums for the whole quantity. Defaults to per unit. */
  price_basis?: PricingBasis;
  /** "actual": the cost is whatever has been paid (courier and similar), not an agreed price. */
  cost_basis?: PricingCostBasis;
  /** Actual-cost lines: no more payments expected. */
  done?: boolean;
};

/** An actual-cost line: its vendor cost is what has been paid so far. */
export function isActual(line: Pick<LineLike, "cost_basis">) {
  return line.cost_basis === "actual";
}

/** Flat amounts and lump sums are totals already; otherwise the rates are per unit. */
export function billedQuantity(line: Pick<LineLike, "quantity" | "unit" | "price_basis">) {
  return line.unit === "flat" || line.price_basis === "total" ? 1 : Number(line.quantity);
}

/**
 * The client price in INR, per unit or lump sum. Lines entered the old way are
 * converted from their saved foreign price at the project's rate.
 * `null` = not set yet; `undefined` = an old foreign price with no rate known.
 */
export function clientRateInr(line: LineLike, rates: RateMap | null | undefined): number | null | undefined {
  if (line.client_rate_inr !== null && line.client_rate_inr !== undefined) return Number(line.client_rate_inr);
  if (!(Number(line.client_rate) > 0)) return null;
  const rate = inrPerUnit(line.client_currency, rates);
  return rate === null ? undefined : round2(Number(line.client_rate) * rate);
}

/** An INR amount in the client's currency, rounded to whole units (SAR 809.96 → SAR 810). */
export function toClientCurrency(inr: number, currency: string, rates: RateMap | null | undefined): number | null {
  if (currency === "INR") return round2(inr);
  const rate = inrPerUnit(currency, rates);
  return rate === null ? null : Math.round(inr / rate);
}

export type LineFigures = {
  /** INR: the agreed vendor total, or for actual-cost lines what has been paid */
  vendorTotal: number;
  /** Client total in INR; null when the client price is not set (or can't be converted) */
  clientInr: number | null;
  /** Client total in the project's client currency, whole units; null when unknown */
  clientInCurrency: number | null;
  /** INR; null when the client price is not set */
  margin: number | null;
  /** Margin as a share of the client price, 0–1 */
  marginPct: number | null;
  /** The client price hasn't been entered yet */
  unpriced: boolean;
  /** An old foreign price whose currency has no rate */
  missingRate: string | null;
  /** Actual-cost line */
  actual: boolean;
  /** Actual-cost line still being paid: its cost and margin are "so far" */
  soFar: boolean;
};

/** `paid` (INR) only matters for actual-cost lines, whose cost is what has been paid. */
export function lineFigures(line: LineLike, rates: RateMap | null | undefined, currency = "INR", paid = 0): LineFigures {
  const qty = billedQuantity(line);
  const actual = isActual(line);
  const vendorTotal = actual ? round2(paid) : round2(qty * Number(line.vendor_rate));
  const rate = clientRateInr(line, rates);
  const clientInr = rate === null || rate === undefined ? null : round2(qty * rate);
  const margin = clientInr === null ? null : round2(clientInr - vendorTotal);
  return {
    vendorTotal,
    clientInr,
    clientInCurrency: clientInr === null ? null : toClientCurrency(clientInr, currency, rates),
    margin,
    marginPct: margin === null || !clientInr ? null : margin / clientInr,
    unpriced: rate === null,
    missingRate: rate === undefined ? line.client_currency : null,
    actual,
    soFar: actual && !line.done,
  };
}

export type FeeLike = { amount: number | null; currency: string };

/** The consulting fee in INR (fees entered before INR-first may be in another currency). */
export function feeInr(fee: FeeLike | null, rates: RateMap | null | undefined): number | null | undefined {
  if (!fee || !fee.amount || !(Number(fee.amount) > 0)) return null;
  const rate = inrPerUnit(fee.currency, rates);
  return rate === null ? undefined : round2(Number(fee.amount) * rate);
}

export type PricingSummary = {
  currency: string;
  /** What the client is quoted in INR: priced lines + consulting fee */
  quotedInr: number;
  /** The same in the client currency (sum of the rounded line amounts + fee); null without a rate */
  quotedInCurrency: number | null;
  /** INR, every line */
  vendorTotal: number;
  /** INR, priced lines only */
  serviceMargin: number;
  servicePct: number | null;
  /** INR; null when there is no fee */
  fee: number | null;
  earned: number;
  earnedPct: number | null;
  /** Lines without a client price yet; left out of the margin */
  unpriced: number;
  lines: number;
  /** Currencies used without a known rate */
  missingRates: string[];
  /** Actual-cost lines not marked done: their earnings are "so far" */
  openActual: number;
};

export function pricingSummary<L extends LineLike>(
  lines: L[],
  fee: FeeLike | null,
  rates: RateMap | null | undefined,
  currency = "INR",
  /** What has been paid on a line (INR); used for actual-cost lines. */
  paidOf: (line: L) => number = () => 0,
): PricingSummary {
  const missing = new Set<string>();
  let clientInr = 0;
  let inCurrency: number | null = 0;
  let vendorTotal = 0;
  let serviceMargin = 0;
  let unpriced = 0;
  let openActual = 0;

  for (const line of lines) {
    const f = lineFigures(line, rates, currency, paidOf(line));
    if (f.soFar) openActual += 1;
    vendorTotal += f.vendorTotal;
    if (f.unpriced) unpriced += 1;
    if (f.missingRate) missing.add(f.missingRate);
    if (f.clientInr === null || f.margin === null) continue;
    clientInr += f.clientInr;
    serviceMargin += f.margin;
    inCurrency = f.clientInCurrency === null || inCurrency === null ? null : inCurrency + f.clientInCurrency;
  }

  const fInr = feeInr(fee, rates);
  if (fInr === undefined && fee) missing.add(fee.currency);
  const feeValue = fInr ?? null;
  if (feeValue !== null && inCurrency !== null) {
    const c = toClientCurrency(feeValue, currency, rates);
    inCurrency = c === null ? null : inCurrency + c;
  }
  if (currency !== "INR" && inrPerUnit(currency, rates) === null) {
    inCurrency = null;
    if (clientInr > 0 || feeValue) missing.add(currency);
  }

  clientInr = round2(clientInr);
  serviceMargin = round2(serviceMargin);
  const quotedInr = round2(clientInr + (feeValue ?? 0));
  const earned = round2(serviceMargin + (feeValue ?? 0));

  return {
    currency,
    quotedInr,
    quotedInCurrency: inCurrency === null ? null : round2(inCurrency),
    vendorTotal: round2(vendorTotal),
    serviceMargin,
    servicePct: clientInr > 0 ? serviceMargin / clientInr : null,
    fee: feeValue,
    earned,
    earnedPct: quotedInr > 0 ? earned / quotedInr : null,
    unpriced,
    lines: lines.length,
    missingRates: [...missing].sort(),
    openActual,
  };
}

export function formatPct(pct: number | null) {
  if (pct === null || !Number.isFinite(pct)) return "–";
  return `${Math.round(pct * 100)}%`;
}

/** Currencies a project needs a rate for: its client currency plus any old-style foreign prices. */
export function foreignCurrencies(lines: LineLike[], fee: FeeLike | null, currency = "INR") {
  const set = new Set<string>([currency]);
  for (const l of lines) if ((l.client_rate_inr === null || l.client_rate_inr === undefined) && Number(l.client_rate) > 0) set.add(l.client_currency);
  if (fee?.amount) set.add(fee.currency);
  set.delete("INR");
  return [...set].sort();
}
