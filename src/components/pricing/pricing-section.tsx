"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Card } from "@/components/ui/misc";
import { useConfirm } from "@/components/ui/confirm";
import { useToast } from "@/components/ui/toast";
import { createClient } from "@/lib/supabase/client";
import { updateRow } from "@/lib/mutations";
import { describeRate, formatCurrency, type RateMap } from "@/lib/fx";
import { feeInr, foreignCurrencies, formatPct, formatQuantity, lineFigures, pricingSummary, toClientCurrency, UNIT_LABEL } from "@/lib/pricing";
import { formatShort } from "@/lib/dates";
import { formatMoney } from "@/lib/expenses";
import { payState, payStateLabel, type PayState } from "@/lib/payments";
import { errorMessage } from "@/lib/form";
import { buildXlsx, fileName } from "@/lib/xlsx";
import { quoteSheet } from "@/lib/quote-export";
import type { Designer, PricingItemType, PricingLine, PricingProduct, Project, ProjectFxRate, Vendor } from "@/lib/types";
import { Converter, FeeSheet, RateSheet } from "./pricing-extras";
import { CurrencySelect } from "./currency-select";
import { ensureLockedRate } from "./rate-lock";

export type LatestRatesProp = { rates: RateMap; fetchedAt: string; stale: boolean } | null;

/** INR paid on each quote line, by line id. */
export type PaidMap = Record<string, number>;

/** Totals for a project's quote, with the rates locked on it and what has been paid on each line. */
export function projectPricing(project: Project, lines: PricingLine[], lockedRates: ProjectFxRate[], paid: PaidMap = {}) {
  const locked: RateMap = Object.fromEntries(lockedRates.map((r) => [r.currency, Number(r.inr_per_unit)]));
  const currency = project.client_currency;
  const fee = { amount: project.consulting_fee === null ? null : Number(project.consulting_fee), currency: project.consulting_fee_currency };
  const paidOf = (l: PricingLine) => paid[l.id] ?? 0;
  const summary = pricingSummary(lines, fee, locked, currency, paidOf);
  const needed = foreignCurrencies(lines, fee, currency);
  const states: Record<string, PayState> = {};
  const payments = { paid: 0, left: 0, over: 0, overLines: 0 };
  for (const l of lines) {
    const st = payState(lineFigures(l, locked, currency).vendorTotal, paidOf(l), l.cost_basis === "actual", l.done);
    states[l.id] = st;
    payments.paid += Math.round(st.paid * 100);
    payments.left += Math.round(st.left * 100);
    payments.over += Math.round(st.over * 100);
    if (st.kind === "over") payments.overLines += 1;
  }
  payments.paid /= 100;
  payments.left /= 100;
  payments.over /= 100;
  /** The agreed vendor total of a line, in INR (0 for actual-cost lines) */
  const agreedOf = (l: PricingLine) => (l.cost_basis === "actual" ? 0 : lineFigures(l, locked, currency).vendorTotal);
  return { locked, currency, fee, summary, needed, states, payments, paidOf, agreedOf };
}

/** "✓ paid", "₹2,500 left", "₹500 over", "₹3,000 so far". */
export function payText(state: PayState) {
  return state.kind === "actual" ? `${formatMoney(state.paid)} ${payStateLabel(state) === "so far" ? "paid so far" : payStateLabel(state)}` : payStateLabel(state);
}

/** How a pricing line is named: vendor first, then the fabric or product; the item type goes below. */
export function pricingNames(itemTypes: PricingItemType[], products: PricingProduct[], vendors: Vendor[], designers: Designer[]) {
  const typeName = (l: PricingLine) => itemTypes.find((t) => t.id === l.item_type_id)?.name ?? "Item";
  const provider = (l: PricingLine) => vendors.find((v) => v.id === l.vendor_id)?.name ?? designers.find((d) => d.id === l.designer_id)?.name;
  const detail = (l: PricingLine) => (l.product_id ? products.find((p) => p.id === l.product_id)?.name : undefined) ?? l.detail ?? undefined;
  const title = (l: PricingLine) => [provider(l), detail(l)].filter(Boolean).join(" · ") || typeName(l);
  return { typeName, provider, detail, title };
}

