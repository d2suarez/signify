import { getDb, type Queryable } from "./db";
import { checkPeriod, type Period, type PeriodProblem } from "./periods";
import { assignmentLock, listCloses, listPeriods, lockCheck, PeriodClosedError, writeLock } from "./period-lock";
import { todayIn } from "./planner";
import type { Assignment } from "./assignments";

/**
 * Grades, grade categories, the school's grading periods, and how a course
 * grade is worked out.
 *
 * A grade is a score, a flag, or both:
 *   - no score, no flag: not graded yet; left out of the course grade.
 *   - missing: counts as zero until a score replaces it.
 *   - exempt: left out, whatever the score.
 *   - late: a mark; the school's late policy (late-policy.ts) may take a
 *     penalty off the score when the gradebook works it out. The score
 *     stored is always the raw score; a teacher's change to the penalty is
 *     `lateOverride`.
 * Every change is appended to grade_history first.
 */

type Ctx = { tenantId: string; userId: string };
const UUID = /^[0-9a-f-]{36}$/i;

import { FLAGS, MAX_DROP, parseScore, type Flag } from "./grade-math";
import { cleanNotes, cleanParts, cleanSelection, isParts, partsScore, type PartMarks, type PartNotes, type RubricSelection } from "./rubric";
import { alignedStandards, cleanLevels, topLevel } from "./standards-math";
import { courseGrading } from "./standards";
import { normalizeOverride, type LateOverride } from "./late-policy";
export { parseScore };
export const MAX_COMMENT = 5000;

export type Grade = {
  assignmentId: string;
  studentId: string;
  score: number | null;
  flag: Flag | null;
  comment: string;
  /** The rubric level chosen per criterion, when the assignment has a rubric. */
  rubric: RubricSelection | null;
  /** The level reached per standard (standards courses only): standard id → level. */
  levels: Record<string, number> | null;
  /** A sections-and-parts rubric: each part's score and message to the student (shown once released). */
  parts: PartMarks | null;
  /** The teacher waived or changed this grade's late penalty. */
  lateOverride: LateOverride | null;
  gradedAt: string;
};

const json = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v);

function toGrade(r: Record<string, unknown>): Grade {
  return {
    assignmentId: String(r.assignment_id),
    studentId: String(r.student_id),
    score: r.score == null ? null : Number(r.score),
    flag: FLAGS.includes(r.flag as Flag) ? (r.flag as Flag) : null,
    comment: String(r.comment ?? ""),
    rubric: r.rubric ? (typeof r.rubric === "string" ? JSON.parse(r.rubric) : r.rubric) as RubricSelection : null,
    levels: r.levels ? (typeof r.levels === "string" ? JSON.parse(r.levels) : r.levels) as Record<string, number> : null,
    // Never part_notes: those are the teacher's own (partNotesFor).
    parts: r.parts ? json(r.parts) as PartMarks : null,
    lateOverride: normalizeOverride(typeof r.late_override === "string" ? JSON.parse(r.late_override) : r.late_override),
    gradedAt: r.graded_at instanceof Date ? r.graded_at.toISOString() : String(r.graded_at),
  };
}

/** The teacher's own notes per part, by student: for the grading desk only, never a student or parent. */
export async function partNotesFor(ctx: Ctx, assignmentId: string): Promise<Map<string, PartNotes>> {
  if (!UUID.test(assignmentId)) return new Map();
  const db = await getDb();
  const rows = await db.query("SELECT student_id, part_notes FROM grades WHERE tenant_id = $1 AND assignment_id = $2 AND part_notes IS NOT NULL", [ctx.tenantId, assignmentId]);
  return new Map(rows.map((r) => [String(r.student_id), json(r.part_notes) as PartNotes]));
}

export async function courseGrades(ctx: Ctx, courseId: string, q?: Queryable): Promise<Grade[]> {
  const db = q ?? await getDb();
  const rows = await db.query(
    `SELECT g.* FROM grades g JOIN assignments a ON a.id = g.assignment_id
      WHERE g.tenant_id = $1 AND a.tenant_id = $1 AND a.course_id = $2 AND a.archived = false`,
    [ctx.tenantId, courseId],
  );
  return rows.map(toGrade);
}

export async function gradesFor(ctx: Ctx, assignmentId: string): Promise<Grade[]> {
  if (!UUID.test(assignmentId)) return [];
  const db = await getDb();
  const rows = await db.query("SELECT * FROM grades WHERE tenant_id = $1 AND assignment_id = $2", [ctx.tenantId, assignmentId]);
  return rows.map(toGrade);
}

