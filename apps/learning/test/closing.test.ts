import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { openPglite, migrate, useDb, type Db } from "../src/lib/db";
import { myCourses, type MyCourse } from "../src/lib/courses";
import { archiveAssignment, createAssignment, getAssignment, saveAssignment, type Assignment } from "../src/lib/assignments";
import { addCategory, deleteCategory, deletePeriod, gradesFor, listCategories, savePeriod, setGrade, setWeighted, updateCategory, type Period } from "../src/lib/grades";
import { assignmentPenalties, buildGradebook, factsCsv, type Student } from "../src/lib/gradebook";
import { courseWork } from "../src/lib/family";
import { addStandard, saveStandardsSettings, setGradingMode } from "../src/lib/standards";
import { saveClosing, saveLate, saveScales, schoolClosing } from "../src/lib/school-grading";
import { DEFAULT_SCALES } from "../src/lib/grade-scale";
import { saveAttempt, scoreQuestion, startAttempt, syncGrade, attemptsOf, regradeQuiz } from "../src/lib/quiz-store";
import { catchUpQuizzes } from "../src/lib/quiz-catchup";
import { applyToolScores } from "../src/lib/lti-platform-ags";
import { teacherTasks } from "../src/lib/tasks";
import { commitImport } from "../src/lib/cc-import";
import { undoImport } from "../src/lib/organize";
import { copyContent } from "../src/lib/sections";
import { createGroupSet } from "../src/lib/group-sets";
import { gradeTargets } from "../src/lib/group-work";
import type { Viewer } from "../src/lib/updates";
import {
  answerRequest, askReopen, changeFinal, closeAgain, closePeriod, finalHistory, lastExport, lastRequest, markFinalsSeen, periodClasses,
  recordExport, reopenClass, settle, teacherNotices, timesOpened, waitingRequests, withdrawRequest, type Actor,
} from "../src/lib/closing";
import { closingDue, settleIfDue } from "../src/lib/closing-due";
import { listCloses, lockCheck, PeriodClosedError } from "../src/lib/period-lock";
import { around, autoCloses, changedSince, cleanReason, inside, normalizeClosing, parsePercent } from "../src/lib/closing-rules";

/** Closing a quarter (migration 049): saved finals, the lock on every way a grade is written, opening again, requests. */

let db: Db;
before(async () => {
  db = await openPglite("memory://");
  await migrate(db, path.join(__dirname, "..", "migrations"));
  useDb(db);
});
after(() => db.close());

const STUDENTS: Student[] = [
  { id: "stu-1", name: "Ana Diaz", sortKey: "diaz\u0000ana", factsName: "Diaz, Ana" },
  { id: "stu-2", name: "Ben Ortiz", sortKey: "ortiz\u0000ben", factsName: "Ortiz, Ben" },
];
const ROSTER = new Set(["stu-1", "stu-2"]);
const day = (d: string) => ({ dueOn: d, dueAt: `${d}T20:00:00.000Z` });
const DONE = "2026-12-31";

let n = 0;
/** A school of its own, so one test's closed periods never lock another's work. */
async function school() {
  const tenantId = `school-${++n}`;
  const T = { tenantId, userId: "teacher-1" };
  const admin: Actor = { tenantId, id: "admin-1", name: "Pat Admin", admin: true };
  const teacher: Actor = { tenantId, id: "teacher-1", name: "Sam Teacher", admin: false };
  const period = async (name: string, startsOn: string, endsOn: string, parentId: string | null = null): Promise<Period> => {
    const r = await savePeriod(tenantId, null, { name, startsOn, endsOn, parentId });
    assert.ok(r.ok);
    return r.period;
  };
  const course = async (): Promise<MyCourse> => (await myCourses(tenantId, [{ id: `cl${++n}`, name: `Course ${n}`, role: "teacher" }], "teacher-1"))[0];
  const work = async (courseId: string, extra: Record<string, unknown> = {}): Promise<Assignment> => {
    const a = await createAssignment(T, courseId, { title: `Work ${++n}`, kind: (extra.kind as string) ?? "online" });
    const r = await saveAssignment(T, a.id, { baseVersion: a.version, published: true, gradesReleased: true, points: 100, ...extra });
    assert.ok(r.ok);
    return r.assignment;
  };
  const score = async (a: Assignment, one: unknown, two: unknown = null) => {
    for (const [id, s] of [["stu-1", one], ["stu-2", two]] as const) {
      if (s === null) continue;
      assert.ok((await setGrade(T, a, id, ROSTER, typeof s === "object" ? s as object : { score: s })).ok);
    }
  };
  const book = (courseId: string, p: Period | null, o = {}) => buildGradebook(T, courseId, STUDENTS, p, o);
  const wholes = async (courseId: string, p: Period, o = {}) => (await book(courseId, p, o)).rows.map((r) => r.whole);
  return { tenantId, T, admin, teacher, period, course, work, score, book, wholes };
}
type School = Awaited<ReturnType<typeof school>>;

/** One class, Q1 with one graded piece of work, closed. */
async function closedQuarter(s: School) {
  const q1 = await s.period("Q1", "2026-08-10", "2026-10-10");
  const c = await s.course();
  const a = await s.work(c.id, day("2026-09-01"));
  await s.score(a, 80, 91);
  assert.ok((await closePeriod(s.admin, q1.id, DONE)).ok);
  return { q1, c, a };
}

/** Pretends a reopening's time ran out. */
const runOut = (tenantId: string) => db.query("UPDATE period_reopenings SET until = now() - interval '1 minute' WHERE tenant_id = $1 AND closed_at IS NULL", [tenantId]);

// ---------- the rules ----------

test("closing rules: grace days, reasons, percents and what shares a period's days", () => {
  assert.deepEqual(normalizeClosing({ graceDays: "900", auto: "yes" }), { graceDays: 60, auto: false, changedOn: null });
  assert.deepEqual(normalizeClosing({}), { graceDays: 7, auto: false, changedOn: null });
  assert.equal(cleanReason("  \n "), null);
  assert.equal(parsePercent(""), null);
  assert.equal(parsePercent("88,5%"), 88.5);
  for (const bad of ["abc", "-1", "201"]) assert.equal(parsePercent(bad), "bad");
  const p = (id: string, startsOn: string, endsOn: string, parentId: string | null = null) => ({ id, name: id, startsOn, endsOn, parentId, depth: 0 });
  const all = [p("s1", "2026-08-01", "2026-12-20"), p("q1", "2026-08-01", "2026-10-10", "s1"), p("q2", "2026-10-11", "2026-12-20", "s1"), p("s2", "2027-01-05", "2027-05-30")];
  assert.deepEqual(inside(all, all[0]).map((x) => x.id), ["q1", "q2"]);
  assert.deepEqual(around(all, all[1]).map((x) => x.id), ["s1", "q1"]);
});

