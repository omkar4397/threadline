// Vendor payments against quote lines. A payment is an expense; its amount can
// be split across quote lines (allocations). Pure functions, tested in
// payments.test.ts.

import { formatMoney } from "@/lib/expenses";

export type AllocationLike = { expense_id: string; pricing_line_id: string; amount: number };

/** Adds in paise so floating point never drifts. */
function add(a: number, b: number) {
  return (Math.round(a * 100) + Math.round(b * 100)) / 100;
}

function totals(allocations: AllocationLike[], key: (a: AllocationLike) => string) {
  const out: Record<string, number> = {};
  for (const a of allocations) out[key(a)] = add(out[key(a)] ?? 0, Number(a.amount));
  return out;
}

/** INR paid on each quote line, by line id. */
export function paidByLine(allocations: AllocationLike[]) {
  return totals(allocations, (a) => a.pricing_line_id);
}

/** INR of each expense that is on quote lines, by expense id. */
export function allocatedByExpense(allocations: AllocationLike[]) {
  return totals(allocations, (a) => a.expense_id);
}

export type PayState =
  /** Agreed price is zero and nothing paid */
  | { kind: "nothing"; paid: 0; left: 0; over: 0 }
  | { kind: "unpaid" | "part" | "paid" | "over"; paid: number; left: number; over: number }
  /** Actual-cost line: no agreed amount, the cost is what's been paid */
  | { kind: "actual"; paid: number; left: 0; over: 0; done: boolean };

/** Where a line stands: ✓ paid, ₹ left, ₹ over, or (actual cost) paid so far. */
export function payState(agreedTotal: number, paid: number, actual = false, done = false): PayState {
  const p = Math.round(paid * 100) / 100;
  if (actual) return { kind: "actual", paid: p, left: 0, over: 0, done };
  const agreed = Math.round(agreedTotal * 100) / 100;
  if (agreed === 0 && p === 0) return { kind: "nothing", paid: 0, left: 0, over: 0 };
  const left = Math.max(0, add(agreed, -p));
  const over = Math.max(0, add(p, -agreed));
  const kind = p === 0 ? "unpaid" : over > 0 ? "over" : left > 0 ? "part" : "paid";
  return { kind, paid: p, left, over };
}

/** Short status for a line: "✓ paid", "₹2,500 left", "₹500 over", "₹3,000 paid so far". */
export function payStateLabel(state: PayState) {
  switch (state.kind) {
    case "nothing":
      return "–";
    case "unpaid":
    case "part":
      return `${formatMoney(state.left)} left`;
    case "paid":
      return "✓ paid";
    case "over":
      return `${formatMoney(state.over)} over`;
    case "actual":
      return state.paid === 0 ? "nothing paid yet" : state.done ? "✓ done" : "so far";
  }
}

/** Share of the agreed amount paid, 0–1 (for a progress bar). */
export function paidShare(state: PayState) {
  if (state.kind === "nothing" || state.kind === "actual") return null;
  const agreed = add(state.paid, state.left - state.over);
  return agreed > 0 ? Math.min(1, state.paid / agreed) : 1;
}

const CATEGORY_HINTS: [RegExp, RegExp][] = [
  [/fabric/, /fabric/],
  [/design/, /design/],
  [/sampl/, /sampl/],
  [/print|produc|manufactur|stitch/, /print|manufactur|produc/],
  [/courier|ship|transport/, /courier|ship|transport/],
];

/** The expense category a payment for this item type most likely belongs to (Designing → Designer fees). */
export function suggestCategory<C extends { id: string; name: string }>(itemTypeName: string | null | undefined, categories: C[]): C | null {
  const name = (itemTypeName ?? "").toLowerCase();
  if (!name) return null;
  const exact = categories.find((c) => c.name.toLowerCase() === name);
  if (exact) return exact;
  for (const [type, category] of CATEGORY_HINTS) {
    if (!type.test(name)) continue;
    const match = categories.find((c) => category.test(c.name.toLowerCase()));
    if (match) return match;
  }
  return null;
}

export type SplitCheck = {
  /** Sum of the amounts on lines */
  onLines: number;
  /** Part of the payment not on any line (never negative) */
  notOnLines: number;
  /** A problem that blocks saving */
  error: string | null;
};

/** Checks a payment's split: amounts above zero, and not more than the payment in total. */
export function checkSplit(total: number | null, parts: { amount: number | null }[]): SplitCheck {
  let onLines = 0;
  for (const p of parts) {
    if (p.amount === null || !(p.amount > 0)) return { onLines, notOnLines: 0, error: "Enter an amount above zero for each ticked line, or untick it." };
    onLines = add(onLines, p.amount);
  }
  if (total === null) return { onLines, notOnLines: 0, error: null };
  if (onLines > total) return { onLines, notOnLines: 0, error: `The lines add up to ${formatMoney(onLines)}, more than the payment of ${formatMoney(total)}.` };
  return { onLines, notOnLines: add(total, -onLines), error: null };
}
