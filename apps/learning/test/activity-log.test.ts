import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openPglite, migrate, useDb, type Db } from "../src/lib/db";
import { myCourses } from "../src/lib/courses";
import { clearMark, markHistory, takeAttendance } from "../src/lib/attendance";
import { createAssignment } from "../src/lib/assignments";
import { setGrade } from "../src/lib/grades";
import { clearPractice } from "../src/lib/practice";
import {
  ACTION_WORD, AUDIT_ACTIONS, DETAIL_MAX, audit, auditPeople, cleanDetail, courseGradesSnapshot, detailLine, gradesSnapshot, listAudit, titleOf,
} from "../src/lib/audit";
import { settingsSections } from "../src/lib/school-admin";
import { SCHOOL_SETTINGS } from "../src/lib/nav";
import { dict } from "../src/lib/i18n";
// eslint-disable-next-line @typescript-eslint/no-require-imports
const retention: typeof import("../retention.js") = require("../retention.js");

// Logging gaps (audit 2026-12-02; migration 047): attendance history, the
// activity log, grade history that outlives its assignment, retention sweep.

const MIGRATIONS = path.join(__dirname, "..", "migrations");
const SRC = path.join(__dirname, "..", "src");
let db: Db;
const T = { tenantId: "school-a", userId: "t1" };
const ADMIN = { tenantId: "school-a", id: "adm1", name: "Ms. Admin" };
const TEACHER = { tenantId: "school-a", id: "t1", name: "Mr. Suarez" };
let course = "";
const MON = "2026-11-23", TUE = "2026-11-24";
const roster = new Map([["s1", "Ana Lopez"], ["s2", "Ben Cho"]]);

before(async () => {
  db = await openPglite("memory://");
  await migrate(db, MIGRATIONS);
  useDb(db);
  course = (await myCourses("school-a", [{ id: "a-1", name: "Bible 9", role: "teacher" }], "t1"))[0].id;
});
after(() => db.close());

