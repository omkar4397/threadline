"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useConfirm } from "@/components/ui/confirm";
import { useToast } from "@/components/ui/toast";
import { deleteRow, insertRow, updateRow } from "@/lib/mutations";
import { formatCurrency, type RateMap } from "@/lib/fx";
import { clientRateInr, detailLabel, feeInr, formatPct, lineFigures, PRICING_UNITS, pricingSummary, toClientCurrency, UNIT_LABEL, type PricingUnit } from "@/lib/pricing";
import { errorMessage } from "@/lib/form";
import { formatMoney } from "@/lib/expenses";
import { paidShare, payState } from "@/lib/payments";
import type { Designer, PricingItemType, PricingLine, PricingProduct, Project, Vendor } from "@/lib/types";
import { payText, pricingNames, sortByVendor, type PaidMap } from "./pricing-section";

type SortKey = "vendor" | "item" | "client" | "vendorTotal" | "margin";

// Background tints per column group, matching the mockup: client, vendor, earnings.
const TINT = {
  client: "bg-[#fdf8ee]",
  clientHead: "bg-[#f8efd9]",
  vendor: "bg-[#f4f7fb]",
  vendorHead: "bg-[#e8eef7]",
  earn: "bg-[#f3f8f2]",
  earnHead: "bg-[#e4efe2]",
  paid: "bg-[#f7f4fa]",
  paidHead: "bg-[#ebe4f3]",
};

const cellInput =
  "block w-full min-w-0 bg-transparent px-1.5 py-2 text-[13px] outline-none focus:bg-white focus:ring-2 focus:ring-accent focus:ring-inset placeholder:text-stone-400 placeholder:italic";
const cellSelect = `${cellInput} cursor-pointer appearance-none pr-5`;
const td = "border border-line p-0 align-middle";
const calc = "border border-line px-1.5 py-2 text-right text-[13px] tabular-nums text-stone-600 whitespace-nowrap";

