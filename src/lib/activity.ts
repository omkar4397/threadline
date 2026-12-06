// The project page's combined list: tasks, quote lines and expenses in one
// list by date, newest first, grouped by month.

export type ActivityKind = "task" | "quote" | "expense";
export type ProjectView = "all" | "tasks" | "quote" | "expenses";

export const PROJECT_VIEWS: ProjectView[] = ["all", "tasks", "quote", "expenses"];

export function parseView(value: string | string[] | undefined): ProjectView {
  return PROJECT_VIEWS.includes(value as ProjectView) ? (value as ProjectView) : "all";
}

type TaskLike = { id: string; start_date: string; created_at: string };
type LineLike = { id: string; created_at: string };
type ExpenseLike = { id: string; spent_on: string; created_at: string };

export type ActivityItem<T extends TaskLike, L extends LineLike, E extends ExpenseLike> =
  | { kind: "task"; id: string; date: string; created: string; task: T }
  | { kind: "quote"; id: string; date: string; created: string; line: L }
  | { kind: "expense"; id: string; date: string; created: string; expense: E };

/**
 * A task is dated by its start, an expense by when it was spent, and a quote
 * line by the day it was added. Newest first; on the same day, the most
 * recently added comes first.
 */
export function buildActivity<T extends TaskLike, L extends LineLike, E extends ExpenseLike>(
  tasks: T[],
  lines: L[],
  expenses: E[],
): ActivityItem<T, L, E>[] {
  const items: ActivityItem<T, L, E>[] = [
    ...tasks.map((task) => ({ kind: "task" as const, id: task.id, date: task.start_date, created: task.created_at, task })),
    ...lines.map((line) => ({ kind: "quote" as const, id: line.id, date: line.created_at.slice(0, 10), created: line.created_at, line })),
    ...expenses.map((expense) => ({ kind: "expense" as const, id: expense.id, date: expense.spent_on, created: expense.created_at, expense })),
  ];
  return items.sort((a, b) => b.date.localeCompare(a.date) || b.created.localeCompare(a.created));
}

/** Consecutive items of the same month, keyed by "YYYY-MM". Expects sorted input. */
export function groupByMonth<I extends { date: string }>(items: I[]): { month: string; items: I[] }[] {
  const groups: { month: string; items: I[] }[] = [];
  for (const item of items) {
    const month = item.date.slice(0, 7);
    const last = groups.at(-1);
    if (last && last.month === month) last.items.push(item);
    else groups.push({ month, items: [item] });
  }
  return groups;
}

/** The first unfinished task by date, for the overview card. */
export function nextOpenTask<T extends { status: string; start_date: string; end_date: string; title: string }>(tasks: T[]): T | undefined {
  return tasks
    .filter((t) => t.status !== "done")
    .sort((a, b) => a.start_date.localeCompare(b.start_date) || a.end_date.localeCompare(b.end_date) || a.title.localeCompare(b.title))[0];
}