test("migration 047: every attendance mark there already becomes its first history row", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "learning-047-"));
  for (const f of fs.readdirSync(MIGRATIONS)) if (f < "047") fs.copyFileSync(path.join(MIGRATIONS, f), path.join(tmp, f));
  const old = await openPglite("memory://");
  try {
    await migrate(old, tmp);
    const [c] = await old.query("INSERT INTO courses (tenant_id, id_class_id, name) VALUES ('school-a', 'x-1', 'Old class') RETURNING id");
    await old.query(
      "INSERT INTO attendance (tenant_id, course_id, day, student_id, status, note, marked_by, marked_at) VALUES ('school-a', $1, '2026-11-02', 's1', 'tardy', 'bus', 't1', '2026-11-02T13:00:00Z')",
      [c.id]);
    const applied = await migrate(old, MIGRATIONS);
    assert.deepEqual(applied, fs.readdirSync(MIGRATIONS).filter((f) => f >= "047" && f.endsWith(".sql")).sort());
    const h = await old.query("SELECT status, note, changed_by, changed_at FROM attendance_history");
    assert.equal(h.length, 1);
    assert.equal(h[0].status, "tardy");
    assert.equal(h[0].note, "bus");
    assert.equal(h[0].changed_by, "t1");
    assert.equal(new Date(h[0].changed_at as string).toISOString(), "2026-11-02T13:00:00.000Z");
  } finally {
    await old.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("attendance history: a new or changed mark keeps a row; saving the same again does not; taking it back is a row with no status", async () => {
  await takeAttendance(T, course, MON, TUE, [{ studentId: "s1", status: "present" }, { studentId: "s2", status: "absent", note: "sick" }], roster);
  await takeAttendance(T, course, MON, TUE, [{ studentId: "s1", status: "present" }, { studentId: "s2", status: "absent", note: "sick" }], roster);
  assert.equal((await markHistory(T, course, MON, "s1")).length, 1, "the same mark again adds nothing");
  await takeAttendance({ ...T, userId: "t2" }, course, MON, TUE, [{ studentId: "s2", status: "excused", note: "doctor" }], roster);
  await takeAttendance(T, course, MON, TUE, [{ studentId: "s2", status: "excused", note: "doctor's note" }], roster);
  const s2 = await markHistory(T, course, MON, "s2");
  assert.deepEqual(s2.map((h) => [h.status, h.note, h.changedBy]), [
    ["absent", "sick", "t1"], ["excused", "doctor", "t2"], ["excused", "doctor's note", "t1"],
  ], "status, note, who, oldest first");
  assert.ok(s2.every((h) => !Number.isNaN(Date.parse(h.changedAt))));
  // The seating slide: tap = present, tap again = not marked.
  await takeAttendance(T, course, TUE, TUE, [{ studentId: "s1", status: "present" }], roster);
  await clearMark(T, course, TUE, TUE, "s1");
  await clearMark(T, course, TUE, TUE, "s1");
  assert.deepEqual((await markHistory(T, course, TUE, "s1")).map((h) => h.status), ["present", null], "taking back a mark twice is one row");
  assert.equal((await markHistory({ tenantId: "school-b" }, course, MON, "s2")).length, 0, "another school sees nothing");
});

test("grade history outlives its assignment: Clear everything in a practice class deletes the assignment, not its history", async () => {
  const [p] = await myCourses("school-a", [{ id: "a-p", name: "Practice — Demo class", role: "teacher" }], "t1");
  const a = await createAssignment(T, p.id, { title: "Worksheet" });
  await setGrade(T, a, "s1", new Set(["s1", "s2"]), { score: 8 });
  await setGrade(T, a, "s1", new Set(["s1", "s2"]), { score: 9 });
  await setGrade(T, a, "s2", new Set(["s1", "s2"]), { flag: "missing" });
  const snap = await gradesSnapshot("school-a", a.id);
  assert.deepEqual(snap.map((g) => [g.student, g.score, g.flag]), [["s1", 9, null], ["s2", null, "missing"]]);
  assert.deepEqual((await courseGradesSnapshot("school-a", p.id)).map((x) => [x.title, x.grades.length]), [["Worksheet", 2]]);
  assert.equal(await titleOf("school-a", "assignments", a.id), "Worksheet");
  assert.equal(await titleOf("school-b", "assignments", a.id), "", "never another school's");
  await clearPractice(T, p.id);
  assert.equal((await db.query("SELECT 1 FROM assignments WHERE id = $1", [a.id])).length, 0);
  const h = await db.query("SELECT student_id, score, flag FROM grade_history WHERE assignment_id = $1 ORDER BY id", [a.id]);
  assert.equal(h.length, 3, "every grade change is still there");
});

test("activity log: written, filtered by person and action, newest first, paged; another school's never shown", async () => {
  await audit(ADMIN, "settings.bell", { type: "school", id: "school-a" }, { periods: 7 });
  await audit(TEACHER, "assignment.delete", { type: "assignment", id: "a1" }, { title: "Essay", grades: [{ student: "s1", score: 9, flag: null, released: true }] });
  await audit(TEACHER, "work.zip", { type: "assignment", id: "a2" }, { title: "Lab", students: 12, files: 30 });
  await audit({ ...ADMIN, tenantId: "school-b" }, "settings.bell", { type: "school", id: "school-b" });
  const all = await listAudit("school-a");
  assert.deepEqual(all.map((e) => e.action), ["work.zip", "assignment.delete", "settings.bell"]);
  assert.equal(all[0].actorName, "Mr. Suarez");
  assert.deepEqual(all[1].detail.grades, [{ student: "s1", score: 9, flag: null, released: true }]);
  assert.deepEqual((await listAudit("school-a", { actor: "adm1" })).map((e) => e.action), ["settings.bell"]);
  assert.deepEqual((await listAudit("school-a", { action: "work.zip" })).map((e) => e.targetId), ["a2"]);
  assert.equal((await listAudit("school-a", { action: "nonsense" })).length, 3, "an unknown action filters nothing");
  assert.deepEqual((await listAudit("school-a", { before: all[0].id, limit: 1 })).map((e) => e.action), ["assignment.delete"]);
  assert.deepEqual((await auditPeople("school-a")).map((p) => p.name), ["Mr. Suarez", "Ms. Admin"]);
  assert.equal(detailLine(all[0].detail), "files: 30 · students: 12");
  assert.equal(detailLine(all[1].detail), "grades: 1");
});

test("activity log: a preview is logged once when it starts, not on every page", async () => {
  for (let i = 0; i < 3; i++) await audit(TEACHER, "preview.start", { type: "student", id: "mock-1" }, { name: "Mock Student" }, { onceWithin: 30 });
  await audit(TEACHER, "preview.start", { type: "parent", id: "mock-2" }, {}, { onceWithin: 30 });
  assert.equal((await listAudit("school-a", { action: "preview.start" })).length, 2);
});

test("activity log: a failed write never throws and logs field names, never values", async () => {
  const broken = { query: async () => { throw Object.assign(new Error("boom with secret Ana Lopez"), { code: "42P01" }); } } as unknown as Db;
  useDb(broken);
  const said: string[] = [];
  const was = console.error;
  console.error = (...a: unknown[]) => { said.push(a.join(" ")); };
  try {
    await audit(TEACHER, "work.download", { type: "work_file", id: "f1" }, { student: "Ana Lopez", files: 1 });
  } finally {
    console.error = was;
    useDb(db);
  }
  assert.equal(said.length, 1);
  assert.match(said[0], /work\.download/);
  assert.match(said[0], /student,files/);
  assert.match(said[0], /42P01/);
  assert.doesNotMatch(said[0], /Ana/);
});

test("activity log: a huge detail keeps its field names only", () => {
  const big = { title: "x", grades: Array.from({ length: 5000 }, (_, i) => ({ student: `s${i}`, score: i })) };
  const c = cleanDetail(big);
  assert.deepEqual(c, { truncated: true, fields: ["title", "grades"] });
  assert.ok(JSON.stringify(cleanDetail({ a: "y".repeat(100) })).length < DETAIL_MAX);
});

test("activity log: every action has words in English and Spanish, and is recorded somewhere in the app", () => {
  const en = dict("en"), es = dict("es");
  const files: string[] = [];
  const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(path.join(d, f.name)) : files.push(path.join(d, f.name)); };
  walk(SRC);
  const src = files.filter((f) => /\.tsx?$/.test(f) && !f.endsWith(path.join("lib", "audit.ts"))).map((f) => fs.readFileSync(f, "utf8")).join("\n");
  for (const a of AUDIT_ACTIONS) {
    assert.ok(en[ACTION_WORD[a]], a);
    assert.notEqual(es[ACTION_WORD[a]], en[ACTION_WORD[a]], `${a} has Spanish`);
    assert.ok(src.includes(`"${a}"`), `${a} is recorded somewhere`);
  }
});

