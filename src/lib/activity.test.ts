import { describe, expect, it } from "vitest";
import { buildActivity, groupByMonth, nextOpenTask, parseView } from "./activity";

const task = (id: string, start: string, created = "2026-11-01T00:00:00Z") => ({ id, start_date: start, created_at: created });
const line = (id: string, created: string) => ({ id, created_at: created });
const expense = (id: string, spent: string, created = "2026-11-01T00:00:00Z") => ({ id, spent_on: spent, created_at: created });

describe("buildActivity", () => {
  it("mixes the three kinds, newest date first", () => {
    const items = buildActivity(
      [task("t1", "2026-12-18"), task("t2", "2026-12-12")],
      [line("q1", "2026-11-28T10:00:00Z")],
      [expense("e1", "2026-12-03")],
    );
    expect(items.map((i) => i.id)).toEqual(["t1", "t2", "e1", "q1"]);
    expect(items.map((i) => i.kind)).toEqual(["task", "task", "expense", "quote"]);
  });

  it("dates quote lines by the day they were added", () => {
    const [item] = buildActivity([], [line("q1", "2026-11-28T23:00:00Z")], []);
    expect(item.date).toBe("2026-11-28");
  });

  it("puts the most recently added first on the same day", () => {
    const items = buildActivity([], [], [expense("old", "2026-12-03", "2026-12-03T08:00:00Z"), expense("new", "2026-12-03", "2026-12-03T09:00:00Z")]);
    expect(items.map((i) => i.id)).toEqual(["new", "old"]);
  });

  it("is empty with nothing recorded", () => {
    expect(buildActivity([], [], [])).toEqual([]);
  });
});

describe("groupByMonth", () => {
  it("groups consecutive items by month", () => {
    const groups = groupByMonth([{ date: "2026-12-18" }, { date: "2026-12-03" }, { date: "2026-11-28" }]);
    expect(groups.map((g) => [g.month, g.items.length])).toEqual([
      ["2026-12", 2],
      ["2026-11", 1],
    ]);
  });
});

describe("nextOpenTask", () => {
  it("picks the earliest unfinished task", () => {
    const tasks = [
      { title: "Ship", status: "not_started", start_date: "2026-12-18", end_date: "2026-12-18" },
      { title: "Research", status: "done", start_date: "2026-11-01", end_date: "2026-11-03" },
      { title: "Review", status: "in_progress", start_date: "2026-12-10", end_date: "2026-12-12" },
    ];
    expect(nextOpenTask(tasks)?.title).toBe("Review");
  });

  it("is undefined when everything is done", () => {
    expect(nextOpenTask([{ title: "A", status: "done", start_date: "2026-12-01", end_date: "2026-12-01" }])).toBeUndefined();
  });
});

describe("parseView", () => {
  it("accepts known views and falls back to all", () => {
    expect(parseView("quote")).toBe("quote");
    expect(parseView("nope")).toBe("all");
    expect(parseView(undefined)).toBe("all");
  });
});
