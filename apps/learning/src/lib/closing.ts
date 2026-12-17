import { audit, type AuditAction, type AuditDetail } from "./audit";
import { getDb, type Queryable } from "./db";
import { dueFrom } from "./cartridge";
import type { Assignment } from "./assignments";
import { gradeFor, inPeriod, wholePercent } from "./grade-math";
import { asClosed, bookFrom, loadBook, settingsOf, type Gradebook, type Student } from "./gradebook";
import { closeLock, datesSetOn, jsonOf, listCloses, listPeriods, openNow, toReopening, type Reopening } from "./period-lock";
import {
  around, autoCloses, CLOSING_LIMITS, changedSince, cleanReason, inside, parsePercent, shortestFirst, type Exported,
} from "./closing-rules";
import { closeState, finalsOf, type CloseState, type FinalDetail, type FinalKind } from "./finals-store";
import { courseSetup, schoolClosing, SCHOOL_TZ } from "./school-grading";
import { alignedStandards } from "./standards-math";
import { addDays, todayIn } from "./planner";
import type { Period } from "./periods";

/**
 * Closing a grading period and everything after it (gradebook plan step 1):
 * saving each student's final per class, a school admin changing one final
 * or opening one class again, teachers asking for that, and automatic
 * closing. The rules are in closing-rules.ts, the write lock in
 * period-lock.ts, reading in finals-store.ts and gradebook.ts.
 *
 * A saved final is never rewritten: a change is a new version with who,
 * when and (for an admin's change) why. The reasons live here only, for the
 * class's teachers and school admins; the activity log says what was done
 * and never a grade or a reason.
 */

/** `admin`: isSchoolAdmin(me), from Signify ID. Admin actions refuse without it, whatever the page did. */
export type Actor = { tenantId: string; id: string; name: string; admin: boolean };
const AUTO = "auto";
const auto = (tenantId: string): Actor => ({ tenantId, id: AUTO, name: "", admin: true });

const UUID = /^[0-9a-f-]{36}$/i;
const iso = (v: unknown) => new Date(v as string).toISOString();
const nobody = (id: string): Student => ({ id, name: "", sortKey: "", factsName: "" });

const log = (a: Actor, action: AuditAction, target: { type: string; id: string }, detail: AuditDetail) =>
  audit({ tenantId: a.tenantId, id: a.id, name: a.name || (a.id === AUTO ? "Signify Learning" : "") }, action, target, detail);

async function courseName(q: Queryable, tenantId: string, courseId: string): Promise<string | null> {
  if (!UUID.test(courseId)) return null;
  const [r] = await q.query("SELECT name FROM courses WHERE tenant_id = $1 AND id = $2 AND kind <> 'club'", [tenantId, courseId]);
  return r ? String(r.name) : null;
}

/** One change to periods, finals and reopenings at a time, with no grade written meanwhile. */
async function alone(q: Queryable, tenantId: string) {
  await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`periods:${tenantId}`]);
  await closeLock(q, tenantId);
}

// ---------- saving finals ----------

