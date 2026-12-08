import { describe, expect, it } from "vitest";
import { convert, currencyOptions, formatCurrency, parseCurrencyApi, parseExchangeRateApi, PINNED_CURRENCIES } from "./fx";
import { detailLabel, foreignCurrencies, formatQuantity, lineFigures, pricingSummary } from "./pricing";

const line = (quantity: number, unit: "metre" | "piece" | "design" | "flat", vendor: number, client: number, currency = "INR") => ({
  quantity,
  unit,
  vendor_rate: vendor,
  client_rate: client,
  client_currency: currency,
});

describe("rate parsing", () => {
  it("inverts ExchangeRate-API rates (per INR) into INR per unit", () => {
    const rates = parseExchangeRateApi({ result: "success", base_code: "INR", rates: { INR: 1, USD: 0.0119, SAR: 0.04464, BAD: 0 } });
    expect(rates?.USD).toBeCloseTo(84.03, 2);
    expect(rates?.SAR).toBeCloseTo(22.4, 2);
    expect(rates).not.toHaveProperty("INR");
    expect(rates).not.toHaveProperty("BAD");
  });

  it("rejects error responses and the wrong base currency", () => {
    expect(parseExchangeRateApi({ result: "error", "error-type": "unsupported-code" })).toBeNull();
    expect(parseExchangeRateApi({ result: "success", base_code: "USD", rates: { INR: 84 } })).toBeNull();
    expect(parseExchangeRateApi("nope")).toBeNull();
  });

  it("reads the backup source, keeping only three-letter codes", () => {
    const rates = parseCurrencyApi({ date: "2026-10-31", inr: { usd: 0.0119, sar: 0.04464, "1inch": 0.03, btc: 0.0000001 } });
    expect(Object.keys(rates ?? {}).sort()).toEqual(["BTC", "SAR", "USD"]);
    expect(rates?.USD).toBeCloseTo(84.03, 2);
  });
});

describe("currencies", () => {
  it("lists pinned currencies first, then the rest alphabetically, without duplicates", () => {
    const options = currencyOptions(["ZAR", "USD", "CAD", "SAR", "xx"]);
    expect(options.slice(0, PINNED_CURRENCIES.length)).toEqual(PINNED_CURRENCIES);
    expect(options.slice(PINNED_CURRENCIES.length)).toEqual(["CAD", "ZAR"]);
  });

  it("converts through INR in both directions", () => {
    const rates = { SAR: 22.4, USD: 84 };
    expect(convert(100, "SAR", "INR", rates)).toBeCloseTo(2240);
    expect(convert(2240, "INR", "SAR", rates)).toBeCloseTo(100);
    expect(convert(84, "USD", "SAR", rates)).toBeCloseTo(315);
    expect(convert(1, "JPY", "INR", rates)).toBeNull();
  });

  it("formats whole and fractional amounts", () => {
    expect(formatCurrency(1500, "INR")).toBe("₹1,500");
    expect(formatCurrency(12.5, "USD")).toBe("$12.50");
    expect(formatCurrency(1200, "SAR")).toMatch(/SAR\s?1,200/);
  });
});

const inrLine = (quantity: number, unit: "metre" | "piece" | "design" | "flat", vendor: number, clientInr: number | null) => ({
  quantity,
  unit,
  vendor_rate: vendor,
  client_rate: 0,
  client_currency: "INR",
  client_rate_inr: clientInr,
});