export type GradeInput = { score?: unknown; flag?: unknown; comment?: unknown; rubric?: unknown; levels?: unknown; late?: unknown; parts?: unknown; notes?: unknown };

export type GradeSave =
  | { ok: true; grade: Grade | null; changed: boolean }
  | { ok: false; reason: "not-a-student" | "bad-score" }
  /** The work counts in a closed grading period (its name): nothing is written. */
  | { ok: false; reason: "closed"; period: string };

/**
 * Sets one student's grade on one assignment. `students` is the class's
 * students as Signify ID says right now: a grade is never written for
 * anyone else. Clearing score, flag and comment removes the grade.
 */
export async function setGrade(
  ctx: Ctx, a: Assignment, studentId: string, students: Set<string>, input: GradeInput,
): Promise<GradeSave> {
  if (!students.has(studentId)) return { ok: false, reason: "not-a-student" };
  const typed = parseScore(input.score, a.points);
  if (typed === "bad") return { ok: false, reason: "bad-score" };
  let score: number | null = typed;
  const flag = FLAGS.includes(input.flag as Flag) ? (input.flag as Flag) : null;
  const comment = String(input.comment ?? "").slice(0, MAX_COMMENT).trim();
  // Only levels of this assignment's own rubric; unchanged when not sent (the grid sends none).
  const sentRubric = input.rubric !== undefined;
  const db = await getDb();
  return db.tx(async (t) => {
    const locked = await assignmentLock(t, ctx.tenantId, a.id);
    const rows = await t.query(
      "SELECT * FROM grades WHERE tenant_id = $1 AND assignment_id = $2 AND student_id = $3 FOR UPDATE",
      [ctx.tenantId, a.id, studentId],
    );
    const cur = rows[0] ? toGrade(rows[0]) : null;
    const rubric = sentRubric ? cleanSelection(a.rubric, input.rubric) : a.rubric ? cleanSelection(a.rubric, cur?.rubric) : null;
    const sameRubric = JSON.stringify(rubric) === JSON.stringify(cur?.rubric ?? null);
    // A parts rubric's marks and notes: unchanged when not sent (the grid sends none); only this rubric's own parts.
    const curNotes = rows[0]?.part_notes ? json(rows[0].part_notes) as PartNotes : null;
    const parts = !isParts(a.rubric) ? null : input.parts !== undefined ? cleanParts(a.rubric, input.parts) : cleanParts(a.rubric, cur?.parts);
    const notes = !isParts(a.rubric) ? null : input.notes !== undefined ? cleanNotes(a.rubric, input.notes) : cleanNotes(a.rubric, curNotes);
    // Parts sent with scores: the score is theirs, never the client's number. Every part scored → their
    // total; some still unscored → no score yet (a half-marked paper never counts as a grade).
    // With no part scored the typed score stands (the teacher's own override); the grid sends no parts.
    if (isParts(a.rubric) && input.parts !== undefined) {
      const fromParts = partsScore(a.rubric, parts);
      if (fromParts.score !== null) score = fromParts.complete ? fromParts.score : null;
    }
    const sameParts = JSON.stringify(parts) === JSON.stringify(cur?.parts ?? null) && JSON.stringify(notes) === JSON.stringify(curNotes);
    // Levels only in a standards course, and only for standards this assignment measures.
    // A points course never changes them (nor reads them).
    let levels = cur?.levels ?? null;
    const grading = await courseGrading(ctx, a.courseId, t);
    if (grading.mode === "standards") {
      const aligned = alignedStandards(a), top = topLevel(grading.settings);
      levels = cleanLevels(aligned, top, input.levels !== undefined ? input.levels : cur?.levels);
    }
    const sameLevels = JSON.stringify(levels) === JSON.stringify(cur?.levels ?? null);
    // The late penalty's override: unchanged when not sent (the grid sends none).
    const late = input.late !== undefined ? normalizeOverride(input.late) : cur?.lateOverride ?? null;
    const sameLate = JSON.stringify(late) === JSON.stringify(cur?.lateOverride ?? null);
    const same = cur
      ? cur.score === score && cur.flag === flag && cur.comment === comment && sameRubric && sameLevels && sameLate && sameParts
      : score === null && flag === null && comment === "" && rubric === null && levels === null && parts === null && notes === null;
    if (same) return { ok: true, grade: cur, changed: false } as const;
    if (locked) return { ok: false, reason: "closed", period: locked } as const;

    await t.query(
      `INSERT INTO grade_history (tenant_id, assignment_id, student_id, score, flag, comment, rubric, levels, late_override, changed_by, parts, part_notes)
       VALUES ($1, $2, $3, $4, $5, $6, $8::jsonb, $9::jsonb, $10::jsonb, $7, $11::jsonb, $12::jsonb)`,
      [ctx.tenantId, a.id, studentId, score, flag, comment, ctx.userId, rubric ? JSON.stringify(rubric) : null, levels ? JSON.stringify(levels) : null,
        late ? JSON.stringify(late) : null, parts ? JSON.stringify(parts) : null, notes ? JSON.stringify(notes) : null],
    );
    if (score === null && flag === null && comment === "" && rubric === null && levels === null && parts === null && notes === null) {
      await t.query("DELETE FROM grades WHERE tenant_id = $1 AND assignment_id = $2 AND student_id = $3", [ctx.tenantId, a.id, studentId]);
      return { ok: true, grade: null, changed: true } as const;
    }
    const saved = await t.query(
      `INSERT INTO grades (tenant_id, assignment_id, student_id, score, flag, comment, rubric, levels, late_override, graded_by, parts, part_notes)
       VALUES ($1, $2, $3, $4, $5, $6, $8::jsonb, $9::jsonb, $10::jsonb, $7, $11::jsonb, $12::jsonb)
       ON CONFLICT (assignment_id, student_id)
       DO UPDATE SET score = EXCLUDED.score, flag = EXCLUDED.flag, comment = EXCLUDED.comment, rubric = EXCLUDED.rubric,
                     levels = EXCLUDED.levels, late_override = EXCLUDED.late_override, graded_by = EXCLUDED.graded_by, graded_at = now(),
                     parts = EXCLUDED.parts, part_notes = EXCLUDED.part_notes
       RETURNING *`,
      [ctx.tenantId, a.id, studentId, score, flag, comment, ctx.userId, rubric ? JSON.stringify(rubric) : null, levels ? JSON.stringify(levels) : null,
        late ? JSON.stringify(late) : null, parts ? JSON.stringify(parts) : null, notes ? JSON.stringify(notes) : null],
    );
    return { ok: true, grade: toGrade(saved[0]), changed: true } as const;
  });
}