/** Key order never matters (jsonb keeps its own). */
function stable(v: unknown): string {
  if (!v || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => `${JSON.stringify(k)}:${stable(x)}`).join(",")}}`;
}

/** What a final needs of an assignment; the rest (instructions, quiz questions) is not copied. */
const slim = (a: Assignment): Assignment => ({ ...a, instructions: "", instructionsDoc: null, standards: alignedStandards(a), rubric: null, quiz: null });

/**
 * Works out and saves one class's finals for one period. First time: from
 * the class as it is now. Closing again (`reopening`): with the settings it
 * was closed with, or its current ones if the admin chose that; work with no
 * due date stays as it first stood. Only changed finals get a new version,
 * and a final an admin set stays as they set it.
 */
async function saveClass(q: Queryable, actor: Actor, courseId: string, period: Period, reopening: Reopening | null): Promise<number> {
  const ctx = { tenantId: actor.tenantId, userId: actor.id };
  const data = await loadBook(ctx, courseId, undefined, q);
  const base = await closeState(actor.tenantId, courseId, period.id, q);
  const state: CloseState | null = base && reopening
    ? { ...base, reopened: reopening, reopenings: [...base.reopenings.filter((r) => r.id !== reopening.id), reopening] } : base;
  const again = !!state?.closedAt;
  const d = again ? asClosed(data, state!, !!reopening?.useCurrent) : data;
  const counts = new Set(d.assignments.filter((a) => inPeriod(a, period)).map((a) => a.id));
  const was = state?.finals ?? new Map();
  const ids = new Set([...d.grades.filter((g) => counts.has(g.assignmentId)).map((g) => g.studentId), ...was.keys()]);
  const gb = bookFrom(data, [...ids].map(nobody), period, { live: true }, state);

  const graded = new Set(d.grades.map((g) => g.assignmentId));
  const undated = d.assignments.filter((a) => !a.dueOn && graded.has(a.id)).map(slim);
  const keep = new Set(undated.map((a) => a.id));
  await q.query(
    `INSERT INTO period_class_closes (tenant_id, period_id, course_id, version, settings, undated, closed_by)
     VALUES ($1, $2, $3, (SELECT coalesce(max(version), 0) + 1 FROM period_class_closes WHERE period_id = $2 AND course_id = $3), $4::jsonb, $5::jsonb, $6)`,
    [actor.tenantId, period.id, courseId, JSON.stringify(settingsOf(d)),
      JSON.stringify({ assignments: undated, grades: d.grades.filter((g) => keep.has(g.assignmentId)).map((g) => ({ ...g, comment: "", rubric: null, parts: null })) }), actor.id]);

  let saved = 0;
  for (const r of gb.rows) {
    const last = was.get(r.student.id);
    if (last?.kind === "override") continue;
    const detail: FinalDetail = {
      byCategory: r.grade.byCategory, counted: r.grade.counted, dropped: r.grade.dropped,
      ...(r.standards ? { standards: r.standards } : {}),
    };
    const part = (x: FinalDetail) => stable({ c: x.byCategory, s: x.standards ?? null });
    if (last && last.percent === r.grade.percent && last.letter === r.letter && last.gpa === r.gpa && part(last.detail) === part(detail)) continue;
    await addVersion(q, actor, { courseId, periodId: period.id, studentId: r.student.id, kind: last ? "reclose" : "close", percent: r.grade.percent, letter: r.letter, gpa: r.gpa, detail, reason: "" });
    saved++;
  }
  return saved;
}

async function addVersion(q: Queryable, actor: Actor, f: {
  courseId: string; periodId: string; studentId: string; kind: FinalKind; percent: number | null; letter: string; gpa: number | null; detail: FinalDetail; reason: string;
}) {
  await q.query(
    `INSERT INTO period_finals (tenant_id, period_id, course_id, student_id, version, kind, percent, letter, gpa, detail, reason, changed_by, changed_by_name)
     VALUES ($1, $2, $3, $4, (SELECT coalesce(max(version), 0) + 1 FROM period_finals WHERE period_id = $2 AND course_id = $3 AND student_id = $4),
             $5, $6, $7, $8, $9::jsonb, $10, $11, $12)`,
    [actor.tenantId, f.periodId, f.courseId, f.studentId, f.kind, f.percent, f.letter, f.gpa, JSON.stringify(f.detail), f.reason, actor.id, actor.name.slice(0, 200)]);
}

/**
 * The classes with something to save: graded work due in the period, or
 * graded work with no due date in a class taught since the period began (so
 * last year's classes don't get finals in this year's quarter).
 */
async function classesToSave(q: Queryable, tenantId: string, p: Period): Promise<string[]> {
  const rows = await q.query(
    `SELECT c.id FROM courses c WHERE c.tenant_id = $1 AND c.kind <> 'club' AND EXISTS (
       SELECT 1 FROM assignments a JOIN grades g ON g.assignment_id = a.id
        WHERE a.tenant_id = $1 AND a.course_id = c.id AND a.archived = false
          AND ((a.due_on >= $2::date AND a.due_on <= $3::date) OR (a.due_on IS NULL AND (c.created_at >= $2::date
               OR EXISTS (SELECT 1 FROM section_teachers s WHERE s.course_id = c.id AND s.last_seen >= $2::date)))))
      ORDER BY c.name, c.id`,
    [tenantId, p.startsOn, p.endsOn]);
  return rows.map((r) => String(r.id));
}

// ---------- closing a period ----------

export type CloseResult =
  | { ok: true; closed: string[]; classes: number }
  | { ok: false; reason: "forbidden" | "missing" | "already" | "early" };

/** Closes a period for the whole school, with the open ones inside it. */
export async function closePeriod(actor: Actor, periodId: string, today = todayIn(SCHOOL_TZ)): Promise<CloseResult> {
  if (!actor.admin) return { ok: false, reason: "forbidden" };
  const db = await getDb();
  const out = await db.tx(async (q) => {
    await alone(q, actor.tenantId);
    const all = await listPeriods(actor.tenantId, q);
    const closes = await listCloses(actor.tenantId, q);
    const p = all.find((x) => x.id === periodId);
    if (!p) return { ok: false, reason: "missing" } as const;
    if (closes.has(p.id)) return { ok: false, reason: "already" } as const;
    if (today < p.endsOn) return { ok: false, reason: "early" } as const;
    const within = inside(all, p);
    // A class open again for a quarter inside closes first, or this would save a half-finished quarter.
    const ids = new Set(within.map((x) => x.id));
    for (const r of await q.query("SELECT * FROM period_reopenings WHERE tenant_id = $1 AND closed_at IS NULL", [actor.tenantId])) {
      const o = toReopening(r);
      if (o.periodIds.some((x) => ids.has(x))) await recloseIn(q, actor, all, o);
    }
    const targets = [...within.filter((x) => !closes.has(x.id)), p];
    const classes = new Set<string>();
    for (const t of targets) {
      for (const c of await classesToSave(q, actor.tenantId, t)) { classes.add(c); await saveClass(q, actor, c, t, null); }
      await q.query("INSERT INTO period_closes (period_id, tenant_id, closed_by, closed_by_name) VALUES ($1, $2, $3, $4)", [t.id, actor.tenantId, actor.id, actor.name.slice(0, 200)]);
    }
    return { ok: true, targets, classes: classes.size } as const;
  });
  if (!out.ok) return out;
  for (const t of out.targets) await log(actor, "period.close", { type: "grading_period", id: t.id }, { name: t.name, from: t.startsOn, to: t.endsOn });
  return { ok: true, closed: out.targets.map((t) => t.name), classes: out.classes };
}

// ---------- one class open again ----------

async function recloseIn(q: Queryable, actor: Actor, all: Period[], o: Reopening) {
  for (const p of shortestFirst(all.filter((x) => o.periodIds.includes(x.id)))) await saveClass(q, actor, o.courseId, p, o);
  await q.query("UPDATE period_reopenings SET closed_at = now(), closed_by = $3, closed_by_name = $4 WHERE tenant_id = $1 AND id = $2",
    [actor.tenantId, o.id, actor.id, actor.name.slice(0, 200)]);
}

export type ReopenResult =
  | { ok: true; until: string; periods: string[] }
  | { ok: false; reason: "forbidden" | "missing" | "reason" | "days" | "open" };

export type ReopenInput = { days: unknown; reason: unknown; useCurrent?: boolean };

/** Opens one class again for a closed period until the end of the day `days` from today; then it closes by itself. */
export async function reopenClass(actor: Actor, courseId: string, periodId: string, input: ReopenInput, today = todayIn(SCHOOL_TZ)): Promise<ReopenResult> {
  if (!actor.admin) return { ok: false, reason: "forbidden" };
  const reason = cleanReason(input.reason);
  if (!reason) return { ok: false, reason: "reason" };
  const days = Number(input.days);
  if (!Number.isInteger(days) || days < 1 || days > CLOSING_LIMITS.reopenDays) return { ok: false, reason: "days" };
  const until = dueFrom(`${addDays(today, days)}T23:59:59`, SCHOOL_TZ)!.dueAt;
  const db = await getDb();
  const out = await db.tx(async (q) => {
    await alone(q, actor.tenantId);
    const all = await listPeriods(actor.tenantId, q);
    const closes = await listCloses(actor.tenantId, q);
    const p = all.find((x) => x.id === periodId);
    const course = await courseName(q, actor.tenantId, courseId);
    if (!p || !closes.has(p.id) || course === null) return { ok: false, reason: "missing" } as const;
    const list = around(all, p).filter((x) => closes.has(x.id));
    const ids = list.map((x) => x.id);
    for (const r of await q.query("SELECT * FROM period_reopenings WHERE tenant_id = $1 AND course_id = $2 AND closed_at IS NULL", [actor.tenantId, courseId])) {
      const o = toReopening(r);
      if (!o.periodIds.some((x) => ids.includes(x))) continue;
      if (Date.parse(o.until) > Date.now()) return { ok: false, reason: "open" } as const;
      await recloseIn(q, auto(actor.tenantId), all, o);
    }
    await q.query(
      `INSERT INTO period_reopenings (tenant_id, course_id, period_id, period_ids, reason, use_current, opened_by, opened_by_name, until)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9)`,
      [actor.tenantId, courseId, p.id, JSON.stringify(ids), reason, !!input.useCurrent, actor.id, actor.name.slice(0, 200), until]);
    // Opening the class answers a teacher who was waiting for it.
    await q.query(
      `UPDATE reopen_requests SET status = 'approved', answered_by = $3, answered_by_name = $4, answered_at = now()
        WHERE tenant_id = $1 AND course_id = $2 AND period_id IN (SELECT x::uuid FROM jsonb_array_elements_text($5::jsonb) x) AND status = 'waiting'`,
      [actor.tenantId, courseId, actor.id, actor.name.slice(0, 200), JSON.stringify(ids)]);
    return { ok: true, p, course, list } as const;
  });
  if (!out.ok) return out;
  await log(actor, "period.reopen", { type: "course", id: courseId }, { course: out.course, period: out.p.name, to: addDays(today, days) });
  return { ok: true, until, periods: out.list.map((x) => x.name) };
}

/** Closes a class again before its time runs out (an admin, or the class's teacher: the route checks). */
export async function closeAgain(actor: Actor, courseId: string, periodId: string): Promise<boolean> {
  const db = await getDb();
  const out = await db.tx(async (q) => {
    await alone(q, actor.tenantId);
    const o = (await openNow(actor.tenantId, UUID.test(courseId) ? courseId : "00000000-0000-0000-0000-000000000000", q)).find((r) => r.periodIds.includes(periodId));
    if (!o) return null;
    const all = await listPeriods(actor.tenantId, q);
    await recloseIn(q, actor, all, o);
    return { course: await courseName(q, actor.tenantId, courseId), period: all.find((p) => p.id === o.periodId)?.name };
  });
  if (out) await log(actor, "period.reclose", { type: "course", id: courseId }, out);
  return !!out;
}

/** Every time a class was opened again for a period, newest first, with why (its teachers and school admins only). */
export async function timesOpened(tenantId: string, courseId: string, periodId: string): Promise<(Reopening & { closedAt: string | null })[]> {
  const db = await getDb();
  const rows = await db.query(
    "SELECT * FROM period_reopenings WHERE tenant_id = $1 AND course_id = $2 AND period_ids @> $3::jsonb ORDER BY opened_at DESC",
    [tenantId, courseId, JSON.stringify([periodId])]);
  return rows.map((r) => ({ ...toReopening(r), closedAt: r.closed_at ? iso(r.closed_at) : null }));
}

// ---------- an admin changes one final ----------

export type FinalResult = { ok: true; changed: boolean } | { ok: false; reason: "forbidden" | "missing" | "reason" | "percent" };

/**
 * A school admin sets one student's final. The letter and GPA points follow
 * from the scale the period was closed with. `students`: the class list from
 * Signify ID, for someone who has no final yet.
 */
export async function changeFinal(
  actor: Actor, courseId: string, periodId: string, student: { id: string; name?: string }, input: { percent: unknown; reason: unknown }, students: Set<string> = new Set(),
): Promise<FinalResult> {
  if (!actor.admin) return { ok: false, reason: "forbidden" };
  const reason = cleanReason(input.reason);
  if (!reason) return { ok: false, reason: "reason" };
  const percent = parsePercent(input.percent);
  if (percent === "bad") return { ok: false, reason: "percent" };
  const db = await getDb();
  const out = await db.tx(async (q) => {
    await alone(q, actor.tenantId);
    const course = await courseName(q, actor.tenantId, courseId);
    const p = (await listPeriods(actor.tenantId, q)).find((x) => x.id === periodId);
    const state = course !== null && p ? await closeState(actor.tenantId, courseId, p.id, q) : null;
    if (!p || !state?.closedAt) return { ok: false, reason: "missing" } as const;
    const last = state.finals.get(student.id);
    if (!last && !students.has(student.id)) return { ok: false, reason: "missing" } as const;
    const scale = state.own?.settings.band.rows ?? (await courseSetup({ tenantId: actor.tenantId, userId: actor.id }, courseId, q)).band.rows;
    const { letter, gpa } = gradeFor(percent, scale);
    if (last && last.kind === "override" && last.percent === percent) return { ok: true, changed: false, course, p } as const;
    await addVersion(q, actor, {
      courseId, periodId: p.id, studentId: student.id, kind: "override", percent, letter, gpa, reason,
      detail: last?.detail ?? { byCategory: {}, counted: 0, dropped: [] },
    });
    return { ok: true, changed: true, course, p } as const;
  });
  if (!out.ok) return out;
  if (out.changed) await log(actor, "final.change", { type: "course", id: courseId }, { course: out.course, period: out.p.name, student: student.name || student.id });
  return { ok: true, changed: out.changed };
}

export type FinalVersion = {
  version: number; kind: FinalKind; whole: number | null; percent: number | null; letter: string;
  reason: string; by: string; byName: string; at: string;
};

/**
 * Every version of the finals in a class and period, newest first per
 * student. For the class's teachers and school admins ONLY: it holds who
 * changed a grade and why. Never on a student's or parent's page.
 */
export async function finalHistory(tenantId: string, courseId: string, periodId: string): Promise<Map<string, FinalVersion[]>> {
  const out = new Map<string, FinalVersion[]>();
  if (!UUID.test(courseId) || !UUID.test(periodId)) return out;
  const db = await getDb();
  const rows = await db.query(
    "SELECT * FROM period_finals WHERE tenant_id = $1 AND course_id = $2 AND period_id = $3 ORDER BY student_id, version DESC", [tenantId, courseId, periodId]);
  for (const r of rows) {
    const id = String(r.student_id), percent = r.percent == null ? null : Number(r.percent);
    out.set(id, [...(out.get(id) ?? []), {
      version: Number(r.version), kind: r.kind as FinalKind, percent, whole: percent === null ? null : wholePercent(percent), letter: String(r.letter),
      reason: String(r.reason), by: String(r.changed_by), byName: String(r.changed_by_name), at: iso(r.changed_at),
    }]);
  }
  return out;
}

// ---------- a teacher asks ----------

export type ReopenRequest = {
  id: string; courseId: string; courseName: string; periodId: string; periodName: string; reason: string;
  status: "waiting" | "approved" | "refused" | "withdrawn"; askedBy: string; askedByName: string; askedAt: string;
  answer: string; answeredByName: string; answeredAt: string | null;
};

const REQUESTS = `SELECT r.*, c.name AS course_name, p.name AS period_name FROM reopen_requests r
  JOIN courses c ON c.id = r.course_id JOIN grading_periods p ON p.id = r.period_id WHERE r.tenant_id = $1`;

const toRequest = (r: Record<string, unknown>): ReopenRequest => ({
  id: String(r.id), courseId: String(r.course_id), courseName: String(r.course_name), periodId: String(r.period_id), periodName: String(r.period_name),
  reason: String(r.reason), status: r.status as ReopenRequest["status"], askedBy: String(r.asked_by), askedByName: String(r.asked_by_name), askedAt: iso(r.asked_at),
  answer: String(r.answer ?? ""), answeredByName: String(r.answered_by_name ?? ""), answeredAt: r.answered_at ? iso(r.answered_at) : null,
});

/** A class's teacher (the route checks) asks for it to be opened again. One waiting request per class and period. */
export async function askReopen(actor: Actor, courseId: string, periodId: string, why: unknown): Promise<{ ok: true } | { ok: false; reason: "missing" | "reason" | "waiting" | "open" }> {
  const reason = cleanReason(why);
  if (!reason) return { ok: false, reason: "reason" };
  const db = await getDb();
  const out = await db.tx(async (q) => {
    await alone(q, actor.tenantId);
    const course = await courseName(q, actor.tenantId, courseId);
    const close = (await listCloses(actor.tenantId, q)).get(periodId);
    if (course === null || !close) return { ok: false, reason: "missing" } as const;
    if ((await openNow(actor.tenantId, courseId, q)).some((r) => r.periodIds.includes(periodId))) return { ok: false, reason: "open" } as const;
    const made = await q.query(
      `INSERT INTO reopen_requests (tenant_id, course_id, period_id, reason, asked_by, asked_by_name) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (course_id, period_id) WHERE status = 'waiting' DO NOTHING RETURNING id`,
      [actor.tenantId, courseId, periodId, reason, actor.id, actor.name.slice(0, 200)]);
    if (!made[0]) return { ok: false, reason: "waiting" } as const;
    return { ok: true, course, period: (await listPeriods(actor.tenantId, q)).find((p) => p.id === periodId)?.name } as const;
  });
  if (!out.ok) return out;
  await log(actor, "period.ask", { type: "course", id: courseId }, { course: out.course, period: out.period });
  return { ok: true };
}

/** The teacher takes a waiting request back. */
export async function withdrawRequest(actor: Actor, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const db = await getDb();
  const [done] = await db.query(
    "UPDATE reopen_requests SET status = 'withdrawn', answered_at = now() WHERE tenant_id = $1 AND id = $2 AND asked_by = $3 AND status = 'waiting' RETURNING id",
    [actor.tenantId, id, actor.id]);
  if (!done) return false;
  const [r] = (await db.query(`${REQUESTS} AND r.id = $2`, [actor.tenantId, id])).map(toRequest);
  await log(actor, "period.ask", { type: "course", id: r.courseId }, { course: r.courseName, period: r.periodName, op: "withdrawn" });
  return true;
}

/** A school admin opens the class for the teacher's reason, or says no (with a note if they like). */
export async function answerRequest(
  actor: Actor, id: string, answer: { approve: true; days: unknown } | { approve: false; note?: unknown }, today = todayIn(SCHOOL_TZ),
): Promise<{ ok: true } | { ok: false; reason: "forbidden" | "missing" | "reason" | "days" | "open" }> {
  if (!actor.admin) return { ok: false, reason: "forbidden" };
  if (!UUID.test(id)) return { ok: false, reason: "missing" };
  const db = await getDb();
  const [row] = await db.query(`${REQUESTS} AND r.id = $2 AND r.status = 'waiting'`, [actor.tenantId, id]);
  if (!row) return { ok: false, reason: "missing" };
  const r = toRequest(row);
  if (answer.approve) {
    const opened = await reopenClass(actor, r.courseId, r.periodId, { days: answer.days, reason: r.reason }, today);
    if (!opened.ok) return opened;
  } else {
    const done = await db.query(
      `UPDATE reopen_requests SET status = 'refused', answer = $3, answered_by = $4, answered_by_name = $5, answered_at = now()
        WHERE tenant_id = $1 AND id = $2 AND status = 'waiting' RETURNING id`,
      [actor.tenantId, id, cleanReason(answer.note) ?? "", actor.id, actor.name.slice(0, 200)]);
    if (!done[0]) return { ok: false, reason: "missing" };
  }
  await log(actor, "period.answer", { type: "course", id: r.courseId }, { course: r.courseName, period: r.periodName, op: answer.approve ? "approved" : "refused" });
  return { ok: true };
}

/** The school's waiting requests, oldest first (school admins). */
export async function waitingRequests(tenantId: string): Promise<ReopenRequest[]> {
  const db = await getDb();
  return (await db.query(`${REQUESTS} AND r.status = 'waiting' ORDER BY r.asked_at`, [tenantId])).map(toRequest);
}

/** The newest request for a class and period, for its gradebook. */
export async function lastRequest(tenantId: string, courseId: string, periodId: string): Promise<ReopenRequest | null> {
  const db = await getDb();
  const [r] = await db.query(`${REQUESTS} AND r.course_id = $2 AND r.period_id = $3 ORDER BY r.asked_at DESC LIMIT 1`, [tenantId, courseId, periodId]);
  return r ? toRequest(r) : null;
}

// ---------- by itself ----------

/** Closes what is due: classes whose time ran out, and periods past their grace window where the school turned that on. */
export async function settle(tenantId: string, today = todayIn(SCHOOL_TZ)): Promise<{ reclosed: number; closed: string[] }> {
  const db = await getDb();
  const me = auto(tenantId);
  let reclosed = 0;
  for (const row of await db.query("SELECT id FROM period_reopenings WHERE tenant_id = $1 AND closed_at IS NULL AND until <= now()", [tenantId])) {
    const done = await db.tx(async (q) => {
      await alone(q, tenantId);
      const [r] = await q.query("SELECT * FROM period_reopenings WHERE id = $1 AND closed_at IS NULL", [row.id]);
      if (!r) return null;
      const o = toReopening(r), all = await listPeriods(tenantId, q);
      await recloseIn(q, me, all, o);
      return { id: o.courseId, course: await courseName(q, tenantId, o.courseId), period: all.find((p) => p.id === o.periodId)?.name };
    });
    if (!done) continue;
    reclosed++;
    await log(me, "period.reclose", { type: "course", id: done.id }, { course: done.course, period: done.period });
  }
  const closed: string[] = [];
  const setting = (await schoolClosing(tenantId)).value;
  if (setting.auto) {
    const closes = await listCloses(tenantId);
    const set = await datesSetOn(tenantId);
    for (const p of shortestFirst(await listPeriods(tenantId))) {
      if (closes.has(p.id) || !autoCloses(p, set.get(p.id) ?? null, setting, today)) continue;
      const r = await closePeriod(me, p.id, today);
      if (r.ok) closed.push(...r.closed);
    }
  }
  return { reclosed, closed };
}

/** Every school with grading periods; one school's failure never stops the others. */
export async function settleAll(): Promise<void> {
  const db = await getDb();
  for (const r of await db.query("SELECT DISTINCT tenant_id FROM grading_periods")) {
    try { await settle(String(r.tenant_id)); } catch (e) {
      console.error("learning: closing grading periods failed for a school, code:", (e as { code?: string }).code ?? "-", (e as Error).message);
    }
  }
}

// ---------- the FACTS file ----------

/** Remembers what a class's FACTS file held, so a later change can be pointed out. */
export async function recordExport(tenantId: string, userId: string, courseId: string, periodId: string, gb: Gradebook): Promise<void> {
  const db = await getDb();
  const grades: Exported = Object.fromEntries(gb.rows.map((r) => [r.student.id, { whole: r.whole, letter: r.letter }]));
  await db.query("INSERT INTO facts_exports (tenant_id, course_id, period_id, grades, exported_by) VALUES ($1, $2, $3, $4::jsonb, $5)",
    [tenantId, courseId, periodId, JSON.stringify(grades), userId]);
}

/** The last FACTS file downloaded for a class and period. */
export async function lastExport(tenantId: string, courseId: string, periodId: string, q?: Queryable): Promise<{ at: string; grades: Exported } | null> {
  const db = q ?? await getDb();
  const [r] = await db.query("SELECT grades, exported_at FROM facts_exports WHERE tenant_id = $1 AND course_id = $2 AND period_id = $3 ORDER BY id DESC LIMIT 1", [tenantId, courseId, periodId]);
  return r ? { at: iso(r.exported_at), grades: jsonOf<Exported>(r.grades) } : null;
}

// ---------- the lists admins and teachers see ----------

export type ClassState = {
  id: string; name: string;
  /** Handed in or due in the period and handed in with no grade yet. */
  toGrade: number;
  finals: number;
  openUntil: string | null;
  /** Finals that no longer match the class's last FACTS file. */
  changedSinceExport: number;
};

/** Every class with work or finals in a period (school admins). */
export async function periodClasses(tenantId: string, p: Period): Promise<ClassState[]> {
  const db = await getDb();
  const rows = await db.query(
    `SELECT c.id, c.name,
            (SELECT count(*)::int FROM assignments a JOIN submissions s ON s.assignment_id = a.id AND s.submitted_at IS NOT NULL
               LEFT JOIN grades g ON g.assignment_id = a.id AND g.student_id = s.student_id
              WHERE a.course_id = c.id AND a.archived = false AND a.published AND a.due_on BETWEEN $2::date AND $3::date
                AND (g.assignment_id IS NULL OR (g.score IS NULL AND g.flag IS NULL AND (g.levels IS NULL OR g.levels = '{}'::jsonb)))) AS to_grade
       FROM courses c
      WHERE c.tenant_id = $1 AND c.kind <> 'club'
        AND (EXISTS (SELECT 1 FROM assignments a WHERE a.course_id = c.id AND a.archived = false AND a.due_on BETWEEN $2::date AND $3::date)
          OR EXISTS (SELECT 1 FROM period_class_closes k WHERE k.course_id = c.id AND k.period_id = $4))
      ORDER BY c.name`,
    [tenantId, p.startsOn, p.endsOn, p.id]);
  const open = await openNow(tenantId);
  const out: ClassState[] = [];
  for (const r of rows) {
    const id = String(r.id);
    const finals = await finalsOf(tenantId, id, p.id);
    const sent = finals.size ? await lastExport(tenantId, id, p.id) : null;
    const changed = sent ? [...finals].filter(([s, f]) => sent.grades[s] && changedSince(sent.grades, s, { whole: f.percent === null ? null : wholePercent(f.percent), letter: f.letter })).length : 0;
    out.push({
      id, name: String(r.name), toGrade: Number(r.to_grade), finals: finals.size,
      openUntil: open.find((o) => o.courseId === id && o.periodIds.includes(p.id))?.until ?? null, changedSinceExport: changed,
    });
  }
  return out;
}

export type TeacherNotice =
  | { kind: "changed"; courseId: string; courseName: string; periodId: string; periodName: string; count: number }
  | { kind: "approved" | "refused"; courseId: string; courseName: string; periodId: string; periodName: string; answer: string };

/** For a teacher's home page: finals an admin changed, and answers to their requests, since they last looked (at most 30 days). */
export async function teacherNotices(tenantId: string, userId: string, courseIds: string[]): Promise<TeacherNotice[]> {
  const ids = courseIds.filter((c) => UUID.test(c));
  if (!ids.length) return [];
  const db = await getDb();
  const [changed, answered] = await Promise.all([
    db.query(
      `SELECT f.course_id, f.period_id, c.name AS course_name, p.name AS period_name, count(DISTINCT f.student_id)::int AS n
         FROM period_finals f JOIN courses c ON c.id = f.course_id JOIN grading_periods p ON p.id = f.period_id
         LEFT JOIN finals_seen s ON s.user_id = $2 AND s.course_id = f.course_id AND s.period_id = f.period_id
        WHERE f.tenant_id = $1 AND f.course_id = ANY($3::uuid[]) AND f.kind = 'override' AND f.changed_by <> $2
          AND f.changed_at > greatest(coalesce(s.seen_at, '-infinity'::timestamptz), now() - interval '30 days')
        GROUP BY 1, 2, 3, 4 ORDER BY 3, 4`, [tenantId, userId, ids]),
    db.query(
      `SELECT r.*, c.name AS course_name, p.name AS period_name FROM reopen_requests r
         JOIN courses c ON c.id = r.course_id JOIN grading_periods p ON p.id = r.period_id
         LEFT JOIN finals_seen s ON s.user_id = $2 AND s.course_id = r.course_id AND s.period_id = r.period_id
        WHERE r.tenant_id = $1 AND r.asked_by = $2 AND r.course_id = ANY($3::uuid[]) AND r.status IN ('approved', 'refused')
          AND r.answered_at > greatest(coalesce(s.seen_at, '-infinity'::timestamptz), now() - interval '30 days')
        ORDER BY r.answered_at DESC`, [tenantId, userId, ids]),
  ]);
  const base = (r: Record<string, unknown>) => ({ courseId: String(r.course_id), courseName: String(r.course_name), periodId: String(r.period_id), periodName: String(r.period_name) });
  return [
    ...changed.map((r) => ({ kind: "changed" as const, ...base(r), count: Number(r.n) })),
    ...answered.map((r) => ({ kind: r.status as "approved" | "refused", ...base(r), answer: String(r.answer ?? "") })),
  ];
}

/** The teacher has looked at this class's finals. */
export async function markFinalsSeen(tenantId: string, userId: string, courseId: string, periodId: string): Promise<void> {
  const db = await getDb();
  await db.query(
    `INSERT INTO finals_seen (tenant_id, user_id, course_id, period_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, course_id, period_id) DO UPDATE SET seen_at = now()`, [tenantId, userId, courseId, periodId]);
}
