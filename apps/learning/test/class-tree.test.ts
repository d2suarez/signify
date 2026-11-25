import { test } from "node:test";
import assert from "node:assert/strict";
import { folderCounts, countText, doneText, openPath, classWeek, presentToday, dueSoon } from "../src/lib/class-tree";

// Redesign Phase 3: the class page's folder tree, This week and Present today.

const W = { item: "item", items: "items", folder: "folder", folders: "folders", empty: "Empty" };
const folders = [
  { id: "a", parentId: null }, { id: "a1", parentId: "a" }, { id: "a2", parentId: "a" },
  { id: "a2x", parentId: "a2" }, { id: "b", parentId: null },
];

test("folder counts: direct items and direct folders only", () => {
  const items: Record<string, number> = { a: 3, a1: 4, a2: 1, a2x: 1 };
  const n = (id: string) => items[id] ?? 0;
  assert.deepEqual(folderCounts("a", folders, n), { items: 3, folders: 2 });
  assert.deepEqual(folderCounts("a2", folders, n), { items: 1, folders: 1 });
  assert.deepEqual(folderCounts("b", folders, n), { items: 0, folders: 0 });
});

test("count text: singular, plural, both, empty", () => {
  assert.equal(countText({ items: 3, folders: 2 }, W), "3 items · 2 folders");
  assert.equal(countText({ items: 1, folders: 0 }, W), "1 item");
  assert.equal(countText({ items: 0, folders: 1 }, W), "1 folder");
  assert.equal(countText({ items: 0, folders: 0 }, W), "Empty");
});

test("done text: n of m, all done, nothing for no work", () => {
  const w = { of: "{n} of {m} done", allDone: "All done" };
  assert.equal(doneText([true, false, true, false], w), "2 of 4 done");
  assert.equal(doneText([true, true], w), "All done");
  assert.equal(doneText([], w), null);
});

test("open path: the folder and every folder above it; unknown ids and loops stop", () => {
  assert.deepEqual(openPath("a2x", folders), ["a2x", "a2", "a"]);
  assert.deepEqual(openPath("b", folders), ["b"]);
  assert.deepEqual(openPath("zzz", folders), []);
  assert.deepEqual(openPath("x", [{ id: "x", parentId: "y" }, { id: "y", parentId: "x" }]), ["x", "y"]);
});

test("class week: Monday to Friday, today marked, weekends show next week", () => {
  const lessons = [{ id: "l1", title: "Cells", plannedFor: "2026-11-24" }, { id: "l2", title: "Later", plannedFor: "2026-12-07" }, { id: "l3", title: "No day", plannedFor: null }];
  const work = [{ id: "w1", title: "Lab", dueOn: "2026-11-25" }, { id: "w2", title: "None", dueOn: null }];
  const week = classWeek("2026-11-24", lessons, work); // a Tuesday
  assert.deepEqual(week.map((d) => d.day), ["2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27"]);
  assert.deepEqual(week.map((d) => d.today), [false, true, false, false, false]);
  assert.deepEqual(week[1].lessons.map((l) => l.id), ["l1"]);
  assert.deepEqual(week[2].due.map((a) => a.id), ["w1"]);
  assert.equal(week.flatMap((d) => d.lessons).length, 1);
  // Saturday: the next school week, nothing marked today.
  const sat = classWeek("2026-11-28", lessons, work);
  assert.equal(sat[0].day, "2026-11-30");
  assert.ok(sat.every((d) => !d.today));
});

test("present today: the live lesson wins, else today's first planned lesson, else none", () => {
  const ls = [{ id: "x", plannedFor: "2026-11-20" }, { id: "y", plannedFor: "2026-11-24" }, { id: "z", plannedFor: "2026-11-24" }];
  assert.deepEqual(presentToday(ls, "2026-11-24", "x"), { lesson: ls[0], live: true });
  assert.deepEqual(presentToday(ls, "2026-11-24", null), { lesson: ls[1], live: false });
  assert.deepEqual(presentToday(ls, "2026-11-24", "gone"), { lesson: ls[1], live: false });
  assert.equal(presentToday(ls, "2026-11-25", null), null);
});

test("due soon: not done, overdue first, within a week, at most four", () => {
  const now = new Date("2026-11-24T15:00:00Z");
  const work = [
    { id: "late", dueAt: "2026-11-20T04:59:00Z", done: false },
    { id: "done", dueAt: "2026-11-25T04:59:00Z", done: true },
    { id: "tom", dueAt: "2026-11-25T04:59:00Z", done: false },
    { id: "far", dueAt: "2026-12-15T04:59:00Z", done: false },
    { id: "none", dueAt: null, done: false },
    { id: "fri", dueAt: "2026-11-28T04:59:00Z", done: false },
  ];
  assert.deepEqual(dueSoon(work, now).map((a) => a.id), ["late", "tom", "fri"]);
  assert.equal(dueSoon(work, now, 7, 1).length, 1);
});

test("class tabs: teacher Work first and Calendar last; clubs lose grading tabs; students get Work · Attendance · Calendar", async () => {
  const { courseTabs } = await import("../src/lib/class-tree");
  const { dict } = await import("../src/lib/i18n");
  const d = dict("en");
  const keys = (who: { student: boolean; club: boolean }) => courseTabs("c1", d, who).map((t) => t.key);
  assert.deepEqual(keys({ student: false, club: false }), ["plan", "planner", "gradebook", "attendance", "standards", "settings", "calendar"]);
  assert.equal(courseTabs("c1", d, { student: false, club: false })[0].label, "Work");
  assert.deepEqual(keys({ student: false, club: true }), ["plan", "planner", "attendance", "calendar"]);
  const st = courseTabs("c1", d, { student: true, club: false });
  assert.deepEqual(st.map((t) => t.href), ["/courses/c1", "/courses/c1/my-attendance", "/courses/c1/calendar"]);
  assert.equal(dict("es").classWork, "Trabajo");
});