test("automatic closing: off unless the school turned it on, and never for a period already past when it did", () => {
  const p = { endsOn: "2026-10-10" };
  assert.equal(autoCloses(p, null, { graceDays: 7, auto: false, changedOn: "2026-09-01" }, "2027-01-01"), false);
  assert.equal(autoCloses(p, null, { graceDays: 7, auto: true, changedOn: null }, "2027-01-01"), false);
  const on = { graceDays: 7, auto: true, changedOn: "2026-10-01" };
  assert.equal(autoCloses(p, null, on, "2026-10-17"), false, "the last grace day is the teachers'");
  assert.equal(autoCloses(p, null, on, "2026-10-18"), true);
  assert.equal(autoCloses(p, null, { ...on, changedOn: "2026-12-01" }, "2026-12-02"), false, "already past when turned on");
  assert.equal(autoCloses(p, "2026-12-01", on, "2026-12-02"), false, "old dates typed in later");
});

test("changed since export: compares what the file said", () => {
  assert.equal(changedSince(null, "a", { whole: 80, letter: "B" }), false, "nothing was exported");
  assert.equal(changedSince({ a: { whole: 80, letter: "B" } }, "a", { whole: 80, letter: "B" }), false);
  assert.equal(changedSince({ a: { whole: 80, letter: "B" } }, "a", { whole: 81, letter: "B" }), true);
});

// ---------- nothing changes until a period is closed ----------

test("an open period is worked out as before, and closing saves exactly those grades", async () => {
  const s = await school();
  const q1 = await s.period("Q1", "2026-08-10", "2026-10-10"), q2 = await s.period("Q2", "2026-10-11", "2026-12-20");
  const c = await s.course(), other = await s.course();
  await setWeighted(s.T, c.id, true);
  await addCategory(s.T, c.id, "Tests", 70, 1); await addCategory(s.T, c.id, "Homework", 30, 0);
  const [tests, hw] = await listCategories(s.T, c.id);
  for (const [cat, d, one, two] of [[tests.id, "2026-09-01", 71, 88], [tests.id, "2026-09-08", 93, 64], [hw.id, "2026-09-10", { flag: "missing" }, { score: 50, flag: "late" }]] as const) {
    await s.score(await s.work(c.id, { ...day(d), categoryId: cat }), one, two);
  }
  await s.score(await s.work(c.id, { ...day("2026-11-02"), categoryId: tests.id }), 100, 40);
  await s.score(await s.work(other.id, day("2026-11-02")), 77, 78);

  const plain = await s.book(c.id, q1), live = await s.book(c.id, q1, { live: true });
  assert.equal(plain.closed, null);
  assert.deepEqual(live, plain, "the new option changes nothing while a period is open");
  const files = async () => [factsCsv(await s.book(c.id, q1)), factsCsv(await s.book(c.id, q2)), factsCsv(await s.book(c.id, null)), factsCsv(await s.book(other.id, q2))];
  const before = await files();
  const grades = await db.query("SELECT * FROM grades WHERE tenant_id = $1 ORDER BY assignment_id, student_id", [s.tenantId]);

  const r = await closePeriod(s.admin, q1.id, DONE);
  assert.deepEqual(r, { ok: true, closed: ["Q1"], classes: 1 });
  const shut = await s.book(c.id, q1);
  assert.equal(shut.closed?.state, "closed");
  assert.deepEqual(shut.rows.map((x) => [x.grade.percent, x.letter, x.gpa, x.grade.byCategory, x.grade.dropped]),
    plain.rows.map((x) => [x.grade.percent, x.letter, x.gpa, x.grade.byCategory, x.grade.dropped]));
  assert.deepEqual(await files(), before, "every FACTS file, byte for byte");
  assert.deepEqual(await db.query("SELECT * FROM grades WHERE tenant_id = $1 ORDER BY assignment_id, student_id", [s.tenantId]), grades, "no grade was touched");
});

test("closing: admins only, not before the last day, once; another school's period is not found", async () => {
  const s = await school(), far = await school();
  const q1 = await s.period("Q1", "2026-08-10", "2026-10-10");
  assert.deepEqual(await closePeriod(s.teacher, q1.id, DONE), { ok: false, reason: "forbidden" });
  assert.deepEqual(await closePeriod(far.admin, q1.id, DONE), { ok: false, reason: "missing" });
  assert.deepEqual(await closePeriod(s.admin, q1.id, "2026-10-09"), { ok: false, reason: "early" });
  assert.ok((await closePeriod(s.admin, q1.id, "2026-10-10")).ok, "the last day is fine");
  assert.deepEqual(await closePeriod(s.admin, q1.id, DONE), { ok: false, reason: "already" });
  // Its dates are fixed now, it can't be deleted, and nothing new goes inside it.
  assert.deepEqual(await savePeriod(s.tenantId, q1.id, { name: "Q1", startsOn: "2026-08-10", endsOn: "2026-11-10" }), { ok: false, reason: "closed" });
  assert.ok((await savePeriod(s.tenantId, q1.id, { name: "Quarter 1", startsOn: "2026-08-10", endsOn: "2026-10-10" })).ok, "a new name is fine");
  assert.equal(await deletePeriod(s.tenantId, q1.id), false);
});

// ---------- finals stay put ----------

