import { test } from "node:test";
import assert from "node:assert/strict";
import { weekGrid, weekFrom, mondayOf, weekByDay } from "../src/lib/week-grid";
import type { CourseWork, WorkItem } from "../src/lib/family";

const item = (o: Partial<WorkItem>): WorkItem => ({
  id: "a", title: "A", courseId: "c1", courseName: "Math", kind: "online", points: 10,
  dueOn: null, dueAt: null, status: "notStarted", late: false, score: null, gradedAt: null, ...o,
});
const course = (id: string, items: WorkItem[]) => ({ course: { id, name: id.toUpperCase(), subject: null } as unknown as CourseWork["course"], whole: null, letter: null, items }) as CourseWork;

test("week grid: Mondays from any day, a bad ?week= falls back to this week", () => {
  assert.equal(mondayOf("2026-11-25"), "2026-11-23");
  assert.equal(mondayOf("2026-11-29"), "2026-11-23"); // Sunday belongs to the week before
  assert.equal(mondayOf("2026-11-23"), "2026-11-23");
  assert.equal(weekFrom("2026-12-03", "2026-11-25"), "2026-11-30");
  assert.equal(weekFrom("nonsense", "2026-11-25"), "2026-11-23");
  assert.equal(weekFrom("2026-13-45", "2026-11-25"), "2026-11-23");
  assert.equal(weekFrom(undefined, "2026-11-25"), "2026-11-23");
});

test("week grid: lessons and work land on their day; weekend work on Friday; tiles count the week", () => {
  const work = [
    course("c1", [
      item({ id: "mon", dueOn: "2026-11-23", status: "handedIn" }),
      item({ id: "sat", dueOn: "2026-11-28" }),
      item({ id: "late", dueOn: "2026-11-10", status: "overdue" }),
      item({ id: "next", dueOn: "2026-11-30" }),
    ]),
    course("c2", [item({ id: "wed", courseId: "c2", dueOn: "2026-11-25", status: "graded", score: 9 })]),
  ];
  const lessons = [
    { id: "l1", courseId: "c1", title: "Supply", day: "2026-11-24" },
    { id: "l2", courseId: "c2", title: "Other week", day: "2026-12-01" },
  ];
  const events = [{ id: "e1", courseId: "k", courseName: "Chess", title: "Meet", day: "2026-11-26", time: "15:30", place: "" }];
  const g = weekGrid(work, lessons, events, "2026-11-23", "2026-11-25");
  assert.deepEqual(g.days.map((x) => x.today), [false, false, true, false, false]);
  assert.deepEqual(g.rows[0].cells.map((c) => c.work.map((w) => w.id)), [["mon"], [], [], [], ["sat"]]);
  assert.deepEqual(g.rows[0].cells[1].lessons.map((l) => l.id), ["l1"]);
  assert.deepEqual(g.rows[1].cells[2].work.map((w) => w.id), ["wed"]);
  assert.equal(g.rows[1].cells.flatMap((c) => c.lessons).length, 0);
  assert.deepEqual(g.events.map((e) => e.length), [0, 0, 0, 1, 0]);
  assert.deepEqual(g.late.map((i) => i.id), ["late"]);
  assert.equal(g.due, 3); // mon, sat, wed
  assert.equal(g.dueIn, 2); // handed in + graded
  // Just work: no lessons.
  assert.equal(weekGrid(work, lessons, events, "2026-11-23", "2026-11-25", { workOnly: true }).rows[0].cells[1].lessons.length, 0);
});

test("week by day: phones get one block per day with only the classes that have something", () => {
  const work = [
    course("c1", [item({ id: "mon", dueOn: "2026-11-23" }), item({ id: "sat", dueOn: "2026-11-28" })]),
    course("c2", [item({ id: "wed", courseId: "c2", dueOn: "2026-11-25" })]),
  ];
  const lessons = [{ id: "l1", courseId: "c2", title: "Supply", day: "2026-11-23" }];
  const events = [{ id: "e1", courseId: "k", courseName: "Chess", title: "Meet", day: "2026-11-26", time: "15:30", place: "" }];
  const days = weekByDay(weekGrid(work, lessons, events, "2026-11-23", "2026-11-25"));
  assert.deepEqual(days.map((x) => x.day), ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"]);
  assert.deepEqual(days.map((x) => x.today), [false, false, true, false, false]);
  assert.deepEqual(days[0].classes.map((c) => [c.courseId, c.work.map((w) => w.id), c.lessons.map((l) => l.id)]), [["c1", ["mon"], []], ["c2", [], ["l1"]]]);
  assert.equal(days[1].classes.length, 0);
  assert.deepEqual(days[2].classes.map((c) => c.courseId), ["c2"]);
  assert.deepEqual(days[3].events.map((e) => e.id), ["e1"]);
  assert.deepEqual(days[4].classes.map((c) => c.work.map((w) => w.id)), [["sat"]]);
});
