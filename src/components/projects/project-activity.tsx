"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/misc";
import { diffDays, durationDays, formatLong, formatMonth, formatRange, formatShort } from "@/lib/dates";
import { categoryKey, formatMoney, payeeKey } from "@/lib/expenses";
import { formatCurrency, type RateMap } from "@/lib/fx";
import { formatQuantity, lineFigures } from "@/lib/pricing";
import { payState } from "@/lib/payments";
import { nextTaskStatus, STATUS_COLOR, TASK_STATUS_LABEL } from "@/lib/labels";
import type { ProjectView } from "@/lib/activity";
import type { Designer, Expense, ExpenseCategory, PricingLine, Task, Vendor } from "@/lib/types";
import { categoryLabel, payeeLabel } from "@/components/expenses/labels";
import { payText, type pricingNames } from "@/components/pricing/pricing-section";

export const VIEW_LABEL: Record<ProjectView, string> = { all: "All", tasks: "Tasks", quote: "Quote", expenses: "Expenses" };

export function ViewChips({ view, counts, onChange }: { view: ProjectView; counts: Record<ProjectView, number>; onChange: (v: ProjectView) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show">
      {(Object.keys(VIEW_LABEL) as ProjectView[]).map((v) => {
        const on = v === view;
        return (
          <button
            key={v}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(v)}
            className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors ${
              on ? "bg-accent text-white" : "bg-surface text-stone-600 shadow-soft hover:bg-stone-50"
            }`}
          >
            {VIEW_LABEL[v]}
            <span className={`text-xs font-medium ${on ? "text-white/80" : "text-stone-400"}`}>{counts[v]}</span>
          </button>
        );
      })}
    </div>
  );
}

export type AddChoice = "task" | "milestone" | "quote" | "expense";
const ADD_LABEL: Record<AddChoice, string> = { task: "Task", milestone: "Milestone", quote: "Quote line", expense: "Expense" };

/** "+ Add" with a small menu of what can be added. */
export function AddMenu({ onPick }: { onPick: (choice: AddChoice) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <Button variant="primary" onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
        + Add
      </Button>
      {open ? (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-44 overflow-hidden rounded-2xl bg-surface py-1 shadow-lift">
          {(Object.keys(ADD_LABEL) as AddChoice[]).map((c) => (
            <button
              key={c}
              role="menuitem"
              type="button"
              onClick={() => {
                setOpen(false);
                onPick(c);
              }}
              className="flex min-h-11 w-full items-center gap-2 px-4 text-left text-sm hover:bg-stone-50"
            >
              <span className={`size-2.5 shrink-0 rounded-full ${DOT_STYLE[c]}`} aria-hidden />
              {ADD_LABEL[c]}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

const TAG_STYLE = {
  task: "bg-[#e1ebf6] text-[#1f3a5a]",
  milestone: "bg-accent-soft text-accent",
  quote: "bg-amber-50 text-amber-800",
  expense: "bg-stone-100 text-stone-700",
} as const;
const DOT_STYLE: Record<AddChoice, string> = { task: "bg-[#7fa3d9]", milestone: "bg-accent", quote: "bg-amber-400", expense: "bg-stone-400" };
const TAG_LABEL = { task: "Task", milestone: "Milestone", quote: "Quote", expense: "Expense" } as const;

export function KindTag({ kind }: { kind: keyof typeof TAG_STYLE }) {
  return <span className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${TAG_STYLE[kind]}`}>{TAG_LABEL[kind]}</span>;
}

export function MonthHeading({ month }: { month: string }) {
  return <li className="border-b border-line bg-stone-50/70 px-4 py-1.5 text-xs font-semibold text-muted">{formatMonth(`${month}-01`)}</li>;
}

export function TaskRow({
  task,
  today,
  vendors,
  designers,
  showTag,
  selecting,
  picked,
  onToggle,
  onOpen,
  onStatus,
}: {
  task: Task;
  today: string;
  vendors: Vendor[];
  designers: Designer[];
  showTag?: boolean;
  selecting?: boolean;
  picked?: boolean;
  onToggle?: () => void;
  onOpen: () => void;
  onStatus: (status: Task["status"]) => void;
}) {
  const vendor = vendors.find((v) => v.id === task.vendor_id);
  const designer = designers.find((d) => d.id === task.designer_id);
  const assignee = task.assigned_to_self ? "Me" : (vendor?.name ?? designer?.name ?? "Unassigned");
  const overdue = task.status !== "done" && diffDays(task.end_date, today) < 0;
  const milestone = task.kind === "milestone";
  const days = durationDays(task.start_date, task.end_date);

  return (
    <li className={`flex items-stretch border-b border-line last:border-0 ${picked ? "bg-risk-soft" : ""}`}>
      {selecting ? (
        <label className="flex w-14 shrink-0 cursor-pointer items-center justify-center">
          <input type="checkbox" checked={picked} onChange={onToggle} aria-label={`Select ${task.title}`} className="size-5 accent-(--color-risk)" />
        </label>
      ) : (
        <button
          type="button"
          onClick={() => onStatus(nextTaskStatus(task.status))}
          className="flex w-14 shrink-0 items-center justify-center hover:bg-stone-50"
          aria-label={`${TASK_STATUS_LABEL[task.status]}. Change status of ${task.title}`}
          title={`${TASK_STATUS_LABEL[task.status]} — tap to change`}
        >
          <StatusIcon status={task.status} />
        </button>
      )}
      <button
        type="button"
        onClick={selecting ? onToggle : onOpen}
        className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-3 pr-4 text-left hover:bg-stone-50"
      >
        <span className="min-w-0 flex-1">
          <span className={`flex items-center gap-1.5 text-sm font-medium ${task.status === "done" ? "text-muted" : ""}`}>
            {showTag ? <KindTag kind={milestone ? "milestone" : "task"} /> : milestone ? <span className="size-2.5 shrink-0 rounded-full bg-accent" aria-label="Milestone" /> : null}
            <span className={`truncate ${task.status === "done" ? "line-through" : ""}`}>{task.title}</span>
          </span>
          <span className="block truncate text-xs text-muted">
            {assignee}
            {task.notes ? ` · ${task.notes}` : ""}
          </span>
        </span>
        <span className="shrink-0 text-right text-xs">
          <span className={`block ${overdue ? "font-semibold text-risk" : "text-stone-600"}`}>{formatRange(task.start_date, task.end_date)}</span>
          <span className="block text-muted">{milestone ? "Milestone" : `${days} day${days === 1 ? "" : "s"}`}</span>
        </span>
      </button>
    </li>
  );
}

export function ExpenseRow({
  expense,
  categories,
  vendors,
  designers,
  onQuote = 0,
  showTag,
  onOpen,
}: {
  expense: Expense;
  categories: ExpenseCategory[];
  vendors: Vendor[];
  designers: Designer[];
  /** INR of this expense split across quote lines */
  onQuote?: number;
  showTag?: boolean;
  onOpen: () => void;
}) {
  const paidTo = payeeKey(expense) === "none" ? null : payeeLabel(payeeKey(expense), vendors, designers);
  return (
    <li className="flex items-stretch border-b border-line last:border-0">
      {showTag ? <Spacer /> : null}
      <button type="button" onClick={onOpen} className={`flex min-h-16 min-w-0 flex-1 items-center gap-3 py-3 pr-4 text-left hover:bg-stone-50 ${showTag ? "" : "pl-4"}`}>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-sm font-medium">
            {showTag ? <KindTag kind="expense" /> : null}
            <span className="truncate">
              {categoryLabel(categoryKey(expense, categories), categories)}
              {expense.description ? <span className="font-normal text-muted"> · {expense.description}</span> : null}
            </span>
          </span>
          <span className="block truncate text-xs text-muted">
            {showTag ? formatShort(expense.spent_on) : formatLong(expense.spent_on)}
            {paidTo ? ` · ${paidTo}` : ""}
            {expense.paid_from ? ` · from ${expense.paid_from}` : ""}
            {onQuote > 0 ? (Math.abs(onQuote - Number(expense.amount)) < 0.005 ? " · on quote" : ` · ${formatMoney(onQuote)} on quote`) : ""}
          </span>
        </span>
        <span className="shrink-0 text-sm font-semibold tabular-nums">{formatMoney(Number(expense.amount))}</span>
      </button>
    </li>
  );
}

/** A quote line in the combined list: what it is, what the client pays, what you earn. */
export function QuoteRow({
  line,
  locked,
  currency,
  names,
  paid = 0,
  onOpen,
}: {
  line: PricingLine;
  locked: RateMap;
  currency: string;
  names: ReturnType<typeof pricingNames>;
  /** INR paid to vendors on this line */
  paid?: number;
  onOpen: () => void;
}) {
  const f = lineFigures(line, locked, currency, paid);
  const actual = line.cost_basis === "actual";
  const state = payState(actual ? 0 : f.vendorTotal, paid, actual, line.done);
  const loss = f.margin !== null && f.margin < 0;
  return (
    <li className="flex items-stretch border-b border-line last:border-0">
      <Spacer />
      <button type="button" onClick={onOpen} className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-3 pr-4 text-left hover:bg-stone-50">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5 text-sm font-medium">
            <KindTag kind="quote" />
            <span className="truncate">{names.title(line)}</span>
          </span>
          <span className="block truncate text-xs text-muted">
            {names.typeName(line)} · {formatQuantity(Number(line.quantity), line.unit)}
            {state.kind === "nothing" ? "" : ` · ${state.kind === "unpaid" ? "not paid yet" : payText(state)}`}
          </span>
        </span>
        <span className="shrink-0 text-right text-sm font-semibold tabular-nums">
          {f.clientInr === null ? (
            <span className="font-normal text-muted italic">not priced</span>
          ) : (
            formatCurrency(currency !== "INR" && f.clientInCurrency !== null ? f.clientInCurrency : f.clientInr, currency !== "INR" && f.clientInCurrency !== null ? currency : "INR")
          )}
          {f.margin !== null ? (
            <span className={`block text-xs font-normal ${loss ? "text-risk" : "text-muted"}`}>
              {loss ? "loss" : "earn"} {formatCurrency(Math.abs(f.margin), "INR")}
              {f.soFar ? " so far" : ""}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}

/** Keeps quote and expense titles in line with task titles in the combined list. */
function Spacer() {
  return <span className="w-14 shrink-0" aria-hidden />;
}

export function StatusIcon({ status }: { status: Task["status"] }) {
  if (status === "done") {
    return (
      <span className="flex size-7 items-center justify-center rounded-full font-bold" style={{ background: STATUS_COLOR.done.bg, color: STATUS_COLOR.done.text }}>
        ✓
      </span>
    );
  }
  if (status === "in_progress") {
    return (
      <span className="flex size-7 items-center justify-center rounded-full border-2" style={{ borderColor: "#7fa3d9" }}>
        <span className="size-3 rounded-full" style={{ background: "#7fa3d9" }} />
      </span>
    );
  }
  return <span className="size-7 rounded-full border-2 border-stone-300" />;
}

export function EmptyList({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <Card className="px-4 py-8 text-center text-sm text-muted">
      <p>{children}</p>
      {action ? <div className="mt-4 flex justify-center gap-2">{action}</div> : null}
    </Card>
  );
}