test("a saved final stays put when weights, drop lowest, the scale and the late policy change", async () => {
  const s = await school();
  const q1 = await s.period("Q1", "2026-08-10", "2026-10-10");
  const c = await s.course();
  await setWeighted(s.T, c.id, true);
  await addCategory(s.T, c.id, "Tests", 50, 0); await addCategory(s.T, c.id, "Homework", 50, 0);
  const [tests, hw] = await listCategories(s.T, c.id);
  const paper = await s.work(c.id, { ...day("2026-09-01"), categoryId: tests.id, kind: "offline" });
  await s.score(paper, { score: 90, flag: "late" }, 60);
  await s.score(await s.work(c.id, { ...day("2026-09-02"), categoryId: hw.id }), 70, 100);
  const was = factsCsv(await s.book(c.id, q1));
  assert.ok((await closePeriod(s.admin, q1.id, DONE)).ok);

  assert.ok(await updateCategory(s.T, c.id, tests.id, "Tests", 90, 2));
  await setWeighted(s.T, c.id, false);
  const scales = structuredClone(DEFAULT_SCALES);
  for (const b of scales.bands) b.rows = [{ letter: "P", min: 1, gpa: 4 }, { letter: "N", min: 0, gpa: 0 }];
  assert.ok((await saveScales(s.T, scales, 0)).ok);
  assert.ok((await saveLate(s.T, { rules: [{ name: "Late", kind: "flat", percent: 50 }] }, 0)).ok);

  const gb = await s.book(c.id, q1);
  assert.equal(factsCsv(gb), was);
  assert.equal(gb.weighted, true, "shown with the settings it was closed with");
  assert.deepEqual(gb.rows.map((r) => r.saved?.worked), gb.rows.map((r) => r.whole), "the scores alone still give the same");
  // One assignment's own screens agree: no penalty appears on work in a closed quarter.
  const late = await assignmentPenalties(s.T, paper, await gradesFor(s.T, paper.id));
  assert.equal(late.byStudent.get("stu-1")?.penalty ?? null, null);
  // An open period uses the new settings.
  const q2 = await s.period("Q2", "2026-10-11", "2026-12-20");
  await s.score(await s.work(c.id, { ...day("2026-11-02"), kind: "offline" }), { score: 90, flag: "late" });
  assert.deepEqual((await s.book(c.id, q2)).rows.map((r) => [r.whole, r.letter])[0], [40, "P"]);
});

test("a standards class: levels, conversion and settings are saved with the final", async () => {
  const s = await school();
  const q1 = await s.period("Q1", "2026-08-10", "2026-10-10");
  const c = await s.course();
  await setGradingMode(s.T, c.id, "standards");
  const std = await addStandard(s.T, c.id, "A.1", "Fractions");
  assert.ok(std);
  const a = await s.work(c.id, { ...day("2026-09-01"), standards: [std.id] });
  await s.score(a, { score: null, levels: { [std.id]: 4 } }, { score: null, levels: { [std.id]: 2 } });
  const was = await s.book(c.id, q1);
  assert.equal(was.rows[0].letter, "A");
  assert.ok((await closePeriod(s.admin, q1.id, DONE)).ok);
  await saveStandardsSettings(s.T, c.id, { labels: ["", "", "", ""], summary: "mean", conversion: [{ min: 0, percent: 10 }] });
  const now = await s.book(c.id, q1);
  assert.deepEqual(now.rows.map((r) => [r.whole, r.letter, r.standards]), was.rows.map((r) => [r.whole, r.letter, r.standards]));
  const locked = await setGrade(s.T, a, "stu-1", ROSTER, { score: null, levels: { [std.id]: 1 } });
  assert.ok(!locked.ok && locked.reason === "closed");
  // Switching the class to points doesn't move it either.
  await setGradingMode(s.T, c.id, "points");
  assert.deepEqual((await s.wholes(c.id, q1)), was.rows.map((r) => r.whole));
});

test("work with no due date counts as it stood at closing, stays editable, and never moves the final", async () => {
  const s = await school();
  const q1 = await s.period("Q1", "2026-08-10", "2026-10-10"), q2 = await s.period("Q2", "2026-10-11", "2026-12-20");
  const c = await s.course();
  await s.score(await s.work(c.id, day("2026-09-01")), 80);
  const loose = await s.work(c.id);
  await s.score(loose, 100);
  assert.ok((await closePeriod(s.admin, q1.id, DONE)).ok);
  assert.deepEqual(await s.wholes(c.id, q1), [90, null]);
  await s.score(loose, 0);
  assert.equal((await gradesFor(s.T, loose.id))[0].score, 0, "still editable");
  assert.deepEqual(await s.wholes(c.id, q1), [90, null], "the final stays");
  assert.deepEqual(await s.wholes(c.id, q2), [0, null], "the open quarter moves");
  const into = await saveAssignment(s.T, loose.id, { baseVersion: loose.version, ...day("2026-09-03") });
  assert.ok(!into.ok && into.reason === "closed", "it can't be given a date inside the closed quarter");
  // The student's list shows the score the final counted.
  const w = await courseWork(s.T, c, "stu-1", new Date(), q1);
  assert.equal(w.items.find((i) => i.id === loose.id)?.score, 100);
});

// ---------- the lock on every way in ----------

test("the lock: scores, flags, comments, points, category, due date, rubric, archiving and category deletes", async () => {
  const s = await school();
  const q1 = await s.period("Q1", "2026-08-10", "2026-10-10");
  await s.period("Q2", "2026-10-11", "2026-12-20");
  const c = await s.course();
  await addCategory(s.T, c.id, "Tests", 50, 0); await addCategory(s.T, c.id, "Empty", 50, 0);
  const [tests, empty] = await listCategories(s.T, c.id);
  const a = await s.work(c.id, { ...day("2026-09-01"), categoryId: tests.id });
  const later = await s.work(c.id, day("2026-11-02"));
  await s.score(a, 80, 91);
  assert.ok((await closePeriod(s.admin, q1.id, DONE)).ok);

  for (const input of [{ score: 100 }, { score: 80, flag: "late" }, { score: 80, comment: "Nice" }, { score: null, flag: "missing" }, { score: 80, late: { waive: true } }]) {
    const r = await setGrade(s.T, a, "stu-1", ROSTER, input);
    assert.ok(!r.ok && r.reason === "closed", JSON.stringify(input));
  }
  // A page opened before closing sends what it knew: the due date in the database decides.
  const stale = await setGrade(s.T, { ...a, dueOn: null }, "stu-1", ROSTER, { score: 100 });
  assert.ok(!stale.ok && stale.reason === "closed");

  const rubric = { criteria: [{ id: "r1", title: "Ideas", levels: [{ id: "l1", title: "Good", points: 10 }, { id: "l2", title: "Poor", points: 0 }] }] };
  for (const change of [{ points: 50 }, { categoryId: empty.id }, { categoryId: null }, day("2026-11-02"), { dueOn: null, dueAt: null }, { dueAt: "2026-09-01T10:00:00.000Z" }, { kind: "offline" }, { rubric }]) {
    const r = await saveAssignment(s.T, a.id, { baseVersion: a.version, ...change });
    assert.ok(!r.ok && r.reason === "closed", JSON.stringify(change));
  }
  const inn = await saveAssignment(s.T, later.id, { baseVersion: later.version, ...day("2026-09-20") });
  assert.ok(!inn.ok && inn.reason === "closed" && inn.period === "Q1", "moving work in");
  const words = await saveAssignment(s.T, a.id, { baseVersion: a.version, title: "New title", instructions: "Read it again", gradesReleased: false, published: false });
  assert.ok(words.ok, "what the grade doesn't rest on can change");
  await assert.rejects(archiveAssignment(s.T, a.id), PeriodClosedError);
  await assert.rejects(deleteCategory(s.T, c.id, tests.id), PeriodClosedError);
  assert.ok(await deleteCategory(s.T, c.id, empty.id), "a category no closed work uses can go");
  assert.ok((await setGrade(s.T, later, "stu-1", ROSTER, { score: 70 })).ok, "Q2 is open");
  assert.deepEqual(await s.wholes(c.id, q1), [80, 91]);
  assert.equal((await teacherTasks({ tenantId: s.tenantId, id: "teacher-1" } as never, [c.id], DONE)).grade.some((g) => g.id === a.id), false, "nothing to grade there");
});

