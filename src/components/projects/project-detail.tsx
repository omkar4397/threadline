"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, PageHeader } from "@/components/ui/misc";
import { Field, FormError, Input, Select, Textarea } from "@/components/ui/field";
import { Sheet } from "@/components/ui/sheet";
import { useConfirm } from "@/components/ui/confirm";
import { useToast } from "@/components/ui/toast";
import { TaskDetailPanel, type NewTaskDraft } from "@/components/tasks/task-detail-panel";
import { useTaskActions } from "@/components/tasks/use-task-actions";
import { ExpenseSheet, payeeValue, type ExpensePrefill, type QuoteForPayments } from "@/components/expenses/expense-sheet";
import { categoryLabel, payeeLabel } from "@/components/expenses/labels";
import { PricingLineSheet } from "@/components/pricing/pricing-line-sheet";
import { PricingLinesTable, PricingTools, pricingNames, projectPricing, QuoteTotals, type LatestRatesProp } from "@/components/pricing/pricing-section";
import { PricingSheet } from "@/components/pricing/pricing-sheet";
import { deleteRow, updateRow } from "@/lib/mutations";
import { formatLong, todayISO } from "@/lib/dates";
import { assessProjectRisk, compareTasks, describeRisk } from "@/lib/scheduling";
import { PROJECT_STATUSES, PROJECT_STATUS_LABEL } from "@/lib/labels";
import { errorMessage, text } from "@/lib/form";
import { categoryKey, filterExpenses, formatMoney, payeeKey, totalOf, totalsBy } from "@/lib/expenses";
import { allocatedByExpense, paidByLine, suggestCategory } from "@/lib/payments";
import { buildActivity, groupByMonth, nextOpenTask, type ProjectView } from "@/lib/activity";
import { createClient } from "@/lib/supabase/client";
import type { Expense, ExpenseAllocation, ExpenseCategory, PaymentAccount, PricingItemType, PricingLine, PricingProduct, Project, ProjectFxRate, TaskContext } from "@/lib/types";
import { ProjectBadges } from "./project-badges";
import { ProjectOverview } from "./project-overview";
import { AddMenu, EmptyList, ExpenseRow, MonthHeading, QuoteRow, TaskRow, ViewChips, type AddChoice } from "./project-activity";

export type PricingProps = {
  lines: PricingLine[];
  itemTypes: PricingItemType[];
  products: PricingProduct[];
  lockedRates: ProjectFxRate[];
  latest: LatestRatesProp;
  detailNames: Record<string, string[]>;
  /** How the project's payments are split across its quote lines */
  allocations: ExpenseAllocation[];
  accounts: PaymentAccount[];
};

/** What the expense sheet is open for: a new expense, a payment for quote lines, or editing one. */
type ExpenseOpen = { expense?: Expense; prefill?: ExpensePrefill; title?: string };

