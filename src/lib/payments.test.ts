import { describe, expect, it } from "vitest";
import { allocatedByExpense, checkSplit, paidByLine, paidShare, payState, payStateLabel, suggestCategory } from "./payments";
import { lineFigures, pricingSummary } from "./pricing";

const allocations = [
  { expense_id: "e1", pricing_line_id: "a", amount: 10000 },
  { expense_id: "e2", pricing_line_id: "a", amount: 10000.1 },
  { expense_id: "e2", pricing_line_id: "b", amount: 0.2 },
];

describe("totals", () => {
  it("adds what's paid per line and per expense without float drift", () => {
    expect(paidByLine(allocations)).toEqual({ a: 20000.1, b: 0.2 });
    expect(allocatedByExpense(allocations)).toEqual({ e1: 10000, e2: 10000.3 });
  });
});

describe("payState", () => {
  it("tracks unpaid, part, paid and over against the agreed total", () => {
    expect(payState(20000, 0)).toMatchObject({ kind: "unpaid", left: 20000 });
    expect(payState(20000, 10000)).toMatchObject({ kind: "part", left: 10000, over: 0 });
    expect(payState(20000, 20000)).toMatchObject({ kind: "paid", left: 0 });
    expect(payState(20000, 20500)).toMatchObject({ kind: "over", over: 500, left: 0 });
    expect(payState(0, 0).kind).toBe("nothing");
  });
  it("labels each state", () => {
    expect(payStateLabel(payState(20000, 10000))).toBe("₹10,000 left");
    expect(payStateLabel(payState(20000, 20000))).toBe("✓ paid");
    expect(payStateLabel(payState(20000, 20500))).toBe("₹500 over");
    expect(payStateLabel(payState(0, 3000, true))).toBe("so far");
    expect(payStateLabel(payState(0, 3000, true, true))).toBe("✓ done");
  });
  it("gives a progress share, capped at full", () => {
    expect(paidShare(payState(20000, 5000))).toBe(0.25);
    expect(paidShare(payState(20000, 25000))).toBe(1);
    expect(paidShare(payState(0, 100, true))).toBeNull();
  });
});

describe("actual-cost lines", () => {
  const courier = { quantity: 1, unit: "flat" as const, vendor_rate: 6000, client_rate: 0, client_currency: "INR", client_rate_inr: 7470, cost_basis: "actual" as const };
  it("earns the client price minus what has been paid, so far until done", () => {
    const f = lineFigures(courier, {}, "INR", 2500);
    expect(f).toMatchObject({ vendorTotal: 2500, margin: 4970, actual: true, soFar: true });
    expect(lineFigures({ ...courier, done: true }, {}, "INR", 2500).soFar).toBe(false);
  });
  it("counts open actual-cost lines in the summary", () => {
    const s = pricingSummary([courier], null, {}, "INR", () => 2500);
    expect(s).toMatchObject({ vendorTotal: 2500, earned: 4970, openActual: 1 });
  });
});

describe("suggestCategory", () => {
  const categories = [
    { id: "1", name: "Fabric purchase" },
    { id: "2", name: "Printing & manufacturing" },
    { id: "3", name: "Sampling" },
    { id: "4", name: "Designer fees" },
    { id: "5", name: "Courier & shipping" },
  ];
  it("maps item types to expense categories", () => {
    expect(suggestCategory("Designing", categories)?.id).toBe("4");
    expect(suggestCategory("Fabric cost", categories)?.id).toBe("1");
    expect(suggestCategory("Production", categories)?.id).toBe("2");
    expect(suggestCategory("Courier", categories)?.id).toBe("5");
    expect(suggestCategory("Sampling", categories)?.id).toBe("3");
    expect(suggestCategory("Packaging", categories)).toBeNull();
  });
});

describe("checkSplit", () => {
  it("allows part of a payment to stay off the quote", () => {
    expect(checkSplit(20000, [{ amount: 15000 }])).toEqual({ onLines: 15000, notOnLines: 5000, error: null });
  });
  it("blocks splits above the payment or empty amounts", () => {
    expect(checkSplit(10000, [{ amount: 6000 }, { amount: 5000 }]).error).toMatch(/more than the payment/);
    expect(checkSplit(10000, [{ amount: null }]).error).toMatch(/above zero/);
  });
});