/** The quote as an editable sheet: type into cells, Tab / Enter / arrows move, changes save on leaving a cell. */
export function PricingSheet({
  project,
  lines,
  itemTypes,
  products,
  vendors,
  designers,
  locked,
  paid,
  onOpenDetails,
}: {
  project: Project;
  lines: PricingLine[];
  itemTypes: PricingItemType[];
  products: PricingProduct[];
  vendors: Vendor[];
  designers: Designer[];
  locked: RateMap;
  /** INR paid to vendors per line */
  paid: PaidMap;
  onOpenDetails: (line: PricingLine) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const tableRef = useRef<HTMLTableElement>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "vendor", dir: 1 });
  const [focusLine, setFocusLine] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const currency = project.client_currency;
  const foreign = currency !== "INR";
  const names = pricingNames(itemTypes, products, vendors, designers);
  const fee = { amount: project.consulting_fee === null ? null : Number(project.consulting_fee), currency: project.consulting_fee_currency };
  const paidOf = (l: PricingLine) => paid[l.id] ?? 0;
  const summary = pricingSummary(lines, fee, locked, currency, paidOf);
  const paidTotal = lines.reduce((sum, l) => sum + Math.round(paidOf(l) * 100), 0) / 100;
  const feeValue = feeInr(fee, locked) ?? null;

  const sorted = sortLines(lines, sort, names, locked, currency, paidOf);

  // Focus the first cell of a line that was just added, once it's on screen.
  useEffect(() => {
    if (!focusLine) return;
    const el = tableRef.current?.querySelector<HTMLElement>(`[data-line="${focusLine}"][data-c="0"]`);
    if (el) {
      el.focus();
      setFocusLine(null);
    }
  }, [focusLine, lines]);

  async function addLine() {
    const type = itemTypes[0];
    if (!type) return toast("Add an item type in Settings first.", "error");
    setAdding(true);
    try {
      const id = await insertRow("pricing_lines", {
        project_id: project.id,
        item_type_id: type.id,
        quantity: 1,
        unit: type.detail === "product" ? "piece" : type.default_unit,
        cost_basis: type.cost_basis,
        vendor_rate: 0,
        client_rate: 0,
        client_currency: "INR",
        client_rate_inr: null,
      });
      setFocusLine(id);
      router.refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setAdding(false);
    }
  }

  /** Enter / Shift+Enter and ↑ ↓ move between rows in the same column, like a spreadsheet. */
  function onKeyDown(e: React.KeyboardEvent<HTMLTableElement>) {
    const target = e.target as HTMLElement;
    const r = target.dataset.r;
    const c = target.dataset.c;
    if (r === undefined || c === undefined) return;
    const isSelect = target.tagName === "SELECT";
    let delta = 0;
    if (e.key === "Enter") delta = e.shiftKey ? -1 : 1;
    else if (!isSelect && e.key === "ArrowDown") delta = 1;
    else if (!isSelect && e.key === "ArrowUp") delta = -1;
    if (!delta) return;
    const next = tableRef.current?.querySelector<HTMLElement>(`[data-r="${Number(r) + delta}"][data-c="${c}"]`);
    e.preventDefault();
    if (next) next.focus();
    else target.blur();
  }

  const head = "border border-line px-2 py-1.5 text-left text-xs font-semibold text-stone-600 whitespace-nowrap";
  const sortable = (key: SortKey, label: string, right = false) => (
    <button
      type="button"
      onClick={() => setSort((s) => ({ key, dir: s.key === key ? ((-s.dir) as 1 | -1) : 1 }))}
      className={`inline-flex items-center gap-1 hover:text-ink ${right ? "justify-end" : ""}`}
      title="Sort by this column"
    >
      {label}
      <span className="text-[10px] text-stone-400">{sort.key === key ? (sort.dir === 1 ? "▲" : "▼") : ""}</span>
    </button>
  );

  return (
    <div className="overflow-x-auto rounded-3xl bg-surface shadow-soft">
      <table ref={tableRef} onKeyDown={onKeyDown} className="w-full min-w-[64rem] border-collapse text-[13px]">
        <thead>
          <tr>
            <th colSpan={6} className="border border-line bg-stone-50" />
            <th colSpan={foreign ? 3 : 2} className={`${head} ${TINT.clientHead} text-center tracking-wide uppercase`}>
              Client pays you
            </th>
            <th colSpan={2} className={`${head} ${TINT.vendorHead} text-center tracking-wide uppercase`}>
              Agreed with vendor
            </th>
            <th className={`${head} ${TINT.paidHead} text-center tracking-wide uppercase`}>Paid</th>
            <th colSpan={2} className={`${head} ${TINT.earnHead} text-center tracking-wide uppercase`}>
              You earn
            </th>
            <th className="border border-line bg-stone-50" />
          </tr>
          <tr className="bg-stone-50">
            <th className={head}>{sortable("vendor", "Vendor / designer")}</th>
            <th className={head}>{sortable("item", "Item")}</th>
            <th className={`${head} whitespace-normal! leading-tight`}>Fabric / print / product</th>
            <th className={`${head} text-right`}>Qty</th>
            <th className={head}>Unit</th>
            <th className={head}>Pricing</th>
            <th className={`${head} ${TINT.clientHead} text-right`}>Price ₹</th>
            <th className={`${head} ${TINT.clientHead} text-right`}>{sortable("client", "Total ₹", true)}</th>
            {foreign ? <th className={`${head} ${TINT.clientHead} text-right`}>Total {currency}</th> : null}
            <th className={`${head} ${TINT.vendorHead} text-right`}>Price ₹</th>
            <th className={`${head} ${TINT.vendorHead} text-right`}>{sortable("vendorTotal", "Total ₹", true)}</th>
            <th className={`${head} ${TINT.paidHead} text-right`}>To vendor ₹</th>
            <th className={`${head} ${TINT.earnHead} text-right`}>{sortable("margin", "Margin ₹", true)}</th>
            <th className={`${head} ${TINT.earnHead} text-right`}>%</th>
            <th className={`${head} w-14`}>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((line, i) => (
            <SheetRow
              key={line.id}
              row={i}
              line={line}
              itemTypes={itemTypes}
              products={products}
              vendors={vendors}
              designers={designers}
              locked={locked}
              currency={currency}
              paid={paidOf(line)}
              onOpenDetails={() => onOpenDetails(line)}
            />
          ))}
          {feeValue !== null ? (
            <tr className="bg-stone-50/60">
              <td colSpan={6} className="border border-line px-2 py-2 text-sm text-muted">
                Consulting fee <span className="text-xs">(edit it above)</span>
              </td>
              <td className={`${calc} ${TINT.client}`} />
              <td className={`${calc} ${TINT.client}`}>{formatCurrency(feeValue, "INR")}</td>
              {foreign ? <td className={`${calc} ${TINT.client}`}>{fmt(toClientCurrency(feeValue, currency, locked), currency)}</td> : null}
              <td className={`${calc} ${TINT.vendor}`} />
              <td className={`${calc} ${TINT.vendor}`} />
              <td className={`${calc} ${TINT.paid}`} />
              <td className={`${calc} ${TINT.earn}`}>{formatCurrency(feeValue, "INR")}</td>
              <td className={`${calc} ${TINT.earn}`} />
              <td className="border border-line" />
            </tr>
          ) : null}
          <tr>
            <td colSpan={foreign ? 15 : 14} className="border border-line p-0">
              <button
                type="button"
                onClick={addLine}
                disabled={adding}
                className="block w-full px-3 py-2.5 text-left text-sm font-semibold text-accent hover:bg-accent-soft/50 disabled:text-muted"
              >
                {adding ? "Adding…" : "+ Add line"}
              </button>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr className="bg-stone-50 font-semibold">
            <td colSpan={6} className="border border-line px-2 py-2 text-sm">
              Total · {lines.length} line{lines.length === 1 ? "" : "s"}
              {summary.unpriced > 0 ? <span className="ml-2 text-xs font-normal text-muted">({summary.unpriced} without a client price)</span> : null}
            </td>
            <td className={`${calc} ${TINT.client}`} />
            <td className={`${calc} ${TINT.client} font-semibold text-ink`}>{formatCurrency(summary.quotedInr, "INR")}</td>
            {foreign ? <td className={`${calc} ${TINT.client} font-semibold text-ink`}>{fmt(summary.quotedInCurrency, currency)}</td> : null}
            <td className={`${calc} ${TINT.vendor}`} />
            <td className={`${calc} ${TINT.vendor} font-semibold text-ink`}>{formatCurrency(summary.vendorTotal, "INR")}</td>
            <td className={`${calc} ${TINT.paid} font-semibold text-ink`}>{formatCurrency(paidTotal, "INR")}</td>
            <td className={`${calc} ${TINT.earn} font-semibold ${summary.earned < 0 ? "text-risk" : "text-ink"}`}>{formatCurrency(summary.earned, "INR")}</td>
            <td className={`${calc} ${TINT.earn} font-semibold text-ink`}>{formatPct(summary.earnedPct)}</td>
            <td className="border border-line" />
          </tr>
        </tfoot>
      </table>
      <p className="px-4 py-2 text-xs text-muted">
        Type into the white cells; grey cells are worked out for you. Tab moves right, Enter moves down. Changes save as you leave a cell. Tap a Paid cell to add or
        link payments. Use ⋯ for a line’s details, or to add a new item type, product or vendor.
      </p>
    </div>
  );
}

