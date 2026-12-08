import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { buildXlsx, columnName, fileName, sheetName } from "./xlsx";
import { quoteSheet } from "./quote-export";

describe("xlsx", () => {
  it("names columns like a spreadsheet", () => {
    expect([0, 25, 26, 27, 51, 52].map(columnName)).toEqual(["A", "Z", "AA", "AB", "AZ", "BA"]);
  });

  it("writes a workbook with text, numbers and bold rows", () => {
    const zip = unzipSync(buildXlsx({ name: "Quote", rows: [["Item", "Total"], ["Silk & <velvet>", 1250.5]], boldRows: [0], formats: [undefined, "#,##0.##"] }));
    expect(Object.keys(zip).sort()).toEqual(
      ["[Content_Types].xml", "_rels/.rels", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml"].sort(),
    );
    const sheet = strFromU8(zip["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain('<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Item</t></is></c>');
    expect(sheet).toContain("Silk &amp; &lt;velvet&gt;");
    expect(sheet).toContain('<c r="B2" s="2"><v>1250.5</v></c>');
  });

  it("keeps text that looks like a formula as plain text", () => {
    const sheet = strFromU8(unzipSync(buildXlsx({ name: "x", rows: [["=1+1"]] }))["xl/worksheets/sheet1.xml"]);
    expect(sheet).toContain('t="inlineStr"');
    expect(sheet).not.toContain("<f>");
  });

  it("cleans sheet and file names", () => {
    expect(sheetName("Quote: A/B [x]")).toBe("Quote  A B  x");
    expect(fileName('Riyadh / "capsule"', "xlsx")).toBe("Riyadh capsule.xlsx");
  });
});

describe("quoteSheet", () => {
  const line = {
    vendor: "Tarjini",
    item: "Designing",
    detail: "",
    quantity: "2 designs",
    pricing: "per design",
    vendorRate: 10000,
    vendorTotal: 20000,
    paid: 15000,
    payStatus: "₹5,000 left",
    clientRate: 10084,
    clientTotal: 20168,
    clientInCurrency: 810,
    margin: 168,
    marginPct: 168 / 20168,
  };
  const totals = { vendorTotal: 20000, paid: 15000, fee: null, feeInCurrency: null, quotedInr: 20168, quotedInCurrency: 810, serviceMargin: 168, earned: 168, earnedPct: 168 / 20168 };

  it("adds a client-currency column before the margins for foreign clients", () => {
    const s = quoteSheet({ title: "P", currency: "SAR", lines: [line], totals, notes: ["Rate: 1 SAR = ₹24.90"] });
    expect(s.rows[0]).toEqual([
      "Vendor / designer",
      "Item",
      "Fabric / print / product",
      "Quantity",
      "Pricing",
      "Vendor price ₹",
      "Vendor total ₹",
      "Paid ₹",
      "Payment",
      "Client price ₹",
      "Client total ₹",
      "Client total SAR",
      "Margin ₹",
      "Margin %",
    ]);
    expect(s.rows[1].slice(7, 13)).toEqual([15000, "₹5,000 left", 10084, 20168, 810, 168]);
    expect(s.rows[2].slice(6, 8)).toEqual([20000, 15000]);
    expect(s.rows[2][0]).toBe("Total · 1 line");
    expect(s.boldRows).toEqual([0, 2]);
    expect(s.rows.at(-1)).toEqual(["Rate: 1 SAR = ₹24.90"]);
  });

  it("drops the currency column for INR clients and marks unpriced lines", () => {
    const s = quoteSheet({ title: "P", currency: "INR", lines: [{ ...line, clientRate: null, clientTotal: null, clientInCurrency: null, margin: null, marginPct: null }], totals, notes: [] });
    expect(s.rows[0]).toHaveLength(13);
    expect(s.rows[1][9]).toBe("not set");
    expect(quoteSheet({ title: "P", currency: "INR", lines: [{ ...line, vendorRate: null }], totals, notes: [] }).rows[1][5]).toBe("actual cost");
  });
});