export type HistoryEntry = {
  score: number | null; flag: Flag | null; comment: string; levels: Record<string, number> | null;
  lateOverride: LateOverride | null; changedBy: string; changedAt: string;
};

export async function gradeHistory(ctx: Ctx, assignmentId: string, studentId: string): Promise<HistoryEntry[]> {
  if (!UUID.test(assignmentId)) return [];
  const db = await getDb();
  const rows = await db.query(
    `SELECT * FROM grade_history WHERE tenant_id = $1 AND assignment_id = $2 AND student_id = $3 ORDER BY id DESC`,
    [ctx.tenantId, assignmentId, studentId],
  );
  return rows.map((r) => ({
    score: r.score == null ? null : Number(r.score),
    flag: (r.flag as Flag) ?? null,
    comment: String(r.comment ?? ""),
    levels: r.levels ? (typeof r.levels === "string" ? JSON.parse(r.levels) : r.levels) as Record<string, number> : null,
    lateOverride: normalizeOverride(typeof r.late_override === "string" ? JSON.parse(r.late_override) : r.late_override),
    changedBy: String(r.changed_by),
    changedAt: r.changed_at instanceof Date ? r.changed_at.toISOString() : String(r.changed_at),
  }));
}

// ---------- categories ----------

export type Category = { id: string; name: string; weight: number; dropLowest: number };
/** A category and the plan category it stands for (null = the class's own). */
export type PlanLinked = Category & { planCategory: string | null };

export async function listCategories(ctx: Ctx, courseId: string, q?: Queryable): Promise<Category[]> {
  const db = q ?? await getDb();
  const rows = await db.query(
    "SELECT * FROM grade_categories WHERE tenant_id = $1 AND course_id = $2 ORDER BY position, name",
    [ctx.tenantId, courseId],
  );
  return rows.map(toCategory);
}

