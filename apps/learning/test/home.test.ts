import { test } from "node:test";
import assert from "node:assert/strict";
import { greeting, hourIn, firstName, toGrade, newByCourse, workRows, newestFeedback, childCard, scoreText } from "../src/lib/home-view";
import type { CourseWork, WorkItem } from "../src/lib/family";
import type { Post } from "../src/lib/updates";
import { dict } from "../src/lib/i18n";

const NOW = new Date("2026-11-24T15:00:00Z"); // 10:00 in New York
const item = (o: Partial<WorkItem>): WorkItem => ({
  id: "a", title: "Essay", courseId: "c1", courseName: "English", kind: "online", points: 20,
  dueOn: null, dueAt: null, status: "notStarted", late: false, score: null, gradedAt: null, ...o,
});
const work = (items: WorkItem[]): CourseWork[] => [{ course: {} as CourseWork["course"], whole: null, letter: null, items }];

test("home: greeting by the school's hour, first names", () => {
  assert.equal(greeting(7), "homeMorning");
  assert.equal(greeting(12), "homeAfternoon");
  assert.equal(greeting(18), "homeEvening");
  assert.equal(hourIn("America/New_York", NOW), 10);
  assert.equal(firstName("  Ana María López "), "Ana");
});

test("home: To grade counts every hand-in and the oldest wait by due date", () => {
  const g = toGrade([
    { kind: "grade", id: "1", title: "A", courseId: "c", courseName: "C", count: 3, dueAt: "2026-11-20T15:00:00Z" },
    { kind: "grade", id: "2", title: "B", courseId: "c", courseName: "C", count: 2, dueAt: null },
    { kind: "grade", id: "3", title: "C", courseId: "c", courseName: "C", count: 1, dueAt: "2026-11-30T15:00:00Z" },
  ], NOW);
  assert.deepEqual(g, { count: 6, oldestDays: 4 });
  assert.deepEqual(toGrade([], NOW), { count: 0, oldestDays: null });
});

test("home: new updates counted per class, in each class a post went to", () => {
  const p = (places: Post["places"]) => ({ places } as Post);
  const m = newByCourse([
    p([{ postId: "1", courseId: "x", courseName: "", unread: true, comments: 0 }, { postId: "2", courseId: "y", courseName: "", unread: true, comments: 0 }]),
    p([{ postId: "3", courseId: "x", courseName: "", unread: false, comments: 0 }]),
    p([{ postId: "4", courseId: null, courseName: "", unread: true, comments: 0 }]),
  ]);
  assert.deepEqual([...m.entries()].sort(), [["x", 1], ["y", 1]]);
});

test("home: a student's work rows say when and give one button", () => {
  const items = [
    item({ id: "late", status: "overdue", dueAt: "2026-11-20T20:00:00Z" }),
    item({ id: "miss", status: "missing", dueAt: "2026-11-18T20:00:00Z" }),
    item({ id: "quiz", kind: "quiz", dueAt: "2026-11-24T20:00:00Z" }),
    item({ id: "draft", status: "working", dueAt: "2026-11-26T20:00:00Z" }),
    item({ id: "later", dueAt: "2026-11-27T20:00:00Z" }),
  ];
  const t = (i: WorkItem) => ({ id: i.id, title: i.title, courseId: i.courseId, courseName: i.courseName, dueAt: i.dueAt, status: i.status });
  const rows = workRows({ overdue: [t(items[0]), t(items[1])], upcoming: items.slice(2).map(t) }, work(items), "2026-11-24", "America/New_York");
  assert.deepEqual(rows.map((r) => [r.id, r.when, r.action]), [
    ["late", "late", "handIn"], ["miss", "missing", "handIn"], ["quiz", "today", "startQuiz"], ["draft", "due", "keepGoing"], ["later", "due", "open"],
  ]);
  assert.equal(workRows({ overdue: [], upcoming: items.map(t) }, work(items), "2026-11-24", "America/New_York", 2).length, 2);
});

test("home: new feedback is the newest released grade from the last week", () => {
  const w = work([
    item({ id: "old", status: "graded", score: 15, gradedAt: "2026-11-10T12:00:00Z" }),
    item({ id: "new", status: "graded", score: 18, gradedAt: "2026-11-23T12:00:00Z" }),
    item({ id: "unreleased", status: "graded", score: null, gradedAt: "2026-11-24T12:00:00Z" }),
  ]);
  assert.equal(newestFeedback(w, NOW)?.id, "new");
  assert.equal(scoreText(newestFeedback(w, NOW)!), "18/20");
  assert.equal(newestFeedback(work([item({ status: "graded", score: 1, gradedAt: "2026-11-01T00:00:00Z" })]), NOW), null);
});

test("home: a child's card counts missing work, what's due this week, the latest grade", () => {
  const items = [
    item({ id: "m", status: "missing", dueAt: "2026-11-19T20:00:00Z" }),
    item({ id: "d1", dueAt: "2026-11-26T20:00:00Z" }),
    item({ id: "h", status: "handedIn", dueAt: "2026-11-25T20:00:00Z" }),
    item({ id: "g", status: "graded", score: 9, points: 10, gradedAt: "2026-11-22T12:00:00Z" }),
  ];
  const c = childCard(work(items), { dueThisWeek: [items[1], items[2]] }, NOW);
  assert.equal(c.missing, 1);
  assert.equal(c.dueThisWeek, 1); // handed in doesn't count
  assert.equal(c.latest?.id, "g");
  assert.equal(c.note.kind, "missing");
  const clear = childCard(work([items[1]]), { dueThisWeek: [items[1]] }, NOW);
  assert.equal(clear.note.kind, "next");
  assert.equal(childCard(work([]), { dueThisWeek: [] }, NOW).note.kind, "clear");
});

test("i18n: the home strings have Spanish", () => {
  const en = dict("en"), es = dict("es");
  const keys = Object.keys(en).filter((k) => k.startsWith("home") && !["homeTitle", "homeClasses", "homeTools"].includes(k)) as (keyof typeof en)[];
  assert.ok(keys.length >= 40);
  for (const k of keys) assert.notEqual(es[k], en[k], `${k} has no Spanish`);
});

test("admin glance: attendance taken of classes, live classes once each, teachers with a plan", async () => {
  const { adminGlance } = await import("../src/lib/admin-glance");
  assert.deepEqual(adminGlance([{ taken: true }, { taken: false }, { taken: true }], ["a", "a", "b"], [{ empty: false }, { empty: true }]),
    { attendance: { taken: 2, of: 3 }, live: 2, plans: { done: 1, of: 2 } });
  assert.deepEqual(adminGlance([], [], []), { attendance: { taken: 0, of: 0 }, live: 0, plans: { done: 0, of: 0 } });
});