test("activity view: one entry point, in School settings (sections and menu), admins only", () => {
  assert.equal(settingsSections(false).at(-1)!.href, "/school/activity");
  assert.ok(SCHOOL_SETTINGS.some((s) => s.href === "/school/activity"));
  const page = fs.readFileSync(path.join(SRC, "app", "school", "activity", "page.tsx"), "utf8");
  assert.match(page, /if \(!isSchoolAdmin\(me\)\) redirect\("\/"\)/);
  assert.doesNotMatch(page, /["']use server["']/, "read only");
});

test("retention sweep: event text cleared after 1 year, review logs and old update versions after 2, the activity log after 3; grade and attendance history kept", async () => {
  const now = new Date(); // the review log's trigger checks the real clock too
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  // Bare rows (foreign keys off for the inserts only; the review log's trigger is back on for the sweep).
  await db.exec("SET session_replication_role = replica");
  const sub = "00000000-0000-4000-8000-000000000001", att = "00000000-0000-4000-8000-000000000002";
  const conv = "00000000-0000-4000-8000-000000000003", post = "00000000-0000-4000-8000-000000000004";
  for (const [d, body] of [[400, "old paste"], [300, "new paste"]] as const) {
    await db.query("INSERT INTO writing_events (tenant_id, submission_id, kind, at, body, chars) VALUES ('school-a', $1, 'paste', $2, $3, 9)", [sub, ago(d), body]);
    await db.query("INSERT INTO quiz_events (tenant_id, attempt_id, kind, at, body, chars) VALUES ('school-a', $1, 'paste', $2, $3, 9)", [att, ago(d), body]);
  }
  for (const d of [800, 700]) {
    await db.query("INSERT INTO message_views (tenant_id, conversation_id, viewer_id, viewer_name, action, at) VALUES ('school-a', $1, 'adm1', 'Ms. Admin', 'opened', $2)", [conv, ago(d)]);
    await db.query("INSERT INTO post_edits (tenant_id, post_id, title, body, edited_by, edited_at) VALUES ('school-a', $1, 't', 'b', 't1', $2)", [post, ago(d)]);
  }
  await db.query("DELETE FROM audit_log");
  for (const d of [1200, 1000]) await db.query("INSERT INTO audit_log (tenant_id, actor_id, action, at) VALUES ('school-a', 'adm1', 'settings.bell', $1)", [ago(d)]);
  await db.query("INSERT INTO grade_history (tenant_id, assignment_id, student_id, score, changed_by, changed_at) VALUES ('school-a', gen_random_uuid(), 's1', 5, 't1', $1)", [ago(5000)]);
  await db.query("INSERT INTO attendance_history (tenant_id, course_id, day, student_id, status, changed_by, changed_at) VALUES ('school-a', gen_random_uuid(), '2015-01-05', 's1', 'present', 't1', $1)", [ago(5000)]);
  await db.exec("SET session_replication_role = origin");
  const grades = Number((await db.query("SELECT count(*)::int AS n FROM grade_history"))[0].n);
  const attendance = Number((await db.query("SELECT count(*)::int AS n FROM attendance_history"))[0].n);

  const said: string[] = [];
  const log = { log: (...a: unknown[]) => said.push(a.join(" ")), error: (...a: unknown[]) => said.push(`ERR ${a.join(" ")}`) };
  const out = await retention.sweep(db, { now, log });
  assert.deepEqual(out, { writing_events: 1, quiz_events: 1, message_views: 1, post_edits: 1, audit_log: 1 });
  assert.deepEqual((await db.query("SELECT body, chars FROM writing_events WHERE submission_id = $1 ORDER BY at", [sub])).map((r) => [r.body, r.chars]), [["", 9], ["new paste", 9]], "text cleared, the count stays");
  assert.deepEqual((await db.query("SELECT body FROM quiz_events WHERE attempt_id = $1 ORDER BY at", [att])).map((r) => r.body), ["", "new paste"]);
  assert.equal((await db.query("SELECT 1 FROM message_views WHERE conversation_id = $1", [conv])).length, 1);
  assert.equal((await db.query("SELECT 1 FROM post_edits WHERE post_id = $1", [post])).length, 1);
  assert.equal((await db.query("SELECT 1 FROM audit_log")).length, 1);
  assert.equal(Number((await db.query("SELECT count(*)::int AS n FROM grade_history"))[0].n), grades, "grade history is the education record");
  assert.equal(Number((await db.query("SELECT count(*)::int AS n FROM attendance_history"))[0].n), attendance);
  assert.ok(said.some((s) => /retention sweep: writing_events 1 cleared/.test(s)), said.join("\n"));
  assert.ok(!said.some((s) => s.startsWith("ERR")));

  // The review log is still append-only for everything newer than two years.
  await assert.rejects(db.query("DELETE FROM message_views WHERE conversation_id = $1", [conv]), /never deleted/);
  // Once a day only.
  retention._resetForTests();
  assert.ok(await retention.maybeSweep(db, { now: now.getTime(), log }));
  assert.equal(await retention.maybeSweep(db, { now: now.getTime() + 3_600_000, log }), null);
  assert.equal(retention.WINDOWS.activity, "3 years");
});

test("retention sweep: one step failing never stops the others", async () => {
  const seen: string[] = [];
  const fake = { query: async (sql: string) => { seen.push(sql); if (sql.includes("message_views")) throw Object.assign(new Error("no"), { code: "P0001" }); return [{ n: 0 }]; } };
  const said: string[] = [];
  const out = await retention.sweep(fake, { log: { log: (s: unknown) => said.push(String(s)), error: (s: unknown) => said.push(`ERR ${s}`) } });
  assert.equal(seen.length, 5);
  assert.equal(out.message_views, null);
  assert.equal(out.audit_log, 0);
  assert.ok(said.some((s) => s === "ERR learning: retention sweep failed on message_views (code P0001)"));
});
