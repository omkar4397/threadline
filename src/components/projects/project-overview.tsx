"use client";

import { formatShort } from "@/lib/dates";
import { formatMoney } from "@/lib/expenses";
import { formatCurrency } from "@/lib/fx";
import type { ProjectView } from "@/lib/activity";
import type { Task } from "@/lib/types";

/** The three cards at the top of a project. Tapping one shows only that part below. */
export function ProjectOverview({
  view,
  onSelect,
  tasks,
  nextTask,
  quoted,
  quotedCurrency,
  unpriced,
  earned,
  hasQuote,
  spent,
  expenseCount,
}: {
  view: ProjectView;
  onSelect: (v: ProjectView) => void;
  tasks: Task[];
  nextTask: Task | undefined;
  quoted: number;
  quotedCurrency: string;
  unpriced: number;
  earned: number;
  hasQuote: boolean;
  spent: number;
  expenseCount: number;
}) {
  const done = tasks.filter((t) => t.status === "done").length;
  const pct = tasks.length ? Math.round((done / tasks.length) * 100) : 0;

  return (
    <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
      <OverviewCard label="Tasks" on={view === "tasks"} onClick={() => onSelect(view === "tasks" ? "all" : "tasks")}>
        {tasks.length === 0 ? (
          <>
            <Value>No tasks yet</Value>
            <Sub>Plan the work step by step</Sub>
          </>
        ) : (
          <>
            <Value>
              {done} of {tasks.length} done
            </Value>
            <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-stone-100" aria-hidden>
              <span className="block h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
            </span>
            <Sub>{nextTask ? `Next: ${nextTask.title} · ${formatShort(nextTask.start_date)}` : "All done"}</Sub>
          </>
        )}
      </OverviewCard>

      <OverviewCard label="Pricing" on={view === "quote"} onClick={() => onSelect(view === "quote" ? "all" : "quote")}>
        {hasQuote ? (
          <>
            <Value>{formatCurrency(quoted, quotedCurrency)}</Value>
            <Sub>
              quoted · <span className={earned < 0 ? "font-semibold text-risk" : ""}>you {earned < 0 ? "lose" : "earn"} {formatCurrency(Math.abs(earned), "INR")}</span>
              {unpriced > 0 ? ` · ${unpriced} not priced` : ""}
            </Sub>
          </>
        ) : (
          <>
            <Value>No quote yet</Value>
            <Sub>Add what you’ll charge the client</Sub>
          </>
        )}
      </OverviewCard>

      <OverviewCard label="Expenses" on={view === "expenses"} onClick={() => onSelect(view === "expenses" ? "all" : "expenses")}>
        <Value>{formatMoney(spent)}</Value>
        <Sub>{expenseCount === 0 ? "Nothing spent yet" : `spent so far · ${expenseCount} expense${expenseCount === 1 ? "" : "s"}`}</Sub>
      </OverviewCard>
    </div>
  );
}

function OverviewCard({ label, on, onClick, children }: { label: string; on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`flex min-w-0 flex-col justify-start rounded-3xl bg-surface px-4 py-3.5 text-left shadow-soft transition hover:shadow-lift ${on ? "ring-2 ring-accent" : ""}`}
    >
      <span className="block text-[11px] font-semibold tracking-wide text-muted uppercase">{label}</span>
      {children}
    </button>
  );
}

function Value({ children }: { children: React.ReactNode }) {
  return <span className="mt-1 block truncate text-xl font-semibold tabular-nums">{children}</span>;
}

function Sub({ children }: { children: React.ReactNode }) {
  return <span className="mt-1.5 block truncate text-xs text-muted">{children}</span>;
}
