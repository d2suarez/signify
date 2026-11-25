import { test } from "node:test";
import assert from "node:assert/strict";
import { gradesSummary, levelFill, pickPerson } from "../src/lib/grades-view";
import type { CourseWork, WorkItem } from "../src/lib/family";

const item = (o: Partial<WorkItem>): WorkItem => ({
  id: "a", title: "A", courseId: "c1", courseName: "Math", kind: "online", points: 10,
  dueOn: null, dueAt: null, status: "notStarted", late: false, score: null, gradedAt: null, ...o,
});
const course = (id: string, items: WorkItem[]) => ({ course: { id } as CourseWork["course"], whole: null, letter: null, items }) as CourseWork;

test("grades page: missing work oldest first, this week's work and what's in, new feedback newest first", () => {
  const now = new Date("2026-11-25T15:00:00Z"); // a Wednesday
  const work = [
    course("c1", [
      item({ id: "m2", status: "overdue", dueOn: "2026-11-20", dueAt: "2026-11-20T23:59:00Z" }),
      item({ id: "m1", status: "missing", dueOn: "2026-11-10", dueAt: "2026-11-10T23:59:00Z" }),
      item({ id: "w1", status: "handedIn", dueOn: "2026-11-24" }),
      item({ id: "w2", status: "notStarted", dueOn: "2026-11-29" }),
      item({ id: "g1", status: "graded", score: 9, gradedAt: "2026-11-24T10:00:00Z" }),
    ]),
    course("c2", [
      item({ id: "g2", courseId: "c2", status: "graded", score: 8, gradedAt: "2026-11-25T10:00:00Z" }),
      item({ id: "old", courseId: "c2", status: "graded", score: 7, gradedAt: "2026-11-01T10:00:00Z" }),
      item({ id: "next", courseId: "c2", status: "notStarted", dueOn: "2026-11-30" }),
    ]),
  ];
  const s = gradesSummary(work, "2026-11-25", now);
  assert.deepEqual(s.missing.map((i) => i.id), ["m1", "m2"]);
  assert.equal(s.dueThisWeek, 2); // Mon 24 to Sun 29; Mon 30 is next week
  assert.equal(s.dueHandedIn, 1);
  assert.deepEqual(s.feedback.map((i) => i.id), ["g2", "g1"]); // the 1 Nov grade is too old
  assert.deepEqual(s.newByCourse, { c1: 1, c2: 1 });
});

test("grades page: level bars fill to the nearest whole level, never past the top", () => {
  assert.equal(levelFill(null, 4), 0);
  assert.equal(levelFill(2.4, 4), 2);
  assert.equal(levelFill(2.6, 4), 3);
  assert.equal(levelFill(9, 4), 4);
  assert.equal(levelFill(-1, 4), 0);
  assert.equal(levelFill(NaN, 4), 0);
});

test("grades page: ?who= picks only one of the viewer's own people", () => {
  const people = [{ id: "me" }, { id: "kid" }];
  assert.equal(pickPerson(people, "kid")?.id, "kid");
  assert.equal(pickPerson(people, "stranger")?.id, "me");
  assert.equal(pickPerson(people, undefined)?.id, "me");
  assert.equal(pickPerson([], "kid"), null);
});

test("hand-in steps: each status lands on its step", async () => {
  const { handInStep } = await import("../src/lib/hand-in-view");
  assert.equal(handInStep("notStarted"), 0);
  assert.equal(handInStep("overdue"), 0);
  assert.equal(handInStep("missing"), 0);
  assert.equal(handInStep("working"), 1);
  assert.equal(handInStep("handedIn"), 2);
  assert.equal(handInStep("graded"), 3);
  assert.equal(handInStep("exempt"), 3);
});

test("grading queue: grouped by class, most waiting first, oldest due first", async () => {
  const { gradingGroups } = await import("../src/lib/grading-view");
  const t = (id: string, courseId: string, count: number, dueAt: string | null) => ({ kind: "grade" as const, id, title: id, courseId, courseName: courseId.toUpperCase(), count, dueAt });
  const r = gradingGroups([t("a", "c1", 2, "2026-11-20T00:00:00Z"), t("b", "c2", 5, null), t("c", "c1", 1, "2026-11-10T00:00:00Z"), t("d", "c2", 1, "2026-11-01T00:00:00Z")]);
  assert.equal(r.total, 9);
  assert.deepEqual(r.groups.map((g) => [g.courseId, g.count]), [["c2", 6], ["c1", 3]]);
  assert.deepEqual(r.groups[0].tasks.map((x) => x.id), ["d", "b"]);
  assert.deepEqual(r.groups[1].tasks.map((x) => x.id), ["c", "a"]);
  assert.deepEqual(gradingGroups([]), { total: 0, groups: [] });
});