/** The categories with their link to the class's grading plan (class-grading.ts). */
export async function linkedCategories(ctx: Ctx, courseId: string, q?: Queryable): Promise<PlanLinked[]> {
  const db = q ?? await getDb();
  const rows = await db.query("SELECT * FROM grade_categories WHERE tenant_id = $1 AND course_id = $2 ORDER BY position, name", [ctx.tenantId, courseId]);
  return rows.map((r) => ({ ...toCategory(r), planCategory: r.plan_category == null ? null : String(r.plan_category) }));
}

function toCategory(r: Record<string, unknown>): Category {
  return { id: String(r.id), name: String(r.name), weight: Number(r.weight), dropLowest: Number(r.drop_lowest ?? 0) };
}

/** How many of a category's lowest grades to leave out: 0 to MAX_DROP. */
export function cleanDrop(v: unknown): number {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? Math.min(MAX_DROP, Math.max(0, n)) : 0;
}

export function cleanWeight(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(1000, Math.max(0, Math.round(n * 100) / 100)) : 0;
}

export async function addCategory(ctx: Ctx, courseId: string, name: unknown, weight: unknown, dropLowest: unknown = 0): Promise<Category> {
  const db = await getDb();
  const rows = await db.query(
    `INSERT INTO grade_categories (tenant_id, course_id, name, weight, drop_lowest, position)
     VALUES ($1, $2, $3, $4, $5, (SELECT coalesce(max(position), -1) + 1 FROM grade_categories WHERE tenant_id = $1 AND course_id = $2))
     RETURNING *`,
    [ctx.tenantId, courseId, String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || "Category", cleanWeight(weight), cleanDrop(dropLowest)],
  );
  return toCategory(rows[0]);
}

export async function updateCategory(ctx: Ctx, courseId: string, id: string, name: unknown, weight: unknown, dropLowest: unknown = 0): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const db = await getDb();
  const rows = await db.query(
    "UPDATE grade_categories SET name = $4, weight = $5, drop_lowest = $6 WHERE tenant_id = $1 AND course_id = $2 AND id = $3 RETURNING id",
    [ctx.tenantId, courseId, id, String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 60) || "Category", cleanWeight(weight), cleanDrop(dropLowest)],
  );
  return rows.length > 0;
}

/**
 * Its assignments are kept and become uncategorized. Throws PeriodClosedError
 * while it holds work that counts in a closed grading period.
 */
export async function deleteCategory(ctx: Ctx, courseId: string, id: string): Promise<boolean> {
  return (await getDb()).tx((q) => deleteCategoryIn(q, ctx, courseId, id));
}
/** The same, inside a transaction. */
export async function deleteCategoryIn(q: Queryable, ctx: Ctx, courseId: string, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  await writeLock(q, ctx.tenantId);
  const closedOn = await lockCheck(ctx.tenantId, courseId, q);
  const used = await q.query(
    `SELECT DISTINCT due_on::text AS due_on FROM assignments
      WHERE tenant_id = $1 AND course_id = $2 AND category_id = $3 AND archived = false AND due_on IS NOT NULL`,
    [ctx.tenantId, courseId, id],
  );
  for (const r of used) {
    const period = closedOn(String(r.due_on));
    if (period) throw new PeriodClosedError(period);
  }
  const rows = await q.query(
    "DELETE FROM grade_categories WHERE tenant_id = $1 AND course_id = $2 AND id = $3 RETURNING id",
    [ctx.tenantId, courseId, id],
  );
  return rows.length > 0;
}

export async function setWeighted(ctx: Ctx, courseId: string, weighted: boolean): Promise<void> {
  const db = await getDb();
  await db.query("UPDATE courses SET weighted = $3 WHERE tenant_id = $1 AND id = $2", [ctx.tenantId, courseId, weighted]);
}

export async function isWeighted(ctx: Ctx, courseId: string, q?: Queryable): Promise<boolean> {
  const db = q ?? await getDb();
  const rows = await db.query("SELECT weighted FROM courses WHERE tenant_id = $1 AND id = $2", [ctx.tenantId, courseId]);
  return !!rows[0]?.weighted;
}

// ---------- grading periods ----------
// The school's periods, nested (periods.ts). Only school admins write them
// (the /school/periods page checks); everyone signed in reads them.

export type { Period, PeriodProblem } from "./periods";
export { MAX_PERIOD_DEPTH } from "./periods";

function periodName(v: unknown): string {
  return String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
}

export { listPeriods } from "./period-lock";