describe("lineFigures", () => {
  it("multiplies INR rates by quantity and measures margin against the client price", () => {
    expect(lineFigures(inrLine(40, "metre", 500, 600), {})).toEqual({
      vendorTotal: 20000,
      clientInr: 24000,
      clientInCurrency: 24000,
      margin: 4000,
      marginPct: 4000 / 24000,
      unpriced: false,
      missingRate: null,
      actual: false,
      soFar: false,
    });
  });

  it("shows the client total in the project currency, rounded to whole units", () => {
    // ₹20,168 / 24.90 = 809.96 → SAR 810
    const f = lineFigures({ ...inrLine(2, "design", 10000, 10084), price_basis: "total" as const }, { SAR: 24.9 }, "SAR");
    expect(f.clientInr).toBe(10084);
    expect(f.clientInCurrency).toBe(405);
    expect(lineFigures(inrLine(2, "design", 10000, 10084), { SAR: 24.9 }, "SAR").clientInCurrency).toBe(810);
  });

  it("treats a missing client price as not set, not as zero", () => {
    expect(lineFigures(inrLine(1, "metre", 1250, null), {})).toMatchObject({ clientInr: null, margin: null, unpriced: true });
    // An explicit ₹0 is a real price.
    expect(lineFigures(inrLine(1, "metre", 1250, 0), {})).toMatchObject({ clientInr: 0, margin: -1250, unpriced: false });
  });

  it("reads lines entered the old way from their foreign price", () => {
    const f = lineFigures(line(3, "design", 4000, 250, "SAR"), { SAR: 22.4 }, "SAR");
    expect(f.clientInr).toBe(16800);
    expect(f.margin).toBe(4800);
    expect(f.clientInCurrency).toBe(750);
    expect(lineFigures(line(1, "metre", 1250, 0, "SAR"), { SAR: 22.4 }).unpriced).toBe(true);
  });

  it("uses lump sums as totals while keeping the quantity", () => {
    const f = lineFigures({ ...inrLine(3, "design", 12000, 15000), price_basis: "total" }, {});
    expect(f).toMatchObject({ vendorTotal: 12000, clientInr: 15000, margin: 3000 });
  });

  it("treats flat amounts as a quantity of one", () => {
    expect(lineFigures(inrLine(5, "flat", 800, 1500), {}).vendorTotal).toBe(800);
  });

  it("reports unknown currencies without guessing", () => {
    expect(lineFigures(line(1, "piece", 100, 10, "XYZ"), {})).toMatchObject({ clientInr: null, margin: null, missingRate: "XYZ", unpriced: false });
    expect(lineFigures(inrLine(1, "piece", 100, 500), {}, "SAR")).toMatchObject({ clientInr: 500, clientInCurrency: null });
  });
});

describe("pricingSummary", () => {
  const rates = { SAR: 25 };
  const lines = [inrLine(40, "metre", 950, 1150), inrLine(1, "design", 4000, 5000), inrLine(1, "metre", 1250, null)];

  it("totals in INR and the client currency, and adds the consulting fee to earnings", () => {
    const s = pricingSummary(lines, { amount: 10000, currency: "INR" }, rates, "SAR");
    expect(s.quotedInr).toBe(46000 + 5000 + 10000);
    expect(s.quotedInCurrency).toBe(1840 + 200 + 400);
    expect(s.vendorTotal).toBe(38000 + 4000 + 1250);
    expect(s.serviceMargin).toBe(8000 + 1000);
    expect(s.fee).toBe(10000);
    expect(s.earned).toBe(9000 + 10000);
    expect(s.earnedPct).toBeCloseTo(19000 / 61000);
    expect(s.unpriced).toBe(1);
    expect(s.missingRates).toEqual([]);
  });

  it("converts an old foreign consulting fee to INR", () => {
    expect(pricingSummary([], { amount: 400, currency: "SAR" }, rates, "SAR").fee).toBe(10000);
  });

  it("reports a client currency without a rate", () => {
    const s = pricingSummary(lines, null, {}, "SAR");
    expect(s.quotedInCurrency).toBeNull();
    expect(s.missingRates).toEqual(["SAR"]);
    expect(s.earned).toBe(9000);
  });

  it("has no percentages when nothing is quoted yet", () => {
    const s = pricingSummary([], null, rates);
    expect(s.servicePct).toBeNull();
    expect(s.earnedPct).toBeNull();
    expect(s.earned).toBe(0);
  });
});

describe("helpers", () => {
  it("lists the foreign currencies a project needs rates for", () => {
    expect(foreignCurrencies([line(1, "piece", 1, 1, "SAR"), line(1, "piece", 1, 1, "INR")], { amount: 10, currency: "USD" })).toEqual(["SAR", "USD"]);
    expect(foreignCurrencies([], { amount: null, currency: "USD" })).toEqual([]);
    expect(foreignCurrencies([inrLine(1, "piece", 1, 1)], null, "AED")).toEqual(["AED"]);
    expect(foreignCurrencies([{ ...line(1, "piece", 1, 1, "SAR"), client_rate_inr: 30 }], null)).toEqual([]);
  });

  it("formats quantities with their unit", () => {
    expect(formatQuantity(40, "metre")).toBe("40 metres");
    expect(formatQuantity(1, "design")).toBe("1 design");
    expect(formatQuantity(2.5, "kg")).toBe("2.5 kg");
    expect(formatQuantity(1, "flat")).toBe("Flat");
  });
});

describe("detailLabel", () => {
  it("names the free-text detail by item type", () => {
    expect(detailLabel("Fabric cost")).toBe("Fabric");
    expect(detailLabel("Designing")).toBe("Print name");
    expect(detailLabel("Embroidery")).toBe("Name");
    expect(detailLabel(undefined)).toBe("Name");
  });
});
