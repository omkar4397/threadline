"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Sheet } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Field, FormError, Input, Select } from "@/components/ui/field";
import { Combobox } from "@/components/ui/combobox";
import { useConfirm } from "@/components/ui/confirm";
import { useToast } from "@/components/ui/toast";
import { deleteRow, insertRow, updateRow } from "@/lib/mutations";
import { findCategoryByName, formatMoney } from "@/lib/expenses";
import { formatShort } from "@/lib/dates";
import { allocatedByExpense, paidShare, payState, payStateLabel, type AllocationLike } from "@/lib/payments";
import { formatCurrency, type RateMap } from "@/lib/fx";
import { clientRateInr, DETAIL_LABEL, detailLabel, formatPct, lineFigures, PRICING_UNITS, UNIT_LABEL, type PricingDetail, type PricingUnit } from "@/lib/pricing";
import { errorMessage } from "@/lib/form";
import type { Designer, Expense, PricingItemType, PricingLine, PricingProduct, Vendor } from "@/lib/types";
import { ensureLockedRate } from "./rate-lock";

const NEW = "__new";

export type PricingLineSheetProps = {
  open: boolean;
  onClose: () => void;
  projectId: string;
  line?: PricingLine;
  /** The project's client currency; client prices are entered in INR and shown in this too. */
  currency: string;
  itemTypes: PricingItemType[];
  products: PricingProduct[];
  detailNames: Record<string, string[]>;
  locked: RateMap;
  latest: RateMap | null;
  vendors: Vendor[];
  designers: Designer[];
  /** The project's expenses and how they are split across quote lines. */
  expenses: Expense[];
  allocations: AllocationLike[];
  onAddPayment: (line: PricingLine) => void;
  onOpenExpense: (expense: Expense) => void;
  onLinkExpense: (line: PricingLine, expense: Expense) => void;
};

export function PricingLineSheet(props: PricingLineSheetProps) {
  return (
    <Sheet open={props.open} onClose={props.onClose} title={props.line ? "Edit pricing line" : "Add pricing line"}>
      {props.open ? <LineForm key={props.line?.id ?? "new"} {...props} /> : null}
    </Sheet>
  );
}

function num(value: string) {
  const n = Number(value.replace(/,/g, ""));
  return Number.isFinite(n) ? n : NaN;
}