test("the lock: a quiz handed in, scored or regraded after closing waits, and is graded once the class is open again", async () => {
  const s = await school();
  const q1 = await s.period("Q1", "2026-08-10", "2026-10-10");
  const c = await s.course();
  const quiz = { settings: { attempts: 5, keep: "latest", timeLimit: null, results: "on-hand-in", showAnswers: true }, items: [
    { identifier: "q1", kind: "truefalse", prompt: "Yes?", points: 5, correct: ["true"] }, { identifier: "q2", kind: "essay", prompt: "Why?", points: 5 }] };
  const a = await s.work(c.id, { ...day("2026-09-01"), kind: "quiz", quiz });
  const S1 = { tenantId: s.tenantId, userId: "stu-1" };
  const go = async (answer: string) => {
    const st = await startAttempt(S1, (await getAssignment(S1, a.id))!);
    assert.ok(st.ok);
    const r = await saveAttempt(S1, a, st.attempt.id, { baseVersion: st.attempt.version, responses: { q1: answer, q2: "Because" }, handIn: true });
    assert.ok(r.ok);
    return st.attempt.id;
  };
  const first = await go("true");
  await scoreQuestion(s.T, a, first, "q2", 5);
  assert.ok(await syncGrade(s.T, a, "stu-1", ROSTER));
  assert.ok((await closePeriod(s.admin, q1.id, DONE)).ok);
  assert.deepEqual(await s.wholes(c.id, q1), [100, null]);

  await assert.rejects(scoreQuestion(s.T, a, first, "q2", 0), PeriodClosedError);
  const key = await saveAssignment(s.T, a.id, { baseVersion: a.version, quiz: { ...quiz, items: [{ ...quiz.items[0], correct: ["false"] }, quiz.items[1]] } });
  assert.ok(!key.ok && key.reason === "closed", "a new answer key would regrade");
  await regradeQuiz(s.T, a, ROSTER);
  assert.equal((await gradesFor(s.T, a.id))[0].score, 10);
  await go("false");
  assert.equal(await syncGrade(s.T, a, "stu-1", ROSTER), false);
  assert.equal((await gradesFor(s.T, a.id))[0].score, 10, "handed in after closing: kept, not graded");
  assert.equal((await attemptsOf(s.T, a.id, "stu-1")).length, 2);
  assert.deepEqual(await catchUpQuizzes(s.T, c.id, [a], ROSTER), [], "not while closed");

  assert.ok((await reopenClass(s.admin, c.id, q1.id, { days: 2, reason: "Retake" })).ok);
  const second = (await attemptsOf(s.T, a.id, "stu-1")).find((x) => x.id !== first)!;
  assert.ok(await scoreQuestion(s.T, a, second.id, "q2", 1));
  assert.deepEqual((await catchUpQuizzes(s.T, c.id, [a], ROSTER)).map((x) => x.studentId), ["stu-1"]);
  assert.equal((await gradesFor(s.T, a.id))[0].score, 1);
  assert.deepEqual(await catchUpQuizzes(s.T, c.id, [a], ROSTER), [], "once");
});

test("the lock: an outside tool's score waits while the period is closed", async () => {
  const s = await school();
  const { q1, c, a } = await closedQuarter(s);
  const [tool] = await db.query(
    "INSERT INTO lti_tools (tenant_id, name, client_id, login_url, launch_url, jwks_url, created_by) VALUES ($1, 'Tool', $1, 'https://t.example/l', 'https://t.example/a', 'https://t.example/j', 'admin-1') RETURNING id", [s.tenantId]);
  const [link] = await db.query("INSERT INTO lti_tool_links (tenant_id, tool_id, course_id, assignment_id, created_by) VALUES ($1, $2, $3, $4, 'teacher-1') RETURNING id", [s.tenantId, tool.id, c.id, a.id]);
  await db.query(
    `INSERT INTO lti_tool_scores (tenant_id, tool_id, link_id, assignment_id, student_id, score_given, score_maximum, activity, grading, tool_time)
     VALUES ($1, $2, $3, $4, 'stu-1', 1, 10, 'Completed', 'FullyGraded', now())`, [s.tenantId, tool.id, link.id, a.id]);
  const status = async () => (await db.query("SELECT status FROM lti_tool_scores WHERE link_id = $1", [link.id]))[0].status;
  assert.deepEqual(await applyToolScores(s.tenantId, a, ROSTER), []);
  assert.equal(await status(), "waiting");
  assert.deepEqual(await s.wholes(c.id, q1), [80, 91]);
  assert.ok((await reopenClass(s.admin, c.id, q1.id, { days: 1, reason: "The tool sent a score late" })).ok);
  assert.deepEqual(await applyToolScores(s.tenantId, a, ROSTER), ["stu-1"]);
  assert.equal(await status(), "written");
});

