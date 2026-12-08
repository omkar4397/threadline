"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Sheet } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Field, FormError, Input, Select, Textarea } from "@/components/ui/field";
import { useConfirm } from "@/components/ui/confirm";
import { useToast } from "@/components/ui/toast";
import { deleteRow, insertRow } from "@/lib/mutations";
import { findCategoryByName, formatMoney, parseAmount } from "@/lib/expenses";
import { checkSplit, paidByLine, payState, payStateLabel, type AllocationLike } from "@/lib/payments";
import { todayISO } from "@/lib/dates";
import { errorMessage } from "@/lib/form";
import { createClient } from "@/lib/supabase/client";
import { VENDOR_TYPE_LABEL } from "@/lib/labels";
import type { Designer, Expense, ExpenseCategory, PaymentAccount, PricingLine, Vendor } from "@/lib/types";

const NEW_CATEGORY = "__new";
const NEW_VENDOR = "__newVendor";
const LAST_ACCOUNT_KEY = "threadline.paidFrom";

/** What the quote looks like, so a payment can be split across its lines. */
export type QuoteForPayments = {
  lines: PricingLine[];
  allocations: AllocationLike[];
  /** "Jayita · Designing · Cord" */
  label: (line: PricingLine) => string;
  /** The agreed vendor total in INR (ignored for actual-cost lines) */
  agreedOf: (line: PricingLine) => number;
};

/** Starting values when the form is opened to pay for quote lines. */
export type ExpensePrefill = {
  amount?: number;
  /** "v:<id>" or "d:<id>" */
  payee?: string;
  categoryId?: string | null;
  /** INR per line id; when editing an expense, added to its current split */
  split?: Record<string, number>;
};

export type ExpenseSheetProps = {
  open: boolean;
  onClose: () => void;
  projectId: string;
  /** Edit this expense; otherwise a new one is added. */
  expense?: Expense;
  prefill?: ExpensePrefill;
  title?: string;
  categories: ExpenseCategory[];
  vendors: Vendor[];
  designers: Designer[];
  accounts: PaymentAccount[];
  /** The project's quote; null hides the split. */
  quote: QuoteForPayments | null;
};

export function ExpenseSheet(props: ExpenseSheetProps) {
  return (
    <Sheet open={props.open} onClose={props.onClose} title={props.title ?? (props.expense ? "Edit expense" : "Add expense")}>
      {props.open ? <ExpenseForm key={props.expense?.id ?? "new"} {...props} /> : null}
    </Sheet>
  );
}

export function payeeValue(vendorId: string | null, designerId: string | null) {
  return vendorId ? `v:${vendorId}` : designerId ? `d:${designerId}` : "";
}

function readLastAccount() {
  try {
    return window.localStorage.getItem(LAST_ACCOUNT_KEY);
  } catch {
    return null;
  }
}

function money(n: number) {
  return String(Math.round(n * 100) / 100);
}