function LineForm(props: PricingLineSheetProps) {
  const { onClose, projectId, line, currency, itemTypes, products, detailNames, locked, latest, vendors, designers, allocations } = props;
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();

  const [typeId, setTypeId] = useState(line?.item_type_id ?? itemTypes[0]?.id ?? NEW);
  const [newType, setNewType] = useState({ name: "", unit: "piece" as PricingUnit, detail: "none" as PricingDetail });
  const [productId, setProductId] = useState(line?.product_id ?? "");
  const [newProduct, setNewProduct] = useState({ name: "", unit: "piece" as PricingUnit });
  const [detail, setDetail] = useState(line?.detail ?? "");
  const [unit, setUnit] = useState<PricingUnit>(line?.unit ?? itemTypes[0]?.default_unit ?? "piece");
  const [quantity, setQuantity] = useState(line ? String(Number(line.quantity)) : "");
  const [vendorRate, setVendorRate] = useState(line ? String(Number(line.vendor_rate)) : "");
  // Lines entered before INR-first show their old foreign price converted to ₹.
  const startRate = line ? clientRateInr(line, { ...(latest ?? {}), ...locked }) : null;
  const [clientRate, setClientRate] = useState(startRate === null || startRate === undefined ? "" : String(startRate));
  const [basis, setBasis] = useState<"unit" | "total">(line?.price_basis ?? "unit");
  const [provider, setProvider] = useState(line?.vendor_id ? `v:${line.vendor_id}` : line?.designer_id ? `d:${line.designer_id}` : "");
  const [costBasis, setCostBasis] = useState<"agreed" | "actual">(line?.cost_basis ?? itemTypes[0]?.cost_basis ?? "agreed");
  const [done, setDone] = useState(line?.done ?? false);
  const actual = costBasis === "actual";
  const paidSoFar = line ? allocations.filter((a) => a.pricing_line_id === line.id).reduce((sum, a) => sum + Math.round(Number(a.amount) * 100), 0) / 100 : 0;
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const type = itemTypes.find((t) => t.id === typeId);
  const detailKind: PricingDetail = typeId === NEW ? newType.detail : (type?.detail ?? "none");
  const isFlat = unit === "flat";
  // Lump sum: the prices are totals for the whole quantity (e.g. 3 designs for one amount).
  const lumpSum = !isFlat && basis === "total";

  function chooseType(id: string) {
    setTypeId(id);
    const t = itemTypes.find((x) => x.id === id);
    if (t && t.detail !== "product") setUnit(t.default_unit);
    // New lines follow the item type: courier lines are usually paid at actual cost.
    if (t && !line) setCostBasis(t.cost_basis);
    if (id === NEW) setUnit(newType.unit);
  }

  function chooseProduct(id: string) {
    setProductId(id);
    const p = products.find((x) => x.id === id);
    if (p) setUnit(p.default_unit);
    if (id === NEW) setUnit(newProduct.unit);
  }

  const qty = isFlat ? 1 : num(quantity);
  const vRate = actual ? 0 : num(vendorRate || "0");
  const clientEmpty = clientRate.trim() === "";
  const cRate = clientEmpty ? null : num(clientRate);
  const rates: RateMap = { ...(latest ?? {}), ...locked };
  const valid = qty > 0 && vRate >= 0 && (cRate === null || cRate >= 0);
  const preview = valid
    ? lineFigures(
        { quantity: qty, unit, vendor_rate: vRate, client_rate: 0, client_currency: "INR", client_rate_inr: cRate, price_basis: lumpSum ? "total" : "unit", cost_basis: costBasis, done },
        rates,
        currency,
        paidSoFar,
      )
    : null;
  const unitWord = isFlat ? "" : lumpSum ? `, lump sum for all ${UNIT_LABEL[unit].many}` : ` ${UNIT_LABEL[unit].per}`;

  async function resolveType() {
    if (typeId !== NEW) return typeId;
    const name = newType.name.trim().replace(/\s+/g, " ");
    if (!name) throw new Error("Type a name for the new item type.");
    const existing = findCategoryByName(itemTypes, name);
    if (existing) return existing.id;
    return insertRow("pricing_item_types", { name, default_unit: newType.unit, detail: newType.detail });
  }

  async function resolveProduct() {
    if (detailKind !== "product") return null;
    if (productId !== NEW) {
      if (!productId) throw new Error("Choose a product.");
      return productId;
    }
    const name = newProduct.name.trim().replace(/\s+/g, " ");
    if (!name) throw new Error("Type a name for the new product.");
    const existing = findCategoryByName(products, name);
    if (existing) return existing.id;
    return insertRow("pricing_products", { name, default_unit: newProduct.unit });
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return setError("Enter a quantity above zero and prices of zero or more.");
    setPending(true);
    setError(null);
    try {
      // Lock today's rate for the client currency the first time it's needed.
      if (currency !== "INR" && !locked[currency] && latest?.[currency]) await ensureLockedRate({ projectId, currency, locked, latest });
      const values = {
        project_id: projectId,
        item_type_id: await resolveType(),
        product_id: await resolveProduct(),
        detail: detailKind === "text" ? detail.trim() || null : null,
        quantity: qty,
        unit,
        price_basis: lumpSum ? ("total" as const) : ("unit" as const),
        vendor_rate: actual ? Number(line?.vendor_rate ?? 0) : vRate,
        cost_basis: costBasis,
        done: actual && done,
        client_rate_inr: cRate,
        // Clears any price entered the old way, in a foreign currency.
        client_rate: 0,
        client_currency: "INR",
        vendor_id: provider.startsWith("v:") ? provider.slice(2) : null,
        designer_id: provider.startsWith("d:") ? provider.slice(2) : null,
      };
      if (line) await updateRow("pricing_lines", line.id, values);
      else await insertRow("pricing_lines", values);
      toast(line ? "Line saved" : "Line added");
      router.refresh();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  async function remove() {
    if (!line) return;
    const ok = await confirm({
      title: "Delete this line?",
      message: paidSoFar > 0
        ? `It will be removed from this project’s pricing. The ${formatMoney(paidSoFar)} paid on it stays in Expenses, no longer linked to a quote line.`
        : "It will be removed from this project’s pricing.",
      choices: [{ value: "delete", label: "Delete line", variant: "danger" }],
    });
    if (!ok) return;
    try {
      await deleteRow("pricing_lines", line.id);
      toast("Line deleted");
      router.refresh();
      onClose();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {line ? <LinePayments {...props} line={line} actual={actual} done={done} paidSoFar={paidSoFar} agreed={preview?.vendorTotal ?? 0} /> : null}
      <Field label="Item">
        <Select value={typeId} onChange={(e) => chooseType(e.target.value)}>
          {itemTypes.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
          <option value={NEW}>+ New item type…</option>
        </Select>
      </Field>
      {typeId === NEW ? (
        <div className="space-y-3 rounded-3xl bg-stone-50 p-4">
          <Field label="New item type" hint="Added to your list for next time.">
            <Input value={newType.name} onChange={(e) => setNewType((t) => ({ ...t, name: e.target.value }))} maxLength={60} placeholder="e.g. Trims, Packaging, Embroidery" required />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Usual unit">
              <Select
                value={newType.unit}
                onChange={(e) => {
                  const u = e.target.value as PricingUnit;
                  setNewType((t) => ({ ...t, unit: u }));
                  setUnit(u);
                }}
              >
                {PRICING_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {UNIT_LABEL[u].per}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Extra detail">
              <Select value={newType.detail} onChange={(e) => setNewType((t) => ({ ...t, detail: e.target.value as PricingDetail }))}>
                {(["none", "text", "product"] as const).map((d) => (
                  <option key={d} value={d}>
                    {DETAIL_LABEL[d]}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        </div>
      ) : null}

      {detailKind === "text" ? (
        <Field label={detailLabel(typeId === NEW ? newType.name : type?.name)} hint="Free text. Names you’ve used before are suggested.">
          <Combobox
            value={detail}
            onChange={setDetail}
            options={detailNames[typeId] ?? []}
            maxLength={120}
            placeholder={detailLabel(typeId === NEW ? newType.name : type?.name) === "Print name" ? "e.g. Floral vine, Paisley" : "e.g. Silk georgette, Velvet"}
          />
        </Field>
      ) : null}

      {detailKind === "product" ? (
        <>
          <Field label="Product">
            <Select value={productId} onChange={(e) => chooseProduct(e.target.value)} required>
              <option value="" disabled>
                Choose a product
              </option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {UNIT_LABEL[p.default_unit].per}
                </option>
              ))}
              <option value={NEW}>+ New product…</option>
            </Select>
          </Field>
          {productId === NEW ? (
            <div className="grid grid-cols-[minmax(0,1fr)_9rem] gap-3 rounded-3xl bg-stone-50 p-4">
              <Field label="New product" hint="Added to your list for next time.">
                <Input value={newProduct.name} onChange={(e) => setNewProduct((p) => ({ ...p, name: e.target.value }))} maxLength={60} placeholder="e.g. T-shirt" required />
              </Field>
              <Field label="Usual unit">
                <Select
                  value={newProduct.unit}
                  onChange={(e) => {
                    const u = e.target.value as PricingUnit;
                    setNewProduct((p) => ({ ...p, unit: u }));
                    setUnit(u);
                  }}
                >
                  {PRICING_UNITS.filter((u) => u !== "flat").map((u) => (
                    <option key={u} value={u}>
                      {UNIT_LABEL[u].one}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          ) : null}
        </>
      ) : null}

      <div className="grid grid-cols-2 gap-3">
        <Field label="Unit" hint="Change it for this line if needed.">
          <Select value={unit} onChange={(e) => setUnit(e.target.value as PricingUnit)}>
            {PRICING_UNITS.map((u) => (
              <option key={u} value={u}>
                {u === "flat" ? "Flat amount" : UNIT_LABEL[u].per}
              </option>
            ))}
          </Select>
        </Field>
        {isFlat ? null : (
          <Field label={`Quantity (${UNIT_LABEL[unit].many})`}>
            <Input inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} placeholder="0" required />
          </Field>
        )}
      </div>

      {isFlat ? null : (
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Pricing</legend>
          <div className="grid grid-cols-2 gap-1 rounded-full bg-accent-soft/70 p-1">
            {(["unit", "total"] as const).map((b) => (
              <button
                key={b}
                type="button"
                aria-pressed={basis === b}
                onClick={() => setBasis(b)}
                className={`min-h-10 rounded-full px-2 text-sm ${basis === b ? "bg-surface font-semibold shadow-soft" : "text-stone-500"}`}
              >
                {b === "unit" ? `Price ${UNIT_LABEL[unit].per}` : "Lump sum"}
              </button>
            ))}
          </div>
          {lumpSum ? <p className="mt-1 text-xs text-muted">Enter one total for the client and one for the vendor or designer, covering all {UNIT_LABEL[unit].many}.</p> : null}
        </fieldset>
      )}

      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Vendor cost</legend>
        <div className="grid grid-cols-2 gap-1 rounded-full bg-accent-soft/70 p-1">
          {(["agreed", "actual"] as const).map((b) => (
            <button
              key={b}
              type="button"
              aria-pressed={costBasis === b}
              onClick={() => setCostBasis(b)}
              className={`min-h-10 rounded-full px-2 text-sm ${costBasis === b ? "bg-surface font-semibold shadow-soft" : "text-stone-500"}`}
            >
              {b === "agreed" ? "Agreed price" : "Actual cost"}
            </button>
          ))}
        </div>
        <p className="mt-1 text-xs text-muted">
          {actual
            ? "For courier and similar: the cost is whatever you pay, to any number of shippers. You earn the client price minus what’s been paid."
            : "A price agreed with the vendor or designer. Payments are checked against it."}
        </p>
      </fieldset>

      {actual ? (
        <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl bg-stone-50 px-4 text-sm">
          <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} className="size-4 accent-accent" />
          <span>
            All paid, no more payments expected
            <span className="block text-xs text-muted">Until then its earning shows as “so far”.</span>
          </span>
        </label>
      ) : (
        <Field label={`Vendor price${unitWord} (₹)`} hint="What the vendor, designer or shipper agreed with you.">
          <Input inputMode="decimal" value={vendorRate} onChange={(e) => setVendorRate(e.target.value)} placeholder="0" required />
        </Field>
      )}

      <Field
        label={`Client price${unitWord} (₹)`}
        hint={
          preview?.clientInr !== null && preview?.clientInr !== undefined && currency !== "INR"
            ? preview.clientInCurrency !== null
              ? `Client total ≈ ${formatCurrency(preview.clientInCurrency, currency)} at this project’s rate.`
              : `No ${currency} rate yet; set it under Locked rates.`
            : "What you’ll charge the client. Leave it empty if you haven’t decided yet."
        }
      >
        <Input inputMode="decimal" value={clientRate} onChange={(e) => setClientRate(e.target.value)} placeholder="not set" />
      </Field>

      <Field label="Vendor or designer (optional)">
        <Select value={provider} onChange={(e) => setProvider(e.target.value)}>
          <option value="">Not specified</option>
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
        </Select>
      </Field>

      {preview ? (
        <dl className="grid grid-cols-3 gap-2 rounded-3xl bg-accent-soft/60 p-4 text-sm">
          <div>
            <dt className="text-xs text-muted">{actual ? "Paid so far" : "Vendor total"}</dt>
            <dd className="font-semibold tabular-nums">{formatCurrency(preview.vendorTotal, "INR")}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted">Client total</dt>
            <dd className="font-semibold tabular-nums">{preview.clientInr === null ? "not set" : formatCurrency(preview.clientInr, "INR")}</dd>
            {currency !== "INR" && preview.clientInCurrency !== null ? <dd className="text-xs text-muted">≈ {formatCurrency(preview.clientInCurrency, currency)}</dd> : null}
          </div>
          <div>
            <dt className="text-xs text-muted">Your margin</dt>
            <dd className={`font-semibold tabular-nums ${preview.margin !== null && preview.margin < 0 ? "text-risk" : ""}`}>
              {preview.margin === null ? "–" : formatCurrency(preview.margin, "INR")}
            </dd>
            <dd className="text-xs text-muted">{preview.soFar && preview.margin !== null ? "so far" : formatPct(preview.marginPct)}</dd>
          </div>
        </dl>
      ) : null}

      <FormError message={error} />
      <Button type="submit" variant="primary" className="w-full" disabled={pending || !valid}>
        {pending ? "Saving…" : line ? "Save line" : "Add line"}
      </Button>
      {line ? (
        <button type="button" onClick={remove} className="min-h-11 w-full text-sm font-medium text-risk hover:underline">
          Delete line
        </button>
      ) : null}
    </form>
  );
}

/** Payments on an existing line: paid / left, each payment, and ways to add one. */
function LinePayments({
  line,
  actual,
  done,
  paidSoFar,
  agreed,
  expenses,
  allocations,
  vendors,
  designers,
  onClose,
  onAddPayment,
  onOpenExpense,
  onLinkExpense,
}: PricingLineSheetProps & { line: PricingLine; actual: boolean; done: boolean; paidSoFar: number; agreed: number }) {
  const state = payState(agreed, paidSoFar, actual, done);
  const share = paidShare(state);
  const mine = allocations.filter((a) => a.pricing_line_id === line.id);
  const onLines = allocatedByExpense(allocations);
  const payeeOf = (e: Expense) => vendors.find((v) => v.id === e.vendor_id)?.name ?? designers.find((d) => d.id === e.designer_id)?.name;
  const sameVendor = (e: Expense) => (line.vendor_id && e.vendor_id === line.vendor_id) || (line.designer_id && e.designer_id === line.designer_id);
  // Expenses with some amount not yet on a quote line, and not already on this one.
  const linkable = expenses
    .filter((e) => !mine.some((a) => a.expense_id === e.id) && Number(e.amount) - (onLines[e.id] ?? 0) > 0.004)
    .sort((a, b) => Number(Boolean(sameVendor(b))) - Number(Boolean(sameVendor(a))) || b.spent_on.localeCompare(a.spent_on));

  return (
    <section className="rounded-3xl bg-stone-50 p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold">Payments</h3>
        <span className={`text-sm font-semibold ${state.kind === "over" ? "text-risk" : state.kind === "paid" ? "text-emerald-700" : "text-muted"}`}>
          {state.kind === "actual" ? (state.paid ? `${formatMoney(state.paid)} paid${done ? " · done" : " so far"}` : "nothing paid yet") : state.kind === "nothing" ? "" : payStateLabel(state)}
        </span>
      </div>
      {share !== null ? (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-stone-200" aria-hidden>
          <div className={`h-full rounded-full ${state.kind === "over" ? "bg-risk" : "bg-emerald-600"}`} style={{ width: `${Math.round(share * 100)}%` }} />
        </div>
      ) : null}
      {state.kind !== "actual" && state.kind !== "nothing" ? (
        <p className="mt-1 text-xs text-muted tabular-nums">
          {formatMoney(state.paid)} paid of {formatMoney(agreed)} agreed
        </p>
      ) : null}
      {mine.length > 0 ? (
        <ul className="mt-2 divide-y divide-line">
          {mine.map((a) => {
            const e = expenses.find((x) => x.id === a.expense_id);
            if (!e) return null;
            const split = Number(e.amount) !== Number(a.amount);
            return (
              <li key={a.expense_id}>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenExpense(e);
                  }}
                  className="flex w-full items-center justify-between gap-2 py-2 text-left text-sm hover:text-accent"
                >
                  <span className="min-w-0">
                    <span className="block truncate">
                      {formatShort(e.spent_on)} · {payeeOf(e) ?? "no payee"}
                    </span>
                    <span className="block truncate text-xs text-muted">
                      {e.paid_from ? `from ${e.paid_from}` : "account not set"}
                      {split ? ` · part of ${formatMoney(Number(e.amount))}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 font-semibold tabular-nums">{formatMoney(Number(a.amount))}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          onClick={() => {
            onClose();
            onAddPayment(line);
          }}
        >
          + Add payment
        </Button>
        {linkable.length > 0 ? (
          <Select
            aria-label="Link an existing expense"
            value=""
            onChange={(ev) => {
              const e = linkable.find((x) => x.id === ev.target.value);
              if (!e) return;
              onClose();
              onLinkExpense(line, e);
            }}
            className="min-h-11 w-auto! min-w-0 flex-1 text-sm"
          >
            <option value="">Link an existing expense…</option>
            {linkable.map((e) => (
              <option key={e.id} value={e.id}>
                {formatShort(e.spent_on)} · {payeeOf(e) ?? "no payee"} · {formatMoney(Number(e.amount) - (onLines[e.id] ?? 0))}
                {onLines[e.id] ? " not on the quote" : ""}
              </option>
            ))}
          </Select>
        ) : null}
      </div>
    </section>
  );
}