function SheetRow({
  row,
  line,
  itemTypes,
  products,
  vendors,
  designers,
  locked,
  currency,
  paid,
  onOpenDetails,
}: {
  row: number;
  line: PricingLine;
  itemTypes: PricingItemType[];
  products: PricingProduct[];
  vendors: Vendor[];
  designers: Designer[];
  locked: RateMap;
  currency: string;
  /** INR paid to vendors on this line */
  paid: number;
  onOpenDetails: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const saved = {
    quantity: trimNum(line.quantity),
    vendor: trimNum(line.vendor_rate),
    client: fromRate(clientRateInr(line, locked)),
    detail: line.detail ?? "",
  };
  type Field = keyof typeof saved;
  // The cell being typed in, and values saved but not yet back from the server.
  const [editing, setEditing] = useState<{ field: Field; value: string } | null>(null);
  const [pending, setPending] = useState<Partial<Record<Field, { value: string; base: string }>>>({});
  const shown = (field: Field) => {
    if (editing?.field === field) return editing.value;
    const p = pending[field];
    // Once the saved value changes (the refresh arrived), it wins.
    return p && p.base === saved[field] ? p.value : saved[field];
  };
  const draft = { quantity: shown("quantity"), vendor: shown("vendor"), client: shown("client"), detail: shown("detail") };
  // Cells not being typed in show numbers with commas, like the worked-out cells.
  const display = (field: Field) => (editing?.field === field || field === "detail" ? draft[field] : grouped(draft[field]));

  const type = itemTypes.find((t) => t.id === line.item_type_id);
  const isFlat = line.unit === "flat";
  const lump = isFlat || line.price_basis === "total";
  const foreign = currency !== "INR";

  // Live figures from what's typed, so totals update while typing.
  const qty = parseNum(draft.quantity);
  const vendorRate = parseNum(draft.vendor);
  const clientRate = draft.client.trim() === "" ? null : parseNum(draft.client);
  const f = lineFigures(
    {
      quantity: qty ?? Number(line.quantity),
      unit: line.unit,
      price_basis: line.price_basis,
      vendor_rate: vendorRate ?? Number(line.vendor_rate),
      client_rate: 0,
      client_currency: "INR",
      client_rate_inr: clientRate === null ? null : (clientRate ?? 0),
      cost_basis: line.cost_basis,
      done: line.done,
    },
    locked,
    currency,
    paid,
  );
  const actual = line.cost_basis === "actual";
  const state = payState(actual ? 0 : f.vendorTotal, paid, actual, line.done);
  const share = paidShare(state);
  const statusText = state.kind === "nothing" ? "" : state.kind === "unpaid" ? "not paid" : state.kind === "actual" ? (state.paid ? (state.done ? "✓ done" : "so far") : "not paid") : payText(state);
  const statusClass = state.kind === "over" ? "text-risk font-semibold" : state.kind === "paid" || (state.kind === "actual" && state.done) ? "text-emerald-700" : "text-stone-500";

  async function save(patch: Parameters<typeof updateRow<"pricing_lines">>[2], revert?: () => void) {
    try {
      await updateRow("pricing_lines", line.id, patch);
      router.refresh();
    } catch (err) {
      revert?.();
      toast(errorMessage(err), "error");
    }
  }

  /** Saves what's in the cell when leaving it. Reads the cell itself, so Escape (which puts the saved value back) saves nothing. */
  function commit(field: Field, raw: string) {
    const value = raw.trim();
    setEditing(null);
    if (value === saved[field]) return;
    // Numbers shown with commas count as unchanged.
    if (field !== "detail" && value !== "" && parseNum(value) !== null && parseNum(value) === parseNum(saved[field])) return;
    setPending((p) => ({ ...p, [field]: { value, base: saved[field] } }));
    const revert = () =>
      setPending((p) => {
        const next = { ...p };
        delete next[field];
        return next;
      });
    if (field === "detail") return save({ detail: value || null }, revert);
    if (field === "client") {
      if (value === "") return save({ client_rate_inr: null, client_rate: 0, client_currency: "INR" }, revert);
      const n = parseNum(value);
      if (n === null || n < 0) return (revert(), toast("Enter a client price of zero or more, or leave it empty.", "error"));
      return save({ client_rate_inr: n, client_rate: 0, client_currency: "INR" }, revert);
    }
    const n = parseNum(value);
    if (field === "quantity") {
      if (n === null || n <= 0) return (revert(), toast("Enter a quantity above zero.", "error"));
      return save({ quantity: n }, revert);
    }
    if (n === null || n < 0) return (revert(), toast("Enter a vendor price of zero or more.", "error"));
    return save({ vendor_rate: n }, revert);
  }

  function inputProps(field: Field, c: number) {
    return {
      value: display(field),
      "data-r": row,
      "data-c": c,
      "data-line": line.id,
      onFocus: (e: React.FocusEvent<HTMLInputElement>) => {
        setEditing({ field, value: draft[field] });
        e.currentTarget.select();
      },
      onChange: (e: React.ChangeEvent<HTMLInputElement>) => setEditing({ field, value: e.target.value }),
      onBlur: (e: React.FocusEvent<HTMLInputElement>) => commit(field, e.currentTarget.value),
      onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Escape") {
          // Put the saved value back, then leave the cell without saving.
          e.currentTarget.value = saved[field];
          e.currentTarget.blur();
        }
      },
    };
  }
  const selectProps = (c: number) => ({ "data-r": row, "data-c": c, "data-line": line.id });

  async function remove() {
    const ok = await confirm({
      title: "Delete this line?",
      message: "It will be removed from this project’s quote.",
      choices: [{ value: "delete", label: "Delete line", variant: "danger" }],
    });
    if (!ok) return;
    try {
      await deleteRow("pricing_lines", line.id);
      router.refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  const provider = line.vendor_id ? `v:${line.vendor_id}` : line.designer_id ? `d:${line.designer_id}` : "";
  const loss = f.margin !== null && f.margin < 0;

  return (
    <tr className="hover:bg-stone-50/50">
      <td className={`${td} min-w-[7rem]`}>
        <select
          {...selectProps(0)}
          aria-label="Vendor or designer"
          value={provider}
          onChange={(e) => {
            const v = e.target.value;
            save({ vendor_id: v.startsWith("v:") ? v.slice(2) : null, designer_id: v.startsWith("d:") ? v.slice(2) : null });
          }}
          className={`${cellSelect} ${provider ? "font-medium" : "text-stone-400 italic"}`}
        >
          <option value="">not set</option>
          {vendors.length ? (
            <optgroup label="Vendors">
              {vendors.map((v) => (
                <option key={v.id} value={`v:${v.id}`}>
                  {v.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          {designers.length ? (
            <optgroup label="Designers">
              {designers.map((d) => (
                <option key={d.id} value={`d:${d.id}`}>
                  {d.name}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </td>
      <td className={`${td} min-w-[6.5rem]`}>
        <select
          {...selectProps(1)}
          aria-label="Item"
          value={line.item_type_id}
          onChange={(e) => {
            const t = itemTypes.find((x) => x.id === e.target.value);
            if (!t) return;
            save({
              item_type_id: t.id,
              ...(t.detail === "product" ? {} : { unit: t.default_unit, product_id: null }),
              ...(t.detail === "text" ? {} : { detail: null }),
            });
          }}
          className={cellSelect}
        >
          {itemTypes.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </td>
      <td className={`${td} min-w-[6rem]`}>
        {type?.detail === "product" ? (
          <select
            {...selectProps(2)}
            aria-label="Product"
            value={line.product_id ?? ""}
            onChange={(e) => {
              const p = products.find((x) => x.id === e.target.value);
              save({ product_id: p?.id ?? null, ...(p ? { unit: p.default_unit } : {}) });
            }}
            className={`${cellSelect} ${line.product_id ? "" : "text-stone-400 italic"}`}
          >
            <option value="">choose…</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        ) : type?.detail === "text" ? (
          <input {...inputProps("detail", 2)} aria-label={detailLabel(type.name)} maxLength={120} placeholder={detailLabel(type.name).toLowerCase()} className={cellInput} />
        ) : (
          <span className="block px-2 py-2 text-stone-300">—</span>
        )}
      </td>
      <td className={`${td} min-w-[4.5rem]`}>
        {isFlat ? (
          <span className="block px-2 py-2 text-right text-stone-300">—</span>
        ) : (
          <input {...inputProps("quantity", 3)} aria-label="Quantity" inputMode="decimal" className={`${cellInput} text-right tabular-nums`} />
        )}
      </td>
      <td className={`${td} min-w-[6rem]`}>
        <select
          {...selectProps(4)}
          aria-label="Unit"
          value={line.unit}
          onChange={(e) => save({ unit: e.target.value as PricingUnit })}
          className={cellSelect}
        >
          {PRICING_UNITS.map((u) => (
            <option key={u} value={u}>
              {u === "flat" ? "flat amount" : UNIT_LABEL[u].one}
            </option>
          ))}
        </select>
      </td>
      <td className={`${td} min-w-[6.5rem]`}>
        {isFlat ? (
          <span className="block px-2 py-2 text-stone-300">—</span>
        ) : (
          <select
            {...selectProps(5)}
            aria-label="Pricing"
            value={line.price_basis}
            onChange={(e) => save({ price_basis: e.target.value as "unit" | "total" })}
            className={cellSelect}
          >
            <option value="unit">{UNIT_LABEL[line.unit].per}</option>
            <option value="total">lump sum</option>
          </select>
        )}
      </td>
      <td className={`${td} ${TINT.client} min-w-[5.25rem]`}>
        <input
          {...inputProps("client", 6)}
          aria-label={`Client price ${lump ? "(lump sum)" : UNIT_LABEL[line.unit].per} in rupees`}
          inputMode="decimal"
          placeholder="not set"
          className={`${cellInput} text-right tabular-nums`}
        />
      </td>
      <td className={`${calc} ${TINT.client}`}>{f.clientInr === null ? "" : formatCurrency(f.clientInr, "INR")}</td>
      {foreign ? <td className={`${calc} ${TINT.client}`}>{f.clientInr === null ? "" : fmt(f.clientInCurrency, currency)}</td> : null}
      <td className={`${td} ${TINT.vendor} min-w-[5.25rem]`}>
        {actual ? (
          <span className="block px-1.5 py-2 text-right text-xs text-stone-500 italic" title="Actual cost: what has been paid">
            actual
          </span>
        ) : (
          <input
            {...inputProps("vendor", 7)}
            aria-label={`Vendor price ${lump ? "(lump sum)" : UNIT_LABEL[line.unit].per} in rupees`}
            inputMode="decimal"
            className={`${cellInput} text-right tabular-nums`}
          />
        )}
      </td>
      <td className={`${calc} ${TINT.vendor}`}>{formatCurrency(f.vendorTotal, "INR")}</td>
      <td className={`${td} ${TINT.paid} min-w-[6.5rem]`}>
        <button
          type="button"
          onClick={onOpenDetails}
          className="block w-full px-1.5 py-1 text-right tabular-nums hover:bg-white/70"
          title="Payments on this line"
          aria-label={`Payments: ${formatMoney(state.paid)} paid, ${statusText}`}
        >
          <span className={`block ${state.paid ? "text-ink" : "text-stone-400"}`}>{state.paid ? formatCurrency(state.paid, "INR") : "₹0"}</span>
          <span className={`block text-[11px] leading-tight ${statusClass}`}>{statusText}</span>
          {share !== null && state.paid > 0 ? (
            <span className="mt-0.5 block h-1 overflow-hidden rounded-full bg-stone-200">
              <span className={`block h-full ${state.kind === "over" ? "bg-risk" : "bg-emerald-600"}`} style={{ width: `${Math.round(share * 100)}%` }} />
            </span>
          ) : null}
        </button>
      </td>
      <td className={`${calc} ${TINT.earn} ${loss ? "font-semibold text-risk" : ""}`}>{f.margin === null ? "–" : formatCurrency(f.margin, "INR")}</td>
      <td className={`${calc} ${TINT.earn}`}>{f.unpriced ? "" : f.soFar ? <span className="text-xs italic">so far</span> : formatPct(f.marginPct)}</td>
      <td className="border border-line px-1 text-center whitespace-nowrap">
        <button type="button" onClick={onOpenDetails} className="size-7 rounded-full text-stone-500 hover:bg-stone-100" aria-label="Open line details" title="Details">
          ⋯
        </button>
        <button type="button" onClick={remove} className="size-7 rounded-full text-stone-400 hover:bg-risk-soft hover:text-risk" aria-label="Delete line" title="Delete line">
          ×
        </button>
      </td>
    </tr>
  );
}

function sortLines(
  lines: PricingLine[],
  sort: { key: SortKey; dir: 1 | -1 },
  names: ReturnType<typeof pricingNames>,
  locked: RateMap,
  currency: string,
  paidOf: (l: PricingLine) => number,
) {
  if (sort.key === "vendor") {
    const byVendor = sortByVendor(lines, names);
    return sort.dir === 1 ? byVendor : byVendor.reverse();
  }
  const value = (l: PricingLine): number | string => {
    if (sort.key === "item") return names.typeName(l).toLowerCase();
    const f = lineFigures(l, locked, currency, paidOf(l));
    if (sort.key === "client") return f.clientInr ?? -Infinity;
    if (sort.key === "vendorTotal") return f.vendorTotal;
    return f.margin ?? -Infinity;
  };
  return [...lines].sort((a, b) => {
    const va = value(a);
    const vb = value(b);
    const cmp = typeof va === "string" ? va.localeCompare(vb as string) : (va as number) - (vb as number);
    return cmp * sort.dir || a.created_at.localeCompare(b.created_at);
  });
}

function parseNum(value: string): number | null {
  const n = Number(value.replace(/[,\s₹]/g, ""));
  return value.trim() !== "" && Number.isFinite(n) ? n : null;
}

function grouped(value: string) {
  const n = parseNum(value);
  return n === null ? value : n.toLocaleString("en-IN", { maximumFractionDigits: 3 });
}

function trimNum(n: number) {
  return String(Number(n));
}

function fromRate(rate: number | null | undefined) {
  return rate === null || rate === undefined ? "" : trimNum(rate);
}

function fmt(amount: number | null, currency: string) {
  return amount === null ? "–" : formatCurrency(amount, currency);
}