/** A one-assignment export, due on a day ("stored" zip). */
function exportDue(due: string): Buffer {
  const files = [
    ["imsmanifest.xml", `<?xml version="1.0"?><manifest identifier="m"><organizations><organization identifier="o"><item identifier="root"><item identifier="u"><title>Week 1</title><item identifier="i" identifierref="ca1"><title>Lab report</title></item></item></item></organization></organizations>
      <resources><resource identifier="ca1" type="associatedcontent/imscc_xmlv1p1/learning-application-resource" href="ca1/lab.html"><file href="ca1/lab.html"/><file href="ca1/assignment_settings.xml"/></resource></resources></manifest>`],
    ["ca1/lab.html", "<p>Write up the lab.</p>"],
    ["ca1/assignment_settings.xml", `<assignment identifier="ca1" xmlns="http://canvas.instructure.com/xsd/cccv1p0"><title>Lab report</title><points_possible>50</points_possible><due_at>${due}T15:00:00Z</due_at></assignment>`],
  ];
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let offset = 0;
  for (const [f, data] of files) {
    const raw = Buffer.from(data), name = Buffer.from(f), crc = zlib.crc32(raw);
    const l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt32LE(crc, 14); l.writeUInt32LE(raw.length, 18); l.writeUInt32LE(raw.length, 22); l.writeUInt16LE(name.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16); c.writeUInt32LE(raw.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(name.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(l, name, raw); centrals.push(c, name);
    offset += 30 + name.length + raw.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

test("the lock: an import, undoing an import, a copy from another class and a group's grade", async () => {
  const s = await school();
  const q1 = await s.period("Q1", "2026-08-10", "2026-10-10");
  const c = await s.course(), from = await s.course();
  const early = await commitImport(s.T, c.id, exportDue("2026-09-15"), "a.imscc", { keepDates: true });
  assert.equal(early.datesLeftOut, 0);
  const people = new Map([["stu-1", "Ana"], ["stu-2", "Ben"]]);
  const set = await createGroupSet(s.T, c.id, { name: "Pairs", groups: [{ id: "g1", name: "A", members: ["stu-1", "stu-2"] }] }, people);
  const shared = await s.work(c.id, { ...day("2026-09-01"), groupSetId: set.id });
  await s.score(shared, 80, 80);
  const old = await s.work(from.id, day("2026-09-02"));
  assert.ok((await closePeriod(s.admin, q1.id, DONE)).ok);
  const was = await s.wholes(c.id, q1);

  const late = await commitImport(s.T, c.id, exportDue("2026-09-15"), "b.imscc", { keepDates: true });
  assert.equal(late.datesLeftOut, 1);
  const due = async (importId: string) => (await db.query("SELECT due_on::text AS due, archived FROM assignments WHERE import_id = $1", [importId]));
  assert.deepEqual(await due(late.importId), [{ due: null, archived: false }], "brought in without its date, and the import says so");
  const v = { tenantId: s.tenantId, userId: "teacher-1", name: "T", kind: "staff", schoolAdmin: false, canPostSchool: false, courses: new Map([[c.id, "teacher"]]), childCourses: new Set() } as unknown as Viewer;
  assert.equal((await undoImport(v, c.id, early.importId))?.kept, 1);
  assert.deepEqual(await due(early.importId), [{ due: "2026-09-15", archived: false }], "work in the closed quarter stays");

  await copyContent(s.T, from.id, c.id, { assignments: [old.id] });
  const [copy] = await db.query("SELECT due_on, published FROM assignments WHERE course_id = $1 AND title = $2", [c.id, old.title]);
  assert.deepEqual([copy.due_on, copy.published], [null, false], "a copy has no due date, so it can't land in a closed quarter");

  const group = await gradeTargets(s.T, shared, "stu-1", ROSTER);
  assert.deepEqual([...group].sort(), ["stu-1", "stu-2"]);
  for (const id of group) {
    const r = await setGrade(s.T, shared, id, ROSTER, { score: 100 });
    assert.ok(!r.ok && r.reason === "closed");
  }
  assert.deepEqual(await s.wholes(c.id, q1), was);
});

// ---------- nested periods ----------

test("nested: closing a semester closes its open quarters first; its own grade stays the pooled one", async () => {
  const s = await school();
  const s1 = await s.period("S1", "2026-08-01", "2026-12-20");
  const q1 = await s.period("Q1", "2026-08-01", "2026-10-10", s1.id), q2 = await s.period("Q2", "2026-10-11", "2026-12-20", s1.id);
  const c = await s.course();
  await s.score(await s.work(c.id, day("2026-09-01")), 100);
  await s.score(await s.work(c.id, { ...day("2026-11-01"), points: 300 }), 150);
  const pooled = await s.wholes(c.id, s1);
  assert.deepEqual(pooled, [63, null]);
  assert.ok((await closePeriod(s.admin, q1.id, DONE)).ok);
  // The open semester is still worked out, and an admin's change to a quarter doesn't move it.
  assert.ok((await changeFinal(s.admin, c.id, q1.id, { id: "stu-1" }, { percent: 50, reason: "Test" })).ok);
  assert.deepEqual(await s.wholes(c.id, s1), pooled);
  const r = await closePeriod(s.admin, s1.id, DONE);
  assert.deepEqual(r.ok && r.closed, ["Q2", "S1"]);
  assert.deepEqual([await s.wholes(c.id, q1), await s.wholes(c.id, q2), await s.wholes(c.id, s1)], [[50, null], [50, null], pooled]);
  // Opening a quarter opens the semester that shares its days, not the other quarter.
  const o = await reopenClass(s.admin, c.id, q1.id, { days: 3, reason: "Fix" });
  assert.deepEqual(o.ok && o.periods, ["S1", "Q1"]);
  const lock = await lockCheck(s.tenantId, c.id);
  assert.equal(lock("2026-09-01"), null);
  assert.equal(lock("2026-11-01"), "Q2");
});

// ---------- an admin changes a final ----------

test("an admin's change: needs a reason, keeps every version with who, when and why, and the teacher is told", async () => {
  const s = await school(), far = await school();
  const { q1, c } = await closedQuarter(s);
  const ana = { id: "stu-1", name: "Ana Diaz" };
  assert.deepEqual(await changeFinal(s.teacher, c.id, q1.id, ana, { percent: 95, reason: "x" }), { ok: false, reason: "forbidden" });
  assert.deepEqual(await changeFinal(s.admin, c.id, q1.id, ana, { percent: 95, reason: "  " }), { ok: false, reason: "reason" });
  assert.deepEqual(await changeFinal(s.admin, c.id, q1.id, ana, { percent: "ninety", reason: "x" }), { ok: false, reason: "percent" });
  assert.deepEqual(await changeFinal(far.admin, c.id, q1.id, ana, { percent: 95, reason: "x" }), { ok: false, reason: "missing" }, "another school's admin");
  assert.deepEqual(await changeFinal(s.admin, c.id, q1.id, { id: "stranger" }, { percent: 95, reason: "x" }, ROSTER), { ok: false, reason: "missing" });
  assert.ok((await changeFinal(s.admin, c.id, q1.id, ana, { percent: 95, reason: "Grade appeal, 12/14" })).ok);
  assert.ok((await changeFinal(s.admin, c.id, q1.id, ana, { percent: "", reason: "Withdrew" })).ok);

  const h = (await finalHistory(s.tenantId, c.id, q1.id)).get("stu-1")!;
  assert.deepEqual(h.map((v) => [v.version, v.kind, v.whole, v.letter, v.reason, v.byName]), [
    [3, "override", null, "", "Withdrew", "Pat Admin"], [2, "override", 95, h[1].letter, "Grade appeal, 12/14", "Pat Admin"], [1, "close", 80, h[2].letter, "", "Pat Admin"],
  ]);
  assert.ok(h[1].letter.startsWith("A"), "the letter follows the saved scale");
  assert.deepEqual(await s.wholes(c.id, q1), [null, 91]);
  assert.match(factsCsv(await s.book(c.id, q1)), /"Diaz, Ana",,\r\n/);
  await assert.rejects(db.query("UPDATE period_finals SET percent = 100 WHERE tenant_id = $1", [s.tenantId]), /never changed/);
  await assert.rejects(db.query("DELETE FROM period_finals WHERE tenant_id = $1", [s.tenantId]), /never changed/);
  assert.equal((await finalHistory(far.tenantId, c.id, q1.id)).size, 0, "another school reads nothing");

  assert.deepEqual((await teacherNotices(s.tenantId, "teacher-1", [c.id])).map((x) => [x.kind, x.kind === "changed" && x.count]), [["changed", 1]]);
  await markFinalsSeen(s.tenantId, "teacher-1", c.id, q1.id);
  assert.deepEqual(await teacherNotices(s.tenantId, "teacher-1", [c.id]), []);
});

test("students and parents: the final only, never who changed it or why", async () => {
  const s = await school();
  const { q1, c } = await closedQuarter(s);
  assert.ok((await changeFinal(s.admin, c.id, q1.id, { id: "stu-1" }, { percent: 60, reason: "SECRET REASON" })).ok);
  const w = await courseWork(s.T, c, "stu-1", new Date(), q1);
  assert.equal(w.whole, 60);
  assert.equal(w.final, true);
  const seen = await s.book(c.id, q1, { releasedOnly: true });
  for (const x of [w, seen]) {
    assert.doesNotMatch(JSON.stringify(x), /SECRET|Pat Admin|admin-1|override/);
  }
  assert.ok(seen.rows.every((r) => r.saved === undefined));
  // Nothing under the student, parent or preview pages reads the history, requests or reopenings.
  const src = path.join(__dirname, "..", "src");
  const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
  const pages = [...files(path.join(src, "app/preview")), ...files(path.join(src, "app/family")), ...files(path.join(src, "app/grades")), ...files(path.join(src, "app/week")),
    path.join(src, "components/StudentCourse.tsx"), path.join(src, "components/Work.tsx"), path.join(src, "lib/family.ts")];
  for (const f of pages) assert.doesNotMatch(fs.readFileSync(f, "utf8"), /lib\/closing"|finalHistory|timesOpened|lastRequest|components\/Closing"/, f);
  const access = fs.readFileSync(path.join(src, "lib/access.ts"), "utf8");
  assert.match(access.slice(access.indexOf("export async function finalsAccess")), /teacher/);
});

// ---------- one class open again ----------

test("opening a class again: reason and days required, admins of this school only, only that class", async () => {
  const s = await school(), far = await school();
  const { q1, c, a } = await closedQuarter(s);
  const c2 = await s.course();
  assert.deepEqual(await reopenClass(s.teacher, c.id, q1.id, { days: 3, reason: "x" }), { ok: false, reason: "forbidden" });
  assert.deepEqual(await reopenClass(far.admin, c.id, q1.id, { days: 3, reason: "x" }), { ok: false, reason: "missing" });
  assert.deepEqual(await reopenClass(s.admin, c.id, q1.id, { days: 3, reason: "" }), { ok: false, reason: "reason" });
  for (const days of [0, 61, 1.5, "x"]) assert.deepEqual(await reopenClass(s.admin, c.id, q1.id, { days, reason: "x" }), { ok: false, reason: "days" });
  const o = await reopenClass(s.admin, c.id, q1.id, { days: 3, reason: "Two essays were lost" });
  assert.ok(o.ok && Date.parse(o.until) > Date.now());
  assert.deepEqual(await reopenClass(s.admin, c.id, q1.id, { days: 3, reason: "x" }), { ok: false, reason: "open" });
  assert.equal((await lockCheck(s.tenantId, c.id))("2026-09-01"), null);
  assert.equal((await lockCheck(s.tenantId, c2.id))("2026-09-01"), "Q1", "other classes stay closed");

  await s.score(a, 100);
  assert.deepEqual(await s.wholes(c.id, q1, { live: true }), [100, 91], "the teacher sees it worked out");
  assert.deepEqual(await s.wholes(c.id, q1), [80, 91], "students, parents and FACTS keep the saved final until it closes");
  assert.equal((await courseWork(s.T, c, "stu-1", new Date(), q1)).whole, 80);

  assert.ok(await closeAgain(s.teacher, c.id, q1.id));
  assert.deepEqual(await s.wholes(c.id, q1), [100, 91]);
  const h = await finalHistory(s.tenantId, c.id, q1.id);
  assert.deepEqual(h.get("stu-1")!.map((v) => [v.kind, v.whole]), [["reclose", 100], ["close", 80]]);
  assert.equal(h.get("stu-2")!.length, 1, "an unchanged final gets no new version");
  assert.deepEqual((await timesOpened(s.tenantId, c.id, q1.id)).map((x) => [x.reason, x.byName, !!x.closedAt]), [["Two essays were lost", "Pat Admin", true]]);
  const again = await setGrade(s.T, a, "stu-1", ROSTER, { score: 1 });
  assert.ok(!again.ok && again.reason === "closed");
});

test("opening again runs out: locked at once, then closed by itself; an admin's own change stays", async () => {
  const s = await school();
  const { q1, c, a } = await closedQuarter(s);
  assert.ok((await changeFinal(s.admin, c.id, q1.id, { id: "stu-2" }, { percent: 99, reason: "Appeal" })).ok);
  assert.ok((await reopenClass(s.admin, c.id, q1.id, { days: 1, reason: "Late work" })).ok);
  await s.score(a, 85, 50);
  await runOut(s.tenantId);
  const late = await setGrade(s.T, a, "stu-1", ROSTER, { score: 10 });
  assert.ok(!late.ok && late.reason === "closed", "locked before the timer has run");
  assert.deepEqual(await settle(s.tenantId), { reclosed: 1, closed: [] });
  assert.deepEqual(await s.wholes(c.id, q1), [85, 99], "the admin's 99 stays");
  assert.deepEqual(await settle(s.tenantId), { reclosed: 0, closed: [] }, "once");
});

test("closing again: the saved settings, or the class's current ones when the admin chose that", async () => {
  const s = await school();
  const q1 = await s.period("Q1", "2026-08-10", "2026-10-10");
  const c = await s.course();
  await setWeighted(s.T, c.id, true);
  await addCategory(s.T, c.id, "A", 50, 0); await addCategory(s.T, c.id, "B", 50, 0);
  const [one, two] = await listCategories(s.T, c.id);
  await s.score(await s.work(c.id, { ...day("2026-09-01"), categoryId: one.id }), 100);
  await s.score(await s.work(c.id, { ...day("2026-09-02"), categoryId: two.id }), 0);
  assert.ok((await closePeriod(s.admin, q1.id, DONE)).ok);
  await updateCategory(s.T, c.id, one.id, "A", 90, 0); await updateCategory(s.T, c.id, two.id, "B", 10, 0);
  assert.ok((await reopenClass(s.admin, c.id, q1.id, { days: 1, reason: "Check" })).ok);
  assert.ok(await closeAgain(s.admin, c.id, q1.id));
  assert.deepEqual(await s.wholes(c.id, q1), [50, null]);
  assert.ok((await reopenClass(s.admin, c.id, q1.id, { days: 1, reason: "Weights were wrong", useCurrent: true })).ok);
  assert.deepEqual(await s.wholes(c.id, q1, { live: true }), [90, null]);
  assert.ok(await closeAgain(s.admin, c.id, q1.id));
  assert.deepEqual(await s.wholes(c.id, q1), [90, null]);
});

// ---------- a teacher asks ----------

test("requests: one waiting at a time, answered by this school's admin; yes opens the class, no carries a note", async () => {
  const s = await school(), far = await school();
  const { q1, c } = await closedQuarter(s);
  assert.deepEqual(await askReopen(s.teacher, c.id, q1.id, " "), { ok: false, reason: "reason" });
  assert.ok((await askReopen(s.teacher, c.id, q1.id, "One late project")).ok);
  assert.deepEqual(await askReopen(s.teacher, c.id, q1.id, "Again"), { ok: false, reason: "waiting" });
  const [r] = await waitingRequests(s.tenantId);
  assert.deepEqual([r.reason, r.askedByName, r.periodName], ["One late project", "Sam Teacher", "Q1"]);
  assert.deepEqual(await waitingRequests(far.tenantId), []);
  assert.deepEqual(await answerRequest(s.teacher, r.id, { approve: true, days: 3 }), { ok: false, reason: "forbidden" });
  assert.deepEqual(await answerRequest(far.admin, r.id, { approve: true, days: 3 }), { ok: false, reason: "missing" });
  assert.ok((await answerRequest(s.admin, r.id, { approve: false, note: "Report cards are out" })).ok);
  assert.deepEqual((await teacherNotices(s.tenantId, "teacher-1", [c.id])).map((x) => x.kind !== "changed" && [x.kind, x.answer]), [["refused", "Report cards are out"]]);

  assert.ok((await askReopen(s.teacher, c.id, q1.id, "Please")).ok);
  const [again] = await waitingRequests(s.tenantId);
  assert.equal(await withdrawRequest({ ...s.teacher, id: "someone-else" }, again.id), false);
  assert.ok(await withdrawRequest(s.teacher, again.id));
  assert.ok((await askReopen(s.teacher, c.id, q1.id, "Last one")).ok);
  const [third] = await waitingRequests(s.tenantId);
  assert.ok((await answerRequest(s.admin, third.id, { approve: true, days: 2 })).ok);
  assert.equal((await lastRequest(s.tenantId, c.id, q1.id))?.status, "approved");
  assert.equal((await lockCheck(s.tenantId, c.id))("2026-09-01"), null);
  assert.equal((await timesOpened(s.tenantId, c.id, q1.id))[0].reason, "Last one");
  assert.deepEqual(await askReopen(s.teacher, c.id, q1.id, "x"), { ok: false, reason: "open" });
});

// ---------- by itself ----------

test("automatic closing: nothing that was there before closes; a new quarter does, after its grace days", async () => {
  const s = await school();
  const old = await s.period("Old", "2026-01-05", "2026-03-10"), q1 = await s.period("Q1", "2026-08-10", "2026-10-10");
  // Periods from before this feature have no record of when their dates were set.
  await db.query("UPDATE grading_periods SET dates_set_on = NULL WHERE tenant_id = $1", [s.tenantId]);
  const c = await s.course();
  await s.score(await s.work(c.id, day("2026-09-01")), 80);
  assert.deepEqual(await settle(s.tenantId, "2027-01-01"), { reclosed: 0, closed: [] }, "off until the school turns it on");
  const v = await schoolClosing(s.tenantId);
  assert.deepEqual(v.value, { graceDays: 7, auto: false, changedOn: null });
  assert.ok((await saveClosing(s.T, { graceDays: 5, auto: true }, v.version, "2026-10-01")).ok);
  assert.ok(!(await saveClosing(s.T, { graceDays: 0, auto: true }, v.version, "2026-10-01")).ok, "a stale page is refused");
  assert.deepEqual((await settle(s.tenantId, "2026-10-15")).closed, []);
  assert.deepEqual((await settle(s.tenantId, "2026-10-16")).closed, ["Q1"]);
  const closes = await listCloses(s.tenantId);
  assert.equal(closes.get(q1.id)?.by, "auto");
  assert.equal(closes.has(old.id), false);
  assert.deepEqual(await s.wholes(c.id, q1), [80, null]);
});

// ---------- without the timer ----------

test("a reopening that ran out: the next person to look gets the final saved again, with no timer", async () => {
  const s = await school();
  const { q1, c, a } = await closedQuarter(s);
  const c2 = await s.course();
  assert.equal(await closingDue(s.tenantId), false, "closed and quiet: nothing to do");
  assert.ok((await reopenClass(s.admin, c.id, q1.id, { days: 1, reason: "Late work" })).ok);
  await s.score(a, 100);
  assert.equal(await closingDue(s.tenantId), false, "still open: nothing to do");
  assert.equal((await courseWork(s.T, c, "stu-1", new Date(), q1)).whole, 80);
  await runOut(s.tenantId);
  assert.equal(await closingDue(s.tenantId), true);

  // A student opening Grades: several classes asked for at once.
  const [w] = await Promise.all([courseWork(s.T, c, "stu-1", new Date(), q1), courseWork(s.T, c2, "stu-1", new Date(), q1), courseWork(s.T, c, "stu-2", new Date(), q1)]);
  assert.deepEqual([w.whole, w.final], [100, true]);
  assert.match(factsCsv(await s.book(c.id, q1)), /"Diaz, Ana",100,/);
  assert.deepEqual((await finalHistory(s.tenantId, c.id, q1.id)).get("stu-1")!.map((v) => [v.kind, v.whole]), [["reclose", 100], ["close", 80]], "saved once");
  assert.equal(await closingDue(s.tenantId), false);

  // The teacher's own gradebook, which is live while open, is the saved one too.
  assert.ok((await reopenClass(s.admin, c.id, q1.id, { days: 1, reason: "Again" })).ok);
  await s.score(a, 60);
  await runOut(s.tenantId);
  const gb = await s.book(c.id, q1, { live: true });
  assert.deepEqual([gb.closed?.state, gb.rows[0].whole], ["closed", 60]);
});

test("a period due to close by itself closes when someone looks, and only when the school turned that on", async () => {
  const s = await school();
  const q1 = await s.period("Q1", "2026-08-10", "2026-10-10");
  await db.query("UPDATE grading_periods SET dates_set_on = NULL WHERE tenant_id = $1", [s.tenantId]);
  const c = await s.course();
  await s.score(await s.work(c.id, day("2026-09-01")), 80);
  assert.equal(await closingDue(s.tenantId, "2027-01-01"), false, "off");
  assert.ok((await saveClosing(s.T, { graceDays: 5, auto: true }, 0, "2026-10-01")).ok);
  assert.equal(await closingDue(s.tenantId, "2026-10-15"), false, "the last grace day");
  assert.equal(await closingDue(s.tenantId, "2026-10-16"), true);
  await settleIfDue(s.tenantId, "2026-10-16");
  assert.equal((await listCloses(s.tenantId)).get(q1.id)?.by, "auto");
  assert.equal(await closingDue(s.tenantId, "2026-10-16"), false);
  // One whose days were over before the school turned it on is never due, so it costs nothing on each read.
  const old = await school();
  await old.period("Old", "2026-01-05", "2026-03-10");
  assert.ok((await saveClosing(old.T, { graceDays: 5, auto: true }, 0, "2026-10-01")).ok);
  assert.equal(await closingDue(old.tenantId, "2027-01-01"), false);
});

// ---------- FACTS and the activity log ----------

test("changed since export: an admin's change or a new closing after the file shows; a new file clears it", async () => {
  const s = await school();
  const { q1, c } = await closedQuarter(s);
  await recordExport(s.tenantId, "teacher-1", c.id, q1.id, await s.book(c.id, q1));
  assert.equal((await periodClasses(s.tenantId, q1))[0].changedSinceExport, 0);
  assert.ok((await changeFinal(s.admin, c.id, q1.id, { id: "stu-1" }, { percent: 88, reason: "Appeal" })).ok);
  const [k] = await periodClasses(s.tenantId, q1);
  assert.deepEqual([k.finals, k.changedSinceExport], [2, 1]);
  const sent = await lastExport(s.tenantId, c.id, q1.id);
  assert.equal(changedSince(sent!.grades, "stu-1", { whole: 88, letter: "B+" }), true);
  await recordExport(s.tenantId, "teacher-1", c.id, q1.id, await s.book(c.id, q1));
  assert.equal((await periodClasses(s.tenantId, q1))[0].changedSinceExport, 0);
});

test("the activity log has each step, with no grade and no reason in it", async () => {
  const s = await school();
  const { q1, c } = await closedQuarter(s);
  await changeFinal(s.admin, c.id, q1.id, { id: "stu-1", name: "Ana Diaz" }, { percent: 43.21, reason: "SECRET" });
  await askReopen(s.teacher, c.id, q1.id, "SECRET");
  await answerRequest(s.admin, (await waitingRequests(s.tenantId))[0].id, { approve: true, days: 1 });
  await closeAgain(s.teacher, c.id, q1.id);
  const rows = await db.query("SELECT action, detail FROM audit_log WHERE tenant_id = $1 ORDER BY id", [s.tenantId]);
  assert.deepEqual(rows.map((r) => r.action).filter((a) => /^(period|final)\./.test(String(a))),
    ["period.close", "final.change", "period.ask", "period.reopen", "period.answer", "period.reclose"]);
  assert.doesNotMatch(JSON.stringify(rows), /43|SECRET|percent|letter/);
});

test("every closing row carries its school", async () => {
  for (const t of ["period_closes", "period_class_closes", "period_finals", "period_reopenings", "reopen_requests", "facts_exports", "finals_seen"]) {
    const rows = await db.query("SELECT is_nullable FROM information_schema.columns WHERE table_name = $1 AND column_name = 'tenant_id'", [t]);
    assert.equal(rows[0]?.is_nullable, "NO", t);
  }
});