/** Grouped by vendor or designer name (lines without one last), then fabric or product, then when added. */
export function sortByVendor(lines: PricingLine[], names: ReturnType<typeof pricingNames>) {
  return [...lines].sort((a, b) => {
    const pa = names.provider(a);
    const pb = names.provider(b);
    if (pa && !pb) return -1;
    if (!pa && pb) return 1;
    return (
      (pa ?? "").localeCompare(pb ?? "", undefined, { sensitivity: "base" }) ||
      (names.detail(a) ?? "").localeCompare(names.detail(b) ?? "", undefined, { sensitivity: "base" }) ||
      a.created_at.localeCompare(b.created_at)
    );
  });
}

/** "₹806" or "₹806 ≈ SAR 32" */
export function inrWithCurrency(inr: number, currency: string, rates: RateMap) {
  const c = currency === "INR" ? null : toClientCurrency(inr, currency, rates);
  return c === null ? formatCurrency(inr, "INR") : `${formatCurrency(inr, "INR")} ≈ ${formatCurrency(c, currency)}`;
}

/** Client currency, vendor total, margin, consulting fee, rates and the converter. */
export function PricingTools({
  project,
  lines,
  lockedRates,
  latest,
  paid,
}: {
  project: Project;
  lines: PricingLine[];
  lockedRates: ProjectFxRate[];
  latest: LatestRatesProp;
  paid: PaidMap;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [feeOpen, setFeeOpen] = useState(false);
  const [rateCurrency, setRateCurrency] = useState<string | null>(null);
  const [showConverter, setShowConverter] = useState(false);

  const { locked, currency, summary, needed } = projectPricing(project, lines, lockedRates, paid);
  const latestRates = latest?.rates ?? null;
  const chips = locked.USD && currency !== "USD" && !needed.includes("USD") ? [...needed, "USD"] : needed;

  async function changeCurrency(next: string) {
    try {
      if (next !== "INR" && !locked[next] && !latestRates?.[next]) {
        // No rate to lock: save the currency and ask for a rate by hand.
        await updateRow("projects", project.id, { client_currency: next });
        setRateCurrency(next);
      } else {
        await ensureLockedRate({ projectId: project.id, currency: next, locked, latest: latestRates });
        await updateRow("projects", project.id, { client_currency: next });
      }
      toast(`Client pays in ${next}`);
      router.refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function updateAllRates() {
    if (!latestRates) return;
    const usable = chips.filter((c) => latestRates[c]);
    const ok = await confirm({
      title: "Update to today’s rates?",
      message: (
        <>
          {usable.map((c) => describeRate(c, latestRates[c])).join(" · ")}. The {currency === "INR" ? "converted" : currency} amounts on this quote will change; your ₹ prices and
          what you earn stay the same{lockedRates.some((r) => r.manual) ? ". Rates you entered by hand are replaced" : ""}.
        </>
      ),
      choices: [{ value: "update", label: "Update rates", variant: "primary" }],
    });
    if (!ok) return;
    try {
      const now = new Date().toISOString();
      const { error } = await createClient()
        .from("project_fx_rates")
        .upsert(usable.map((c) => ({ project_id: project.id, currency: c, inr_per_unit: latestRates[c], manual: false, locked_at: now })));
      if (error) throw error;
      toast("Rates updated");
      router.refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  return (
    <div className="mb-3 space-y-3">
      <Card className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-sm">
        <div>
          <p className="text-xs text-muted">Client pays in</p>
          <CurrencySelect value={currency} onChange={changeCurrency} rates={latestRates} ariaLabel="Client pays in" className="mt-0.5 min-h-9 w-36 py-1 text-sm" />
        </div>
        <Stat label="Vendor total">{formatCurrency(summary.vendorTotal, "INR")}</Stat>
        <Stat label="Margin on services" negative={summary.serviceMargin < 0}>
          {formatCurrency(summary.serviceMargin, "INR")}
          <span className="ml-1 text-xs font-normal text-muted">{formatPct(summary.servicePct)}</span>
        </Stat>
        <Stat label="Consulting fee">
          {summary.fee !== null ? inrWithCurrency(summary.fee, currency, locked) : <span className="font-normal text-muted">none</span>}
          <button type="button" onClick={() => setFeeOpen(true)} className="ml-2 min-h-9 text-xs font-semibold text-accent hover:underline">
            {summary.fee !== null ? "Edit" : "Add"}
          </button>
        </Stat>
        <button
          type="button"
          onClick={() => setShowConverter((v) => !v)}
          aria-expanded={showConverter}
          className="ml-auto min-h-9 text-xs font-semibold text-accent hover:underline"
        >
          {showConverter ? "Hide converter" : "Currency converter"}
        </button>
      </Card>

      {showConverter ? (
        <Card className="px-4 py-4">
          <Converter latest={latestRates} fetchedAt={latest?.fetchedAt ?? null} stale={latest?.stale ?? false} />
        </Card>
      ) : null}

      {chips.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Locked rates:</span>
          {chips.map((c) => {
            const row = lockedRates.find((r) => r.currency === c);
            return (
              <button
                key={c}
                type="button"
                onClick={() => setRateCurrency(c)}
                className={`min-h-9 rounded-full px-3 text-xs font-semibold shadow-soft hover:bg-stone-50 ${locked[c] ? "bg-surface" : "bg-risk-soft text-risk"}`}
                title="Edit rate"
              >
                {locked[c] && row ? `${describeRate(c, locked[c])} · ${formatShort(row.locked_at.slice(0, 10))}${row.manual ? " · your rate" : ""}` : `${c}: no rate, tap to set`}
              </button>
            );
          })}
          {latestRates && chips.some((c) => latestRates[c] && latestRates[c] !== locked[c]) ? (
            <button type="button" onClick={updateAllRates} className="min-h-9 px-2 text-xs font-semibold text-accent hover:underline">
              Update to today’s rates
            </button>
          ) : null}
        </div>
      ) : null}
      {summary.missingRates.length > 0 ? (
        <p className="rounded-2xl bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          No rate for {summary.missingRates.join(", ")} yet, so those amounts can’t be shown. Tap the rate above to set one.
        </p>
      ) : null}

      <FeeSheet open={feeOpen} onClose={() => setFeeOpen(false)} project={project} locked={locked} latest={latestRates} />
      <RateSheet currency={rateCurrency} onClose={() => setRateCurrency(null)} projectId={project.id} locked={locked} latest={latestRates} />
    </div>
  );
}

/** The pricing list (cards on phones, a table on wider screens), sorted by vendor. */
export function PricingLinesTable({
  lines,
  locked,
  currency,
  names,
  paid,
  onOpen,
}: {
  lines: PricingLine[];
  locked: RateMap;
  currency: string;
  names: ReturnType<typeof pricingNames>;
  paid: PaidMap;
  onOpen: (line: PricingLine) => void;
}) {
  const foreign = currency !== "INR";
  return (
    <Card>
      <div className="hidden grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.5fr)_minmax(0,1.2fr)] gap-3 border-b border-line px-4 py-2 text-xs text-muted md:grid">
        <span>Item</span>
        <span>Quantity</span>
        <span className="text-right">Vendor price</span>
        <span className="text-right">Client price</span>
        <span className="text-right">Margin</span>
      </div>
      <ul>
        {sortByVendor(lines, names).map((l) => {
          const f = lineFigures(l, locked, currency, paid[l.id] ?? 0);
          const actual = l.cost_basis === "actual";
          const st = payState(actual ? 0 : f.vendorTotal, paid[l.id] ?? 0, actual, l.done);
          const stText = actual ? payText(st) : st.kind === "nothing" ? "" : st.kind === "unpaid" ? "not paid yet" : payText(st);
          const stClass = st.kind === "over" ? "text-risk" : st.kind === "paid" || (st.kind === "actual" && st.done) ? "text-emerald-700" : "text-muted";
          const provider = names.provider(l);
          const lumpSum = l.unit !== "flat" && l.price_basis === "total";
          const per = l.unit === "flat" ? "" : lumpSum ? " lump sum" : ` / ${UNIT_LABEL[l.unit].one}`;
          // Lump sums and flat amounts are already totals, so the total line would repeat them.
          const showTotal = l.unit !== "flat" && !lumpSum;
          const rateInr = f.clientInr === null ? null : f.clientInr / (l.unit === "flat" || lumpSum ? 1 : Number(l.quantity));
          return (
            <li key={l.id} className="border-b border-line last:border-0">
              <button
                type="button"
                onClick={() => onOpen(l)}
                className="grid w-full grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-stone-50 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.5fr)_minmax(0,1.2fr)] md:items-center"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{names.title(l)}</span>
                  <span className="block truncate text-xs text-muted">
                    {names.typeName(l)}
                    {provider ? "" : " · no vendor set"}
                  </span>
                  <span className="block text-xs text-muted md:hidden">{formatQuantity(Number(l.quantity), l.unit)}</span>
                </span>
                <span className="hidden text-sm md:block">{formatQuantity(Number(l.quantity), l.unit)}</span>
                <span className="hidden text-right text-sm tabular-nums md:block">
                  {actual ? (
                    <span className="text-muted">actual cost</span>
                  ) : (
                    <>
                      {formatCurrency(Number(l.vendor_rate), "INR")}
                      {per}
                      {showTotal ? <span className="block text-xs text-muted">{formatCurrency(f.vendorTotal, "INR")}</span> : null}
                    </>
                  )}
                  {stText ? <span className={`block text-xs ${stClass}`}>{stText}</span> : null}
                </span>
                <span className="hidden text-right text-sm tabular-nums md:block">
                  {rateInr === null ? (
                    <span className="text-muted italic">not set</span>
                  ) : (
                    <>
                      {formatCurrency(Math.round(rateInr * 100) / 100, "INR")}
                      {per}
                      {showTotal || foreign ? (
                        <span className="block text-xs text-muted">
                          {showTotal ? formatCurrency(f.clientInr!, "INR") : ""}
                          {foreign && f.clientInCurrency !== null ? ` ≈ ${formatCurrency(f.clientInCurrency, currency)}` : ""}
                        </span>
                      ) : null}
                    </>
                  )}
                </span>
                <span className={`row-span-2 self-center text-right text-sm font-semibold tabular-nums md:row-span-1 ${f.margin !== null && f.margin < 0 ? "text-risk" : ""}`}>
                  {f.margin === null ? <span className="font-normal text-muted">–</span> : formatCurrency(f.margin, "INR")}
                  <span className="block text-xs font-normal text-muted">{f.unpriced ? "client price not set" : f.soFar ? "so far" : formatPct(f.marginPct)}</span>
                </span>
                <span className="text-xs text-muted tabular-nums md:hidden">
                  {actual ? "Actual cost" : `Vendor ${formatCurrency(f.vendorTotal, "INR")}`} · Client{" "}
                  {f.clientInr === null ? "not set" : inrWithCurrency(f.clientInr, currency, locked)}
                  {stText ? <span className={`block ${stClass}`}>{stText}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** Totals under the quote: quoted in ₹ and the client currency, "Show in USD", and the Excel download. */
export function QuoteTotals({
  project,
  lines,
  lockedRates,
  latest,
  names,
  paid,
}: {
  project: Project;
  lines: PricingLine[];
  lockedRates: ProjectFxRate[];
  latest: LatestRatesProp;
  names: ReturnType<typeof pricingNames>;
  paid: PaidMap;
}) {
  const router = useRouter();
  const toast = useToast();
  const [showUsd, setShowUsd] = useState(false);
  const [rateFor, setRateFor] = useState<string | null>(null);
  const { locked, currency, summary, states, payments } = projectPricing(project, lines, lockedRates, paid);
  const latestRates = latest?.rates ?? null;
  const usd = locked.USD ? Math.round(summary.quotedInr / locked.USD) : null;
  const usdRow = lockedRates.find((r) => r.currency === "USD");

  async function toggleUsd() {
    if (showUsd) return setShowUsd(false);
    if (!locked.USD) {
      if (!latestRates?.USD) return setRateFor("USD");
      try {
        await ensureLockedRate({ projectId: project.id, currency: "USD", locked, latest: latestRates });
        router.refresh();
      } catch (err) {
        return toast(errorMessage(err), "error");
      }
    }
    setShowUsd(true);
  }

  function download() {
    const fee = feeInr({ amount: project.consulting_fee === null ? null : Number(project.consulting_fee), currency: project.consulting_fee_currency }, locked) ?? null;
    const exportLines = sortByVendor(lines, names).map((l) => {
      const f = lineFigures(l, locked, currency, paid[l.id] ?? 0);
      const st = states[l.id];
      const lump = l.unit === "flat" || l.price_basis === "total";
      return {
        vendor: names.provider(l) ?? "",
        item: names.typeName(l),
        detail: names.detail(l) ?? "",
        quantity: formatQuantity(Number(l.quantity), l.unit),
        pricing: l.unit === "flat" ? "flat amount" : lump ? "lump sum" : UNIT_LABEL[l.unit].per,
        vendorRate: l.cost_basis === "actual" ? null : Number(l.vendor_rate),
        paid: st?.paid ?? 0,
        payStatus: !st || st.kind === "nothing" ? "" : st.kind === "unpaid" ? `${formatMoney(st.left)} to pay` : payText(st),
        vendorTotal: f.vendorTotal,
        clientRate: f.clientInr === null ? null : Math.round((f.clientInr / (lump ? 1 : Number(l.quantity))) * 100) / 100,
        clientTotal: f.clientInr,
        clientInCurrency: f.clientInCurrency,
        margin: f.margin,
        marginPct: f.marginPct,
      };
    });
    const notes = [
      `${project.name} · quote exported ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}`,
      ...Object.keys(locked)
        .filter((c) => c === currency || c === "USD")
        .map((c) => `Rate used: ${describeRate(c, locked[c])}`),
      ...(usd !== null && currency !== "USD" ? [`Total quoted ≈ USD ${usd.toLocaleString("en-IN")}`] : []),
      ...(summary.openActual ? [`${summary.openActual} actual-cost line${summary.openActual === 1 ? " is" : "s are"} still being paid; ${summary.openActual === 1 ? "its" : "their"} earnings are so far.`] : []),
      ...(summary.unpriced ? [`${summary.unpriced} line${summary.unpriced === 1 ? " has" : "s have"} no client price yet and ${summary.unpriced === 1 ? "is" : "are"} left out of the totals.`] : []),
    ];
    const bytes = buildXlsx(
      quoteSheet({
        title: project.name,
        currency,
        lines: exportLines,
        totals: {
          vendorTotal: summary.vendorTotal,
          paid: payments.paid,
          fee,
          feeInCurrency: fee === null ? null : toClientCurrency(fee, currency, locked),
          quotedInr: summary.quotedInr,
          quotedInCurrency: summary.quotedInCurrency,
          serviceMargin: summary.serviceMargin,
          earned: summary.earned,
          earnedPct: summary.earnedPct,
        },
        notes,
      }),
    );
    const blob = new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName(`${project.name} quote`, "xlsx");
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-3xl bg-surface px-4 py-3 text-sm shadow-soft">
      <span>
        <span className="text-muted">Total quoted </span>
        <b className="tabular-nums">{formatCurrency(summary.quotedInr, "INR")}</b>
        {currency !== "INR" && summary.quotedInCurrency !== null ? <b className="tabular-nums"> · {formatCurrency(summary.quotedInCurrency, currency)}</b> : null}
        {showUsd && usd !== null && currency !== "USD" ? (
          <span className="tabular-nums">
            {" "}
            · <b>≈ {formatCurrency(usd, "USD")}</b>
            <span className="text-xs text-muted"> ({describeRate("USD", locked.USD)}{usdRow ? ` · ${formatShort(usdRow.locked_at.slice(0, 10))}` : ""})</span>
          </span>
        ) : null}
      </span>
      <span>
        <span className="text-muted">You earn </span>
        <b className={`tabular-nums ${summary.earned < 0 ? "text-risk" : ""}`}>{formatCurrency(summary.earned, "INR")}</b>
        <span className="text-xs text-muted"> {formatPct(summary.earnedPct)}</span>
      </span>
      {summary.unpriced > 0 || summary.openActual > 0 ? (
        <span className="text-xs text-muted">
          {[
            summary.unpriced > 0 ? `${summary.lines - summary.unpriced} of ${summary.lines} lines priced` : "",
            summary.openActual > 0 ? `includes ${summary.openActual} line${summary.openActual === 1 ? "" : "s"} still being paid` : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      ) : null}
      <span>
        <span className="text-muted">Paid to vendors </span>
        <b className="tabular-nums">{formatCurrency(payments.paid, "INR")}</b>
        {payments.left > 0 ? <span className="text-xs text-muted"> · {formatMoney(payments.left)} left</span> : null}
        {payments.over > 0 ? <span className="text-xs text-risk"> · {formatMoney(payments.over)} over</span> : null}
      </span>
      <span className="ml-auto flex flex-wrap gap-2">
        {currency !== "USD" ? (
          <button type="button" onClick={toggleUsd} aria-pressed={showUsd} className="min-h-9 rounded-full bg-stone-100 px-3 text-xs font-semibold hover:bg-stone-200">
            {showUsd ? "Hide USD" : "Show in USD"}
          </button>
        ) : null}
        <button type="button" onClick={download} className="min-h-9 rounded-full bg-stone-100 px-3 text-xs font-semibold hover:bg-stone-200">
          Download Excel
        </button>
      </span>
      <RateSheet
        currency={rateFor}
        onClose={() => {
          setRateFor(null);
        }}
        projectId={project.id}
        locked={locked}
        latest={latestRates}
      />
    </div>
  );
}

function Stat({ label, negative, children }: { label: string; negative?: boolean; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted">{label}</p>
      <p className={`flex items-center font-semibold tabular-nums ${negative ? "text-risk" : ""}`}>{children}</p>
    </div>
  );
}