function ExpenseForm({ onClose, projectId, expense, prefill, categories, vendors, designers, accounts, quote }: ExpenseSheetProps) {
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();

  const ownSplit = Object.fromEntries((quote?.allocations ?? []).filter((a) => expense && a.expense_id === expense.id).map((a) => [a.pricing_line_id, money(Number(a.amount))]));
  // Linking an existing expense to a line adds that line to its current split.
  const prefillSplit = Object.fromEntries(Object.entries(prefill?.split ?? {}).map(([id, v]) => [id, v > 0 ? money(v) : ""]));
  const startSplit: Record<string, string> = { ...ownSplit, ...prefillSplit };

  const [amount, setAmount] = useState(expense ? money(Number(expense.amount)) : prefill?.amount ? money(prefill.amount) : "");
  // A new payment's amount follows the lines until it is typed in.
  const [amountTyped, setAmountTyped] = useState(Boolean(expense || prefill?.amount));
  const [spentOn, setSpentOn] = useState(expense?.spent_on ?? todayISO());
  const [categoryId, setCategoryId] = useState(expense?.category_id ?? prefill?.categoryId ?? "");
  const [newCategory, setNewCategory] = useState("");
  const [payee, setPayee] = useState(expense ? payeeValue(expense.vendor_id, expense.designer_id) : (prefill?.payee ?? ""));
  const [newVendor, setNewVendor] = useState("");
  const [paidFrom, setPaidFrom] = useState(() => (expense ? (expense.paid_from ?? "") : (readLastAccount() ?? accounts[0]?.name ?? "")));
  const [otherAccount, setOtherAccount] = useState(() => Boolean(paidFrom) && !accounts.some((a) => a.name === paidFrom));
  const [description, setDescription] = useState(expense?.description ?? "");
  const [split, setSplit] = useState<Record<string, string>>(startSplit);
  const [showSplit, setShowSplit] = useState(Object.keys(startSplit).length > 0);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const parsedAmount = parseAmount(amount);
  const ticked = Object.keys(split);
  const parts = ticked.map((id) => ({ id, amount: parseAmount(split[id]) }));
  const check = checkSplit(parsedAmount, parts);

  // What other payments already cover on each line, so "left" is what this one could still pay.
  const paidElsewhere = paidByLine((quote?.allocations ?? []).filter((a) => !expense || a.expense_id !== expense.id));
  const lines = quote
    ? [...quote.lines].sort((a, b) => Number(payeeValue(b.vendor_id, b.designer_id) === payee) - Number(payeeValue(a.vendor_id, a.designer_id) === payee))
    : [];
  const stateOf = (line: PricingLine) => payState(quote?.agreedOf(line) ?? 0, paidElsewhere[line.id] ?? 0, line.cost_basis === "actual", line.done);

  function setSplitAndTotal(next: Record<string, string>) {
    setSplit(next);
    if (!amountTyped) {
      const sum = checkSplit(null, Object.values(next).map((v) => ({ amount: parseAmount(v) ?? 0 }))).onLines;
      setAmount(sum > 0 ? money(sum) : "");
    }
  }

  function tick(line: PricingLine, on: boolean) {
    const next = { ...split };
    if (!on) {
      delete next[line.id];
      return setSplitAndTotal(next);
    }
    const left = stateOf(line).left;
    const remaining = parsedAmount !== null && amountTyped ? parsedAmount - check.onLines : 0;
    const suggestion = remaining > 0 ? (left > 0 ? Math.min(left, remaining) : remaining) : left;
    next[line.id] = suggestion > 0 ? money(suggestion) : "";
    setSplitAndTotal(next);
  }

  function choosePayee(value: string) {
    setPayee(value);
    if (value !== NEW_VENDOR) setNewVendor("");
  }

  async function resolveCategory(): Promise<string | null> {
    if (categoryId !== NEW_CATEGORY) return categoryId || null;
    const name = newCategory.trim().replace(/\s+/g, " ");
    if (!name) throw new Error("Type a name for the new category.");
    if (name.length > 60) throw new Error("Category names can be up to 60 characters.");
    const existing = findCategoryByName(categories, name);
    if (existing) return existing.id;
    return insertRow("expense_categories", { name });
  }

  async function resolvePayee(): Promise<string> {
    if (payee !== NEW_VENDOR) return payee;
    const name = newVendor.trim().replace(/\s+/g, " ");
    if (!name) throw new Error("Type the name of the new vendor or shipper.");
    const existing = findCategoryByName(vendors, name);
    if (existing) return `v:${existing.id}`;
    return `v:${await insertRow("vendors", { name })}`;
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (parsedAmount === null) return setError("Enter an amount greater than zero, with up to 2 decimals.");
    if (check.error) return setError(check.error);
    const from = paidFrom.trim().replace(/\s+/g, " ");
    if (from.length > 60) return setError("Account names can be up to 60 characters.");
    setPending(true);
    setError(null);
    try {
      const who = await resolvePayee();
      const values = {
        project_id: projectId,
        amount: parsedAmount,
        spent_on: spentOn,
        category_id: await resolveCategory(),
        vendor_id: who.startsWith("v:") ? who.slice(2) : null,
        designer_id: who.startsWith("d:") ? who.slice(2) : null,
        description: description.trim() || null,
        paid_from: from || null,
      };
      const allocations = parts.map((p) => ({ pricing_line_id: p.id, amount: p.amount }));
      const { error: rpcError } = await createClient().rpc("save_expense", { p_id: expense?.id ?? null, p_values: values, p_allocations: allocations });
      if (rpcError) throw rpcError;
      if (from) {
        try {
          window.localStorage.setItem(LAST_ACCOUNT_KEY, from);
        } catch {
          // Remembering the account is only a convenience.
        }
      }
      toast(expense ? "Expense saved" : `Added ${formatMoney(parsedAmount)}`);
      router.refresh();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  async function remove() {
    if (!expense) return;
    const linked = Object.keys(ownSplit).length;
    const ok = await confirm({
      title: "Delete this expense?",
      message: `${formatMoney(Number(expense.amount))} will be removed from the project${linked ? ` and from ${linked} quote line${linked === 1 ? "" : "s"}` : ""}.`,
      choices: [{ value: "delete", label: "Delete expense", variant: "danger" }],
    });
    if (!ok) return;
    try {
      await deleteRow("expenses", expense.id);
      toast("Expense deleted");
      router.refresh();
      onClose();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  const accountChip = (name: string, active: boolean, onClick: () => void) => (
    <button
      key={name}
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`min-h-10 rounded-full px-4 text-sm ${active ? "bg-accent font-semibold text-white" : "bg-stone-100 text-stone-700 hover:bg-stone-200"}`}
    >
      {name}
    </button>
  );

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount (₹)" hint={!amountTyped && ticked.length > 0 ? "Adds up the lines below; type to change it." : undefined}>
          <Input
            inputMode="decimal"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value);
              setAmountTyped(true);
            }}
            placeholder="0.00"
            required
            autoFocus={!expense && !prefill}
          />
        </Field>
        <Field label="Date">
          <Input type="date" value={spentOn} onChange={(e) => setSpentOn(e.target.value)} required />
        </Field>
      </div>

      <Field label="Paid to (optional)">
        <Select value={payee} onChange={(e) => choosePayee(e.target.value)}>
          <option value="">Not linked to a vendor or designer</option>
          {vendors.length > 0 ? (
            <optgroup label="Vendors">
              {vendors.map((v) => (
                <option key={v.id} value={`v:${v.id}`}>
                  {v.name} · {VENDOR_TYPE_LABEL[v.type]}
                </option>
              ))}
            </optgroup>
          ) : null}
          {designers.length > 0 ? (
            <optgroup label="Designers">
              {designers.map((d) => (
                <option key={d.id} value={`d:${d.id}`}>
                  {d.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          <option value={NEW_VENDOR}>+ New vendor or shipper…</option>
        </Select>
      </Field>
      {payee === NEW_VENDOR ? (
        <Field label="New vendor or shipper" hint="Added to Partners; you can fill in their details there later.">
          <Input value={newVendor} onChange={(e) => setNewVendor(e.target.value)} maxLength={80} placeholder="e.g. Blue Dart, DTDC" required autoFocus />
        </Field>
      ) : null}

      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-sm font-medium">Paid from</legend>
        <div className="flex flex-wrap gap-2">
          {accounts.map((a) =>
            accountChip(a.name, !otherAccount && paidFrom === a.name, () => {
              setOtherAccount(false);
              setPaidFrom(paidFrom === a.name && !otherAccount ? "" : a.name);
            }),
          )}
          {accountChip("Other…", otherAccount, () => {
            setOtherAccount(true);
            setPaidFrom(accounts.some((a) => a.name === paidFrom) ? "" : paidFrom);
          })}
        </div>
        {otherAccount ? (
          <Input aria-label="Other account" className="mt-2" value={paidFrom} onChange={(e) => setPaidFrom(e.target.value)} maxLength={60} placeholder="Account name" autoFocus />
        ) : null}
      </fieldset>

      <Field label="Category">
        <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">No category</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
          <option value={NEW_CATEGORY}>+ New category…</option>
        </Select>
      </Field>
      {categoryId === NEW_CATEGORY ? (
        <Field label="New category name" hint="It’s added to your category list for next time.">
          <Input value={newCategory} onChange={(e) => setNewCategory(e.target.value)} maxLength={60} placeholder="e.g. Embroidery, Trims, Alterations" required autoFocus />
        </Field>
      ) : null}

      {quote && quote.lines.length > 0 ? (
        showSplit ? (
          <fieldset className="min-w-0 rounded-3xl bg-stone-50 p-4">
            <legend className="sr-only">For quote lines</legend>
            <p className="text-sm font-medium">For quote lines</p>
            <p className="mb-2 text-xs text-muted">Tick the lines this payment is for and how much goes to each. One transfer can cover several lines.</p>
            <ul className="space-y-1.5">
              {lines.map((line) => {
                const on = line.id in split;
                const state = stateOf(line);
                return (
                  <li key={line.id} className={`flex items-center gap-2 rounded-2xl px-2 py-1.5 ${on ? "bg-surface shadow-soft" : ""}`}>
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                      <input type="checkbox" checked={on} onChange={(e) => tick(line, e.target.checked)} className="size-4 shrink-0 accent-accent" />
                      <span className="min-w-0 flex-1 overflow-hidden">
                        <span className="block truncate text-sm" title={quote.label(line)}>
                          {quote.label(line)}
                        </span>
                        <span className={`block text-xs ${state.kind === "over" ? "text-risk" : "text-muted"}`}>
                          {state.kind === "actual"
                            ? `actual cost · ${formatMoney(state.paid)} paid before`
                            : state.kind === "nothing"
                              ? "no vendor price"
                              : `agreed ${formatMoney(quote.agreedOf(line))} · ${payStateLabel(state)}`}
                        </span>
                      </span>
                    </label>
                    {on ? (
                      <Input
                        aria-label={`Amount for ${quote.label(line)}`}
                        inputMode="decimal"
                        value={split[line.id]}
                        onChange={(e) => setSplitAndTotal({ ...split, [line.id]: e.target.value })}
                        placeholder="₹"
                        className="w-28! shrink-0 px-3 text-right"
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {ticked.length > 0 && !check.error ? (
              <p className="mt-2 text-xs text-muted">
                {formatMoney(check.onLines)} on {ticked.length} line{ticked.length === 1 ? "" : "s"}
                {check.notOnLines > 0 ? ` · ${formatMoney(check.notOnLines)} not on the quote` : ""}
              </p>
            ) : null}
          </fieldset>
        ) : (
          <button type="button" onClick={() => setShowSplit(true)} className="text-sm font-semibold text-accent hover:underline">
            + Link to quote lines
          </button>
        )
      ) : null}

      <Field label="Notes">
        <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="e.g. advance for 4 prints, UPI ref 4411" />
      </Field>

      <FormError message={error ?? (ticked.length > 0 ? check.error : null)} />
      <Button type="submit" variant="primary" className="w-full" disabled={pending || parsedAmount === null}>
        {pending ? "Saving…" : expense ? "Save expense" : parsedAmount ? `Add ${formatMoney(parsedAmount)}` : "Add expense"}
      </Button>
      {expense ? (
        <button type="button" onClick={remove} className="min-h-11 w-full text-sm font-medium text-risk hover:underline">
          Delete expense
        </button>
      ) : null}
    </form>
  );
}
