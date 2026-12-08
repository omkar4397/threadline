"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Card } from "@/components/ui/misc";
import { useConfirm } from "@/components/ui/confirm";
import { useToast } from "@/components/ui/toast";
import { deleteRow, insertRow, updateRow } from "@/lib/mutations";
import { findCategoryByName } from "@/lib/expenses";
import { errorMessage } from "@/lib/form";
import type { PaymentAccount } from "@/lib/types";

/** The accounts payments are made from (Me, Sakshi…). Expenses keep the name they were saved with. */
export function PaymentAccountsEditor({ accounts, usage }: { accounts: PaymentAccount[]; usage: Record<string, number> }) {
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [names, setNames] = useState<Record<string, string>>(Object.fromEntries(accounts.map((a) => [a.id, a.name])));
  const [newName, setNewName] = useState("");
  const [pending, setPending] = useState(false);
  const used = (name: string) => usage[name.toLowerCase()] ?? 0;

  async function run(action: () => Promise<unknown>, success: string) {
    setPending(true);
    try {
      await action();
      toast(success);
      router.refresh();
      return true;
    } catch (err) {
      toast(errorMessage(err), "error");
      return false;
    } finally {
      setPending(false);
    }
  }

  function validate(name: string, exceptId?: string) {
    if (!name) return "Account names can’t be empty.";
    if (name.length > 60) return "Account names can be up to 60 characters.";
    const clash = findCategoryByName(accounts, name);
    if (clash && clash.id !== exceptId) return `“${clash.name}” already exists.`;
    return null;
  }

  async function rename(a: PaymentAccount) {
    const name = (names[a.id] ?? "").trim().replace(/\s+/g, " ");
    const problem = validate(name, a.id);
    if (problem) return toast(problem, "error");
    await run(() => updateRow("payment_accounts", a.id, { name }), "Account renamed");
  }

  async function remove(a: PaymentAccount) {
    const n = used(a.name);
    const ok = await confirm({
      title: `Remove “${a.name}”?`,
      message: n
        ? `It’s no longer offered when you pay. The ${n} expense${n === 1 ? "" : "s"} paid from it keep${n === 1 ? "s" : ""} the name.`
        : "It’s no longer offered when you pay.",
      choices: [{ value: "delete", label: "Remove account", variant: "danger" }],
    });
    if (ok) await run(() => deleteRow("payment_accounts", a.id), "Account removed");
  }

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim().replace(/\s+/g, " ");
    const problem = validate(name);
    if (problem) return toast(problem, "error");
    if (await run(() => insertRow("payment_accounts", { name, sort_order: accounts.length + 1 }), "Account added")) setNewName("");
  }

  return (
    <>
      <Card>
        <ul>
          {accounts.map((a) => {
            const changed = (names[a.id] ?? "").trim() !== a.name;
            return (
              <li key={a.id} className="flex items-center gap-2 border-b border-line px-3 py-2 last:border-0">
                <Input aria-label={`Rename ${a.name}`} value={names[a.id] ?? ""} onChange={(e) => setNames((n) => ({ ...n, [a.id]: e.target.value }))} className="min-w-0 flex-1" maxLength={60} />
                <span className="hidden w-20 shrink-0 text-right text-xs text-muted sm:inline">
                  {used(a.name) ? `${used(a.name)} expense${used(a.name) === 1 ? "" : "s"}` : "unused"}
                </span>
                {changed ? (
                  <Button variant="primary" onClick={() => rename(a)} disabled={pending}>
                    Save
                  </Button>
                ) : (
                  <button
                    type="button"
                    onClick={() => remove(a)}
                    disabled={pending}
                    aria-label={`Remove ${a.name}`}
                    title="Remove account"
                    className="flex size-11 shrink-0 items-center justify-center rounded-full text-lg text-stone-500 hover:bg-stone-100 disabled:opacity-30"
                  >
                    ×
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {accounts.length === 0 ? <p className="px-4 py-4 text-sm text-muted">No accounts yet.</p> : null}
      </Card>
      <form onSubmit={add} className="mt-3 flex gap-2">
        <Input aria-label="New account name" placeholder="New account, e.g. Business current account" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={60} className="flex-1" />
        <Button type="submit" disabled={pending || !newName.trim()}>
          + Add
        </Button>
      </form>
    </>
  );
}