export type PeriodInput = { name?: unknown; startsOn?: unknown; endsOn?: unknown; parentId?: unknown };
/** "closed": a closed period's dates never change, and nothing new goes inside one (its work is locked). */
export type PeriodSave = { ok: true; period: Period } | { ok: false; reason: PeriodProblem | "missing" | "closed" };

/** Adds a period (id null) or changes one. Refuses anything that breaks the tree or moves a closed period's days. */
export async function savePeriod(tenantId: string, id: string | null, input: PeriodInput): Promise<PeriodSave> {
  if (id !== null && !UUID.test(id)) return { ok: false, reason: "missing" };
  const db = await getDb();
  return db.tx(async (q) => {
    // One school's periods change one save at a time.
    await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`periods:${tenantId}`]);
    const all = await listPeriods(tenantId, q);
    const before = id ? all.find((p) => p.id === id) : undefined;
    if (id && !before) return { ok: false as const, reason: "missing" as const };
    const parentRaw = input.parentId === undefined ? before?.parentId ?? null : String(input.parentId ?? "");
    const parentId = parentRaw && UUID.test(parentRaw) ? parentRaw : null;
    if (parentRaw && !parentId) return { ok: false as const, reason: "parent" as const };
    const startsOn = input.startsOn === undefined ? before?.startsOn ?? "" : String(input.startsOn ?? "");
    const endsOn = input.endsOn === undefined ? before?.endsOn ?? "" : String(input.endsOn ?? "");
    const name = (input.name === undefined ? before?.name : periodName(input.name)) || before?.name || "Quarter";
    const problem = checkPeriod(all, { id, startsOn, endsOn, parentId });
    if (problem) return { ok: false as const, reason: problem };
    const dated = !before || before.startsOn !== startsOn || before.endsOn !== endsOn;
    const closes = await listCloses(tenantId, q);
    if (id && closes.has(id)) {
      // Its name and its place in the tree may change: neither changes a grade.
      if (dated) return { ok: false as const, reason: "closed" as const };
    } else if (dated || before.parentId !== parentId) {
      const within = all.some((p) => p.id !== id && closes.has(p.id) && p.startsOn <= startsOn && endsOn <= p.endsOn);
      if (within) return { ok: false as const, reason: "closed" as const };
    }
    const today = todayIn("America/New_York");
    const rows = id
      ? await q.query(
        `UPDATE grading_periods SET name = $3, starts_on = $4, ends_on = $5, parent_id = $6,
                dates_set_on = CASE WHEN $7::boolean THEN $8::date ELSE dates_set_on END
          WHERE tenant_id = $1 AND id = $2 RETURNING id`,
        [tenantId, id, name, startsOn, endsOn, parentId, dated, today])
      : await q.query(
        "INSERT INTO grading_periods (tenant_id, name, starts_on, ends_on, parent_id, dates_set_on) VALUES ($1, $2, $3, $4, $5, $6::date) RETURNING id",
        [tenantId, name, startsOn, endsOn, parentId, today]);
    const saved = (await listPeriods(tenantId, q)).find((p) => p.id === String(rows[0].id))!;
    return { ok: true as const, period: saved };
  });
}

/** A new top-level (or nested, with parentId) period, or null when it doesn't fit. */
export async function addPeriod(tenantId: string, name: unknown, startsOn: unknown, endsOn: unknown, parentId: unknown = null): Promise<Period | null> {
  const r = await savePeriod(tenantId, null, { name, startsOn, endsOn, parentId });
  return r.ok ? r.period : null;
}

/** Deletes a period; what it held moves up into its parent (nothing else is lost). Never a closed one (false). */
export async function deletePeriod(tenantId: string, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const db = await getDb();
  return db.tx(async (q) => {
    await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`periods:${tenantId}`]);
    const [row] = await q.query("SELECT parent_id FROM grading_periods WHERE tenant_id = $1 AND id = $2", [tenantId, id]);
    if (!row || (await listCloses(tenantId, q)).has(id)) return false;
    await q.query("UPDATE grading_periods SET parent_id = $3 WHERE tenant_id = $1 AND parent_id = $2", [tenantId, id, row.parent_id ?? null]);
    return (await q.query("DELETE FROM grading_periods WHERE tenant_id = $1 AND id = $2 RETURNING id", [tenantId, id])).length > 0;
  });
}

// The arithmetic lives in grade-math.ts so the gradebook grid can redo it
// in the browser as grades are typed.
export * from "./grade-math";