export function ProjectDetail({
  project,
  context,
  categories,
  pricing,
  initialView,
}: {
  project: Project;
  context: TaskContext;
  categories: ExpenseCategory[];
  pricing: PricingProps;
  initialView: ProjectView;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const { setStatus } = useTaskActions();
  const [view, setViewState] = useState<ProjectView>(initialView);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [draft, setDraft] = useState<NewTaskDraft | null>(null);
  const [lineOpen, setLineOpen] = useState<PricingLine | "new" | null>(null);
  const [expenseOpen, setExpenseOpen] = useState<ExpenseOpen | null>(null);
  const [editing, setEditing] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [category, setCategory] = useState("");
  const [payee, setPayee] = useState("");
  const [quoteMode, setQuoteMode] = useState<"sheet" | "list">(() => {
    try {
      return typeof window !== "undefined" && window.localStorage.getItem("threadline.quoteMode") === "list" ? "list" : "sheet";
    } catch {
      return "sheet";
    }
  });

  function chooseQuoteMode(mode: "sheet" | "list") {
    setQuoteMode(mode);
    try {
      window.localStorage.setItem("threadline.quoteMode", mode);
    } catch {
      // Remembering the choice is only a convenience.
    }
  }

  const client = context.clients[0];
  const tasks = [...context.tasks].sort(compareTasks);
  const expenses = context.expenses ?? [];
  const { vendors, designers } = context;
  const today = todayISO();
  const risk = assessProjectRisk(project, tasks, today);
  const paid = paidByLine(pricing.allocations);
  const onQuote = allocatedByExpense(pricing.allocations);
  const priced = projectPricing(project, pricing.lines, pricing.lockedRates, paid);
  const names = pricingNames(pricing.itemTypes, pricing.products, vendors, designers);
  const lineLabel = (l: PricingLine) => [names.provider(l), names.typeName(l), names.detail(l)].filter(Boolean).join(" · ");
  const quoteForPayments: QuoteForPayments = { lines: pricing.lines, allocations: pricing.allocations, label: lineLabel, agreedOf: priced.agreedOf };
  const unlinkedExpenses = expenses.filter((e) => !onQuote[e.id]).length;

  /** A payment for one line, prefilled with what is left on it. */
  function addPayment(line: PricingLine) {
    const left = priced.states[line.id]?.left ?? 0;
    setExpenseOpen({
      title: `Pay ${names.provider(line) ?? "for this line"}`,
      prefill: {
        payee: payeeValue(line.vendor_id, line.designer_id) || undefined,
        categoryId: suggestCategory(names.typeName(line), categories)?.id ?? null,
        amount: left > 0 ? left : undefined,
        split: { [line.id]: left > 0 ? left : 0 },
      },
    });
  }

  /** One transfer to a vendor covering all their lines with something left to pay. */
  function payVendor(payee: string) {
    const lines = pricing.lines.filter((l) => payeeValue(l.vendor_id, l.designer_id) === payee && (priced.states[l.id]?.left ?? 0) > 0);
    const split = Object.fromEntries(lines.map((l) => [l.id, priced.states[l.id].left]));
    const amount = Object.values(split).reduce((sum, v) => sum + Math.round(v * 100), 0) / 100;
    const types = [...new Set(lines.map((l) => names.typeName(l)))];
    setExpenseOpen({
      title: `Pay ${names.provider(lines[0]) ?? "vendor"}`,
      prefill: { payee, amount: amount || undefined, split, categoryId: types.length === 1 ? (suggestCategory(types[0], categories)?.id ?? null) : null },
    });
  }

  /** Adds a line to an existing expense's split, with as much as fits. */
  function linkExpense(line: PricingLine, expense: Expense) {
    const free = Math.round((Number(expense.amount) - (onQuote[expense.id] ?? 0)) * 100) / 100;
    const left = priced.states[line.id]?.left ?? 0;
    setExpenseOpen({ expense, title: "Link to quote line", prefill: { split: { [line.id]: left > 0 ? Math.min(left, free) : free } } });
  }

  // Vendors and designers with something left to pay on their lines.
  const toPay = [...new Set(pricing.lines.map((l) => payeeValue(l.vendor_id, l.designer_id)).filter(Boolean))]
    .map((key) => ({
      key,
      name: payeeLabel(key, vendors, designers),
      left: pricing.lines.filter((l) => payeeValue(l.vendor_id, l.designer_id) === key).reduce((sum, l) => sum + (priced.states[l.id]?.left ?? 0), 0),
    }))
    .filter((p) => p.left > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
  const spent = totalOf(expenses);
  const activity = buildActivity(tasks, pricing.lines, expenses);
  const counts = { all: activity.length, tasks: tasks.length, quote: pricing.lines.length, expenses: expenses.length };

  function setView(next: ProjectView) {
    setViewState(next);
    setSelecting(false);
    setPicked(new Set());
    // Kept in the link so a refresh or coming back keeps the same view.
    const url = new URL(window.location.href);
    if (next === "all") url.searchParams.delete("view");
    else url.searchParams.set("view", next);
    window.history.replaceState(null, "", url);
  }

  function add(choice: AddChoice) {
    if (choice === "task" || choice === "milestone") setDraft({ kind: choice, projectId: project.id });
    else if (choice === "quote") setLineOpen("new");
    else setExpenseOpen({});
  }

  function togglePicked(id: string) {
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function stopSelecting() {
    setSelecting(false);
    setPicked(new Set());
  }

  async function deletePicked() {
    const ids = [...picked];
    if (ids.length === 0) return;
    const ok = await confirm({
      title: `Delete ${ids.length} item${ids.length === 1 ? "" : "s"}?`,
      message: (
        <>
          {tasks
            .filter((t) => picked.has(t.id))
            .map((t) => t.title)
            .join(", ")}{" "}
          will be removed from this project, with their dates, assignments and notes.
        </>
      ),
      choices: [{ value: "delete", label: `Delete ${ids.length}`, variant: "danger" }],
    });
    if (!ok) return;
    try {
      const { error } = await createClient().from("tasks").delete().in("id", ids);
      if (error) throw error;
      toast(`${ids.length} deleted`);
      stopSelecting();
      router.refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  async function remove() {
    const ok = await confirm({
      title: `Delete ${project.name}?`,
      message: `This permanently deletes the project with all its tasks${expenses.length ? ` and ${expenses.length} expense${expenses.length === 1 ? "" : "s"}` : ""}.`,
      choices: [{ value: "delete", label: "Delete project", variant: "danger" }],
    });
    if (!ok) return;
    try {
      await deleteRow("projects", project.id);
      toast("Project deleted");
      router.push(`/clients/${client.id}`);
      router.refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  const taskRow = (task: (typeof tasks)[number], showTag: boolean) => (
    <TaskRow
      key={task.id}
      task={task}
      today={today}
      vendors={vendors}
      designers={designers}
      showTag={showTag}
      selecting={selecting}
      picked={picked.has(task.id)}
      onToggle={() => togglePicked(task.id)}
      onOpen={() => setSelectedTaskId(task.id)}
      onStatus={(s) => setStatus(task, s)}
    />
  );
  const expenseRow = (e: Expense, showTag: boolean) => (
    <ExpenseRow key={e.id} expense={e} categories={categories} vendors={vendors} designers={designers} onQuote={onQuote[e.id]} showTag={showTag} onOpen={() => setExpenseOpen({ expense: e })} />
  );

  // Expense filters only list what this project actually has.
  const visibleExpenses = filterExpenses(expenses, { category, payee }, categories).sort(
    (a, b) => b.spent_on.localeCompare(a.spent_on) || b.created_at.localeCompare(a.created_at),
  );
  const expenseFiltered = Boolean(category || payee);
  const categoryOptions = totalsBy(expenses, (e) => categoryKey(e, categories)).map((g) => ({ key: g.key, label: categoryLabel(g.key, categories) }));
  const payeeOptions = totalsBy(expenses, payeeKey).map((g) => ({ key: g.key, label: payeeLabel(g.key, vendors, designers) }));

  const toolbar =
    view === "all" ? (
      <AddMenu onPick={add} />
    ) : view === "tasks" ? (
      selecting ? null : (
        <>
          {tasks.length > 0 ? <Button onClick={() => setSelecting(true)}>Select…</Button> : null}
          <Button onClick={() => add("milestone")}>+ Milestone</Button>
          <Button variant="primary" onClick={() => add("task")}>
            + Task
          </Button>
        </>
      )
    ) : view === "quote" ? (
      <>
        {toPay.length > 0 ? (
          <Select
            aria-label="Pay a vendor"
            value=""
            onChange={(e) => {
              if (e.target.value) payVendor(e.target.value);
            }}
            className="min-h-11 w-auto! max-w-64 text-sm font-semibold"
          >
            <option value="">Pay a vendor…</option>
            {toPay.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name} · {formatMoney(p.left)} left
              </option>
            ))}
          </Select>
        ) : null}
        <Button variant="primary" onClick={() => add("quote")}>
          + Add line
        </Button>
      </>
    ) : (
      <Button variant="primary" onClick={() => add("expense")}>
        + Add expense
      </Button>
    );

  return (
    <>
      <Link href={`/clients/${client.id}`} className="mb-3 inline-flex min-h-11 items-center text-sm text-muted hover:text-ink">
        ‹ {client.name}
      </Link>
      <PageHeader
        title={project.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            Delivery {formatLong(project.delivery_date)}
            <ProjectBadges project={project} risk={risk} />
          </span>
        }
        actions={
          <>
            <Link href={`/?client=${client.id}`} className="inline-flex min-h-11 items-center rounded-full bg-surface px-5 text-sm font-semibold shadow-soft hover:bg-stone-50">
              View timeline
            </Link>
            <Button onClick={() => setEditing(true)}>Edit project</Button>
          </>
        }
      />

      {risk.atRisk ? (
        <div className="mb-4 rounded-3xl bg-risk-soft px-4 py-3 text-sm text-risk">
          <p className="font-semibold">⚠ This project is at risk</p>
          <ul className="mt-1 list-disc pl-5">
            {risk.reasons.map((r) => (
              <li key={r.kind}>{describeRisk(r)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <ProjectOverview
        view={view}
        onSelect={setView}
        tasks={tasks}
        nextTask={nextOpenTask(tasks)}
        quoted={priced.summary.quotedInCurrency ?? priced.summary.quotedInr}
        quotedCurrency={priced.summary.quotedInCurrency === null ? "INR" : priced.currency}
        unpriced={priced.summary.unpriced}
        earned={priced.summary.earned}
        hasQuote={pricing.lines.length > 0 || priced.summary.fee !== null}
        spent={spent}
        expenseCount={expenses.length}
      />

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <ViewChips view={view} counts={counts} onChange={setView} />
        <div className="ml-auto flex flex-wrap justify-end gap-2">{toolbar}</div>
      </div>

      {view === "all" ? (
        activity.length === 0 ? (
          <EmptyList>Nothing here yet. Use + Add for the first task, quote line or expense.</EmptyList>
        ) : (
          <Card>
            <ul>
              {groupByMonth(activity).map((group) => [
                <MonthHeading key={group.month} month={group.month} />,
                ...group.items.map((item) =>
                  item.kind === "task" ? (
                    taskRow(item.task, true)
                  ) : item.kind === "expense" ? (
                    expenseRow(item.expense, true)
                  ) : (
                    <QuoteRow
                      key={item.id}
                      line={item.line}
                      locked={priced.locked}
                      currency={priced.currency}
                      names={names}
                      paid={paid[item.line.id]}
                      onOpen={() => setLineOpen(item.line)}
                    />
                  ),
                ),
              ])}
            </ul>
          </Card>
        )
      ) : null}

      {view === "tasks" ? (
        <>
          {tasks.length === 0 ? (
            <EmptyList>No tasks yet. Add one for each piece of work, like research, sampling or printing, and milestones for key dates.</EmptyList>
          ) : (
            <Card>
              <ol>{tasks.map((t) => taskRow(t, false))}</ol>
            </Card>
          )}
          {selecting ? (
            <div className="sticky bottom-20 z-30 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-3xl bg-surface p-2 shadow-lift md:bottom-4">
              <span className="px-2 text-sm">{picked.size} selected</span>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={stopSelecting}>
                  Cancel
                </Button>
                <Button variant="danger" onClick={deletePicked} disabled={picked.size === 0}>
                  Delete {picked.size > 0 ? picked.size : ""}
                </Button>
              </div>
            </div>
          ) : tasks.length > 0 ? (
            <p className="mt-2 text-xs text-muted">Tap the circle to change status. Tap a row to edit dates, who it’s assigned to, or notes.</p>
          ) : null}
        </>
      ) : null}

      {view === "quote" ? (
        <>
          <PricingTools project={project} lines={pricing.lines} lockedRates={pricing.lockedRates} latest={pricing.latest} paid={paid} />
          <div className="mb-3 hidden md:block">
            <div role="group" aria-label="Show quote as" className="inline-flex rounded-full bg-accent-soft/70 p-1">
              {(["sheet", "list"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={quoteMode === m}
                  onClick={() => chooseQuoteMode(m)}
                  className={`min-h-9 rounded-full px-4 text-sm font-semibold ${quoteMode === m ? "bg-surface shadow-soft" : "text-stone-500"}`}
                >
                  {m === "sheet" ? "Sheet" : "List"}
                </button>
              ))}
            </div>
          </div>
          {/* The sheet needs a wide screen; phones always get the list. */}
          <div className={quoteMode === "sheet" ? "hidden md:block" : "hidden"}>
            <PricingSheet
              project={project}
              lines={pricing.lines}
              itemTypes={pricing.itemTypes}
              products={pricing.products}
              vendors={vendors}
              designers={designers}
              locked={priced.locked}
              paid={paid}
              onOpenDetails={setLineOpen}
            />
          </div>
          <div className={quoteMode === "sheet" ? "md:hidden" : ""}>
            {pricing.lines.length === 0 ? (
              <EmptyList>No pricing yet. Add a line for each fabric, design, sample, production run or courier you’re quoting.</EmptyList>
            ) : (
              <PricingLinesTable lines={pricing.lines} locked={priced.locked} currency={priced.currency} names={names} paid={paid} onOpen={setLineOpen} />
            )}
          </div>
          <QuoteTotals project={project} lines={pricing.lines} lockedRates={pricing.lockedRates} latest={pricing.latest} names={names} paid={paid} />
          {pricing.lines.length > 0 && unlinkedExpenses > 0 ? (
            <p className="mt-2 text-xs text-muted">
              {unlinkedExpenses} expense{unlinkedExpenses === 1 ? "" : "s"} for this project {unlinkedExpenses === 1 ? "isn’t" : "aren’t"} linked to a quote line.{" "}
              <button type="button" onClick={() => setView("expenses")} className="font-semibold text-accent hover:underline">
                See expenses
              </button>
            </p>
          ) : null}
          <p className="mt-2 text-xs text-muted">Only you can see pricing and margins.</p>
        </>
      ) : null}

      {view === "expenses" ? (
        <>
          {expenses.length > 0 ? (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Select aria-label="Filter by category" value={category} onChange={(e) => setCategory(e.target.value)} className="w-full sm:w-56">
                <option value="">All categories</option>
                {categoryOptions.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </Select>
              <Select aria-label="Filter by vendor or designer" value={payee} onChange={(e) => setPayee(e.target.value)} className="w-full sm:w-56">
                <option value="">All vendors &amp; designers</option>
                {payeeOptions.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </Select>
              {expenseFiltered ? (
                <>
                  <span className="text-sm text-muted">
                    {formatMoney(totalOf(visibleExpenses))} of {formatMoney(spent)}
                  </span>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setCategory("");
                      setPayee("");
                    }}
                  >
                    Clear
                  </Button>
                </>
              ) : null}
            </div>
          ) : null}
          {expenses.length === 0 ? (
            <EmptyList>Nothing spent yet. Add fabric, printing, courier and other costs as they happen.</EmptyList>
          ) : visibleExpenses.length === 0 ? (
            <EmptyList>No expenses match these filters.</EmptyList>
          ) : (
            <Card>
              <ul>{visibleExpenses.map((e) => expenseRow(e, false))}</ul>
            </Card>
          )}
        </>
      ) : null}

      {project.notes ? (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-semibold text-muted">Notes</h2>
          <Card className="px-4 py-3 text-sm whitespace-pre-wrap">{project.notes}</Card>
        </section>
      ) : null}

      <Button variant="danger" className="mt-8" onClick={remove}>
        Delete project
      </Button>

      <TaskDetailPanel
        task={tasks.find((t) => t.id === selectedTaskId) ?? null}
        draft={selectedTaskId ? null : draft}
        context={context}
        onClose={() => {
          setSelectedTaskId(null);
          setDraft(null);
        }}
      />
      <PricingLineSheet
        open={lineOpen !== null}
        onClose={() => setLineOpen(null)}
        projectId={project.id}
        line={lineOpen && lineOpen !== "new" ? lineOpen : undefined}
        currency={priced.currency}
        itemTypes={pricing.itemTypes}
        products={pricing.products}
        detailNames={pricing.detailNames}
        locked={priced.locked}
        latest={pricing.latest?.rates ?? null}
        vendors={vendors}
        designers={designers}
        expenses={expenses}
        allocations={pricing.allocations}
        onAddPayment={addPayment}
        onOpenExpense={(e) => setExpenseOpen({ expense: e })}
        onLinkExpense={linkExpense}
      />
      <ExpenseSheet
        open={expenseOpen !== null}
        onClose={() => setExpenseOpen(null)}
        projectId={project.id}
        expense={expenseOpen?.expense}
        prefill={expenseOpen?.prefill}
        title={expenseOpen?.title}
        categories={categories}
        vendors={vendors}
        designers={designers}
        accounts={pricing.accounts}
        quote={pricing.lines.length > 0 ? quoteForPayments : null}
      />
      <Sheet open={editing} onClose={() => setEditing(false)} title="Edit project">
        {editing ? <EditProjectForm project={project} onClose={() => setEditing(false)} /> : null}
      </Sheet>
    </>
  );
}

function EditProjectForm({ project, onClose }: { project: Project; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      await updateRow("projects", project.id, {
        name: text(form, "name") ?? project.name,
        delivery_date: text(form, "delivery_date") ?? project.delivery_date,
        status: (text(form, "status") ?? project.status) as Project["status"],
        notes: text(form, "notes"),
      });
      toast("Project saved");
      router.refresh();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field label="Project name">
        <Input name="name" defaultValue={project.name} required />
      </Field>
      <Field label="Delivery date">
        <Input name="delivery_date" type="date" defaultValue={project.delivery_date} required />
      </Field>
      <Field label="Status">
        <Select name="status" defaultValue={project.status}>
          {PROJECT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {PROJECT_STATUS_LABEL[s]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Notes">
        <Textarea name="notes" defaultValue={project.notes ?? ""} rows={4} />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" className="w-full" disabled={pending}>
        {pending ? "Saving…" : "Save project"}
      </Button>
    </form>
  );
}
