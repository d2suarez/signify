import { getDb, type Queryable } from "./db";
import { cleanPastes, record } from "./writing";
import { cleanTitle, unitInCourse } from "./units";
import { normalizeRubric, rubricMax, shortSections, type Rubric } from "./rubric";
import { mapDetectiveDoc, mapDetectiveRubric } from "./map-detective";
import { standardsInCourse } from "./standards";
import { DEFAULT_SETTINGS, normalizeQuiz, quizPoints, type Quiz } from "./quiz";
import { handedFiles, snapshotHandIn, studentOwner, type WorkFile } from "./hand-in-files";
import { docFileIds, docIsEmpty, docText, filterDoc, normalizeDoc, type PostDoc } from "./post-doc";
import { assignmentLock, lockedBy, PeriodClosedError, writeLock } from "./period-lock";

/**
 * Assignments and the work students hand in for them.
 *
 * Assignments save like lessons: every save names the version it started
 * from, a stale one is refused, and the previous state is kept first.
 * Students see an assignment only once it is published, and their grade on
 * it only once its grades are released.
 *
 * A submission is one per student per assignment, saved as they type (also
 * version-checked, so two Chromebooks can't overwrite each other) and handed
 * in by setting submitted_at. Handing in late is allowed and marked late.
 */

export type AssignmentKind = "online" | "offline" | "quiz";
export type GroupHandIn = "each" | "one";
export type GroupSubmitter = "group" | "teacher";
/** What an online assignment takes (migration 040): the writing box, files (photos, PDFs, Office), or both. */
export type HandIn = "text" | "files" | "both";

export type Assignment = {
  id: string;
  courseId: string;
  unitId: string | null;
  categoryId: string | null;
  title: string;
  instructions: string;
  /**
   * Rich instructions (migration 028): the Updates document. Null for plain
   * text only (older or imported assignments); then `instructions` is shown
   * as written. When set, `instructions` is its words.
   */
  instructionsDoc: PostDoc | null;
  kind: AssignmentKind;
  points: number;
  dueOn: string | null;
  dueAt: string | null;
  published: boolean;
  gradesReleased: boolean;
  /** Criteria with levels; when set, its total is the points. */
  rubric: Rubric | null;
  /** The standards it measures (a standards course); its rubric rows may name more. */
  standards: string[] | null;
  /** A quiz's questions and settings (kind "quiz"); its points are the questions' total. */
  quiz: Quiz | null;
  /** Group work (migration 034): one of the class's saved group sets, or null. Never a quiz. */
  groupSetId: string | null;
  /** Every member hands in, or one hands in for the group. */
  groupHandIn: GroupHandIn;
  /** With "one": the group chooses who, or the teacher sets it. */
  groupSubmitter: GroupSubmitter;
  /** Online only: what students hand in (story 01 A7). */
  handIn: HandIn;
  /**
   * When it stops accepting work (migration 044): now or a chosen moment;
   * null = open. See isClosed. Not versioned; set with setClosesAt.
   */
  closesAt: string | null;
  /** Students need the locked browser (migration 048, lockdown.ts). Not versioned; set with setLockdown. */
  lockdown: boolean;
  /** Set by access.ts for one request: this student must be in the locked browser and isn't. */
  lockedOut?: boolean;
  version: number;
  updatedAt: string;
};

/** What a student may see of an assignment. */
export type StudentAssignment = Omit<Assignment, "version" | "updatedAt" | "published">;

export const LIMITS = { instructions: 20_000, body: 100_000, maxPoints: 10_000 };
export const KEEP_VERSIONS = 50;
const UUID = /^[0-9a-f-]{36}$/i;

type Ctx = { tenantId: string; userId: string };

function iso(v: unknown): string | null {
  if (v == null) return null;
  return v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
}

function day(v: unknown): string | null {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  return String(v).slice(0, 10);
}

function toAssignment(r: Record<string, unknown>): Assignment {
  return {
    id: String(r.id),
    courseId: String(r.course_id),
    unitId: r.unit_id ? String(r.unit_id) : null,
    categoryId: r.category_id ? String(r.category_id) : null,
    title: String(r.title),
    instructions: String(r.instructions ?? ""),
    instructionsDoc: r.instructions_doc ? normalizeDoc(typeof r.instructions_doc === "string" ? JSON.parse(r.instructions_doc) : r.instructions_doc) : null,
    kind: r.kind === "offline" ? "offline" : r.kind === "quiz" ? "quiz" : "online",
    points: Number(r.points),
    dueOn: day(r.due_on),
    dueAt: iso(r.due_at),
    published: !!r.published,
    gradesReleased: !!r.grades_released,
    rubric: r.rubric ? normalizeRubric(typeof r.rubric === "string" ? JSON.parse(r.rubric) : r.rubric) : null,
    standards: cleanIdList(typeof r.standards === "string" ? JSON.parse(r.standards) : r.standards),
    quiz: r.kind === "quiz" ? normalizeQuiz(typeof r.quiz === "string" ? JSON.parse(r.quiz) : r.quiz) : null,
    groupSetId: r.group_set_id ? String(r.group_set_id) : null,
    groupHandIn: r.group_hand_in === "one" ? "one" : "each",
    groupSubmitter: r.group_submitter === "teacher" ? "teacher" : "group",
    handIn: cleanHandIn(r.hand_in),
    closesAt: iso(r.closes_at),
    lockdown: !!r.lockdown,
    version: Number(r.version),
    updatedAt: iso(r.updated_at) as string,
  };
}

function cleanIdList(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const out = [...new Set(v.filter((x): x is string => typeof x === "string" && UUID.test(x)))].slice(0, 50);
  return out.length ? out : null;
}

/** Never the quiz's answer key: a student's quiz comes from quiz-store.ts, arranged and without it. */
export function forStudent(a: Assignment): StudentAssignment {
  const { version: _v, updatedAt: _u, published: _p, ...rest } = a;
  return { ...rest, quiz: null };
}

function cleanHandIn(v: unknown): HandIn {
  return v === "files" ? "files" : v === "both" ? "both" : "text";
}

function cleanKind(v: unknown): AssignmentKind {
  return v === "offline" ? "offline" : v === "quiz" ? "quiz" : "online";
}

export async function listAssignments(ctx: Ctx, courseId: string, opts: { publishedOnly?: boolean } = {}, q?: Queryable): Promise<Assignment[]> {
  const db = q ?? await getDb();
  const rows = await db.query(
    `SELECT * FROM assignments
      WHERE tenant_id = $1 AND course_id = $2 AND archived = false ${opts.publishedOnly ? "AND published" : ""}
      ORDER BY due_on NULLS LAST, due_at NULLS LAST, created_at`,
    [ctx.tenantId, courseId],
  );
  return rows.map(toAssignment);
}

export async function getAssignment(ctx: Ctx, id: string): Promise<Assignment | null> {
  if (!UUID.test(id)) return null;
  const db = await getDb();
  const rows = await db.query(
    "SELECT * FROM assignments WHERE tenant_id = $1 AND id = $2 AND archived = false",
    [ctx.tenantId, id],
  );
  return rows[0] ? toAssignment(rows[0]) : null;
}

async function categoryInCourse(ctx: Ctx, courseId: string, v: unknown, q: Queryable): Promise<string | null> {
  const id = typeof v === "string" ? v : "";
  if (!UUID.test(id)) return null;
  const rows = await q.query(
    "SELECT id FROM grade_categories WHERE tenant_id = $1 AND course_id = $2 AND id = $3",
    [ctx.tenantId, courseId, id],
  );
  return rows[0] ? id : null;
}

function cleanPoints(v: unknown, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(LIMITS.maxPoints, Math.max(0, Math.round(n * 100) / 100));
}

/** due_on and due_at must agree: both a real value, or both empty. */
function cleanDue(dueOn: unknown, dueAt: unknown): { dueOn: string | null; dueAt: string | null } {
  const d = typeof dueOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dueOn) ? dueOn : null;
  const at = typeof dueAt === "string" && dueAt ? new Date(dueAt) : null;
  if (!d || !at || Number.isNaN(at.getTime())) return { dueOn: null, dueAt: null };
  return { dueOn: d, dueAt: at.toISOString() };
}

export async function createAssignment(
  ctx: Ctx, courseId: string, input: { title: unknown; unitId?: unknown; kind?: unknown },
): Promise<Assignment> {
  const db = await getDb();
  // Clubs have no academics (migration 020).
  const [course] = await db.query("SELECT kind FROM courses WHERE tenant_id = $1 AND id = $2", [ctx.tenantId, courseId]);
  if (course?.kind === "club") throw new Error("A club has no assignments.");
  const unit = await unitInCourse(ctx, courseId, input.unitId);
  const kind = cleanKind(input.kind);
  const rows = await db.query(
    `INSERT INTO assignments (tenant_id, course_id, unit_id, title, kind, quiz, points, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $7::jsonb, $8, $6, $6) RETURNING *`,
    [ctx.tenantId, courseId, unit, cleanTitle(input.title, kind === "quiz" ? "Untitled quiz" : "Untitled assignment"),
      kind, ctx.userId, kind === "quiz" ? JSON.stringify({ settings: DEFAULT_SETTINGS, items: [] }) : null, kind === "quiz" ? 0 : 10],
  );
  return toAssignment(rows[0]);
}

export type AssignmentInput = {
  baseVersion: number;
  title?: unknown;
  instructions?: unknown;
  /** Rich instructions (the Updates document); wins over `instructions`, whose text it then sets. */
  instructionsDoc?: unknown;
  kind?: unknown;
  points?: unknown;
  dueOn?: unknown;
  dueAt?: unknown;
  unitId?: unknown;
  categoryId?: unknown;
  published?: unknown;
  gradesReleased?: unknown;
  /** A rubric, or null to remove it. */
  rubric?: unknown;
  /** Standard ids it measures, or null for none. */
  standards?: unknown;
  /** A quiz's questions and settings (kind "quiz"). */
  quiz?: unknown;
  /** One of the class's group sets, or null for individual work. */
  groupSetId?: unknown;
  groupHandIn?: unknown;
  groupSubmitter?: unknown;
  /** "text" | "files" | "both" (online only). */
  handIn?: unknown;
};

export type AssignmentSave =
  | { ok: true; assignment: Assignment; changed: boolean }
  | { ok: false; reason: "conflict"; assignment: Assignment }
  | { ok: false; reason: "missing" }
  /** A changed sections-and-parts rubric with a section of fewer than 2 parts. */
  | { ok: false; reason: "short-sections" }
  /** The change would alter grades in a closed grading period (its name): nothing is saved. */
  | { ok: false; reason: "closed"; period: string };

const SNAPSHOT_KEYS = ["title", "instructions", "kind", "points", "dueOn", "dueAt", "unitId", "categoryId", "published", "gradesReleased", "groupSetId", "groupHandIn", "groupSubmitter", "handIn"] as const;

export async function saveAssignment(ctx: Ctx, id: string, input: AssignmentInput): Promise<AssignmentSave> {
  if (!UUID.test(id)) return { ok: false, reason: "missing" };
  const db = await getDb();
  return db.tx(async (t) => {
    await writeLock(t, ctx.tenantId);
    const rows = await t.query(
      "SELECT * FROM assignments WHERE tenant_id = $1 AND id = $2 AND archived = false FOR UPDATE",
      [ctx.tenantId, id],
    );
    if (!rows[0]) return { ok: false, reason: "missing" } as const;
    const cur = toAssignment(rows[0]);
    if (Number(input.baseVersion) !== cur.version) return { ok: false, reason: "conflict", assignment: cur } as const;
    // Work that counts in a closed grading period: its words, folder, and what students see may change, nothing that grades by.
    const locked = await lockedBy(ctx.tenantId, cur, t);

    const due = input.dueOn === undefined && input.dueAt === undefined
      ? { dueOn: cur.dueOn, dueAt: cur.dueAt }
      : cleanDue(input.dueOn, input.dueAt);
    const instr = input.instructionsDoc !== undefined
      ? await cleanInstructionsDoc(ctx, input.instructionsDoc, t)
      // The editor sends the plain text when the teacher didn't touch the instructions:
      // unchanged words keep their formatting (a Publish or due-date save must not flatten it).
      : input.instructions !== undefined && !(cur.instructionsDoc && String(input.instructions).slice(0, LIMITS.instructions) === cur.instructions)
        ? { instructions: String(input.instructions).slice(0, LIMITS.instructions), instructionsDoc: null }
        : { instructions: cur.instructions, instructionsDoc: cur.instructionsDoc };
    const next: Assignment = {
      ...cur,
      ...instr,
      title: input.title === undefined ? cur.title : cleanTitle(input.title, "Untitled assignment"),
      kind: input.kind === undefined ? cur.kind : cleanKind(input.kind),
      points: input.points === undefined ? cur.points : cleanPoints(input.points, cur.points),
      ...due,
      unitId: input.unitId === undefined ? cur.unitId : await unitInCourse(ctx, cur.courseId, input.unitId, t),
      categoryId: input.categoryId === undefined ? cur.categoryId : await categoryInCourse(ctx, cur.courseId, input.categoryId, t),
      published: input.published === undefined ? cur.published : input.published === true,
      gradesReleased: input.gradesReleased === undefined ? cur.gradesReleased : input.gradesReleased === true,
      rubric: input.rubric === undefined ? cur.rubric : normalizeRubric(input.rubric),
    };
    // A quiz that students have started stays a quiz: their attempts belong to it.
    if (cur.kind === "quiz" && next.kind !== "quiz") {
      const tried = await t.query("SELECT 1 FROM quiz_attempts WHERE tenant_id = $1 AND assignment_id = $2 LIMIT 1", [ctx.tenantId, id]);
      if (tried[0]) next.kind = "quiz";
    }
    if (next.kind === "quiz") {
      next.quiz = input.quiz === undefined ? cur.quiz ?? normalizeQuiz({ settings: DEFAULT_SETTINGS }) : normalizeQuiz(input.quiz);
      // A quiz is scored by its questions, not a rubric.
      next.rubric = null;
      next.points = Math.min(LIMITS.maxPoints, quizPoints(next.quiz));
    } else {
      next.quiz = null;
    }
    // Group work (migration 034): only this class's own unarchived set (the one already chosen stays if archived since); never a quiz.
    if (input.groupSetId !== undefined) {
      const want = typeof input.groupSetId === "string" && UUID.test(input.groupSetId) ? input.groupSetId : null;
      const ok = want === cur.groupSetId || (want && (await t.query(
        "SELECT 1 FROM group_sets WHERE tenant_id = $1 AND course_id = $2 AND id = $3 AND archived = false", [ctx.tenantId, cur.courseId, want]))[0]);
      next.groupSetId = ok ? want : cur.groupSetId;
    }
    if (input.groupHandIn !== undefined) next.groupHandIn = input.groupHandIn === "one" ? "one" : "each";
    if (input.groupSubmitter !== undefined) next.groupSubmitter = input.groupSubmitter === "teacher" ? "teacher" : "group";
    if (input.handIn !== undefined) next.handIn = cleanHandIn(input.handIn);
    if (next.kind === "quiz") next.groupSetId = null;
    // With a rubric, the points are what it can give at most.
    if (next.rubric) next.points = Math.min(LIMITS.maxPoints, rubricMax(next.rubric));
    // Alignment: only this course's own standards (not archived) are kept.
    const wanted = input.standards === undefined ? cur.standards ?? [] : cleanIdList(input.standards) ?? [];
    // Locked and sent back as it was: left alone, so a standard archived since can't make Publish look like a change.
    const asItWas = !!locked && [[wanted, cur.standards ?? []], [next.rubric, cur.rubric], [next.quiz, cur.quiz]].every(([a, b]) => JSON.stringify(a) === JSON.stringify(b));
    if (!asItWas && (input.standards !== undefined || input.rubric !== undefined || input.quiz !== undefined)) {
      const rows = next.rubric?.criteria.map((c) => c.standardId).filter((x): x is string => !!x) ?? [];
      const items = next.quiz?.items.map((i) => i.standardId).filter((x): x is string => !!x) ?? [];
      const ok = await standardsInCourse(ctx, cur.courseId, [...wanted, ...rows, ...items], t);
      if (next.quiz) next.quiz = { ...next.quiz, items: next.quiz.items.map((i) => (i.standardId && !ok.has(i.standardId) ? { ...i, standardId: null } : i)) };
      const list = wanted.filter((id) => ok.has(id));
      next.standards = list.length ? list : null;
      if (next.rubric) {
        next.rubric = { ...next.rubric, criteria: next.rubric.criteria.map(({ standardId, ...c }) => (standardId && ok.has(standardId) ? { ...c, standardId } : c)) };
      }
    }
    const rubricChanged = JSON.stringify(next.rubric) !== JSON.stringify(cur.rubric);
    // A parts rubric's sections have 2–5 parts (story 01): a changed one with fewer is refused, not stored.
    if (rubricChanged && next.rubric && shortSections(next.rubric).length) return { ok: false, reason: "short-sections" } as const;
    const standardsChanged = JSON.stringify(next.standards) !== JSON.stringify(cur.standards);
    const quizChanged = JSON.stringify(next.quiz) !== JSON.stringify(cur.quiz);
    const docChanged = JSON.stringify(next.instructionsDoc) !== JSON.stringify(cur.instructionsDoc);
    const changed = rubricChanged || standardsChanged || quizChanged || docChanged || SNAPSHOT_KEYS.some((k) => next[k] !== cur[k]);
    if (!changed) return { ok: true, assignment: cur, changed: false } as const;
    const gradesBy = rubricChanged || standardsChanged || quizChanged || (["points", "categoryId", "kind", "dueOn", "dueAt"] as const).some((k) => next[k] !== cur[k]);
    // Moving work into a closed period would change it too.
    const period = gradesBy ? locked ?? (next.dueOn !== cur.dueOn ? await lockedBy(ctx.tenantId, next, t) : null) : null;
    if (period) return { ok: false, reason: "closed", period } as const;

    const snapshot = { ...Object.fromEntries(SNAPSHOT_KEYS.map((k) => [k, cur[k]])), rubric: cur.rubric, standards: cur.standards, quiz: cur.quiz, instructionsDoc: cur.instructionsDoc };
    await t.query(
      `INSERT INTO assignment_versions (tenant_id, assignment_id, version, snapshot, saved_by, saved_at)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6) ON CONFLICT (assignment_id, version) DO NOTHING`,
      [ctx.tenantId, id, cur.version, JSON.stringify(snapshot), String(rows[0].updated_by), rows[0].updated_at],
    );
    await t.query(
      `DELETE FROM assignment_versions WHERE assignment_id = $1 AND version <= (
         SELECT max(version) - $2 FROM assignment_versions WHERE assignment_id = $1)`,
      [id, KEEP_VERSIONS],
    );
    const saved = await t.query(
      `UPDATE assignments SET title = $3, instructions = $4, kind = $5, points = $6, due_on = $7, due_at = $8,
              unit_id = $9, category_id = $10, published = $11, grades_released = $12, rubric = $14::jsonb, standards = $15::jsonb,
              quiz = $16::jsonb, instructions_doc = $17::jsonb, group_set_id = $18, group_hand_in = $19, group_submitter = $20, hand_in = $21,
              version = version + 1, updated_by = $13, updated_at = now()
        WHERE tenant_id = $1 AND id = $2 RETURNING *`,
      [ctx.tenantId, id, next.title, next.instructions, next.kind, next.points, next.dueOn, next.dueAt,
        next.unitId, next.categoryId, next.published, next.gradesReleased, ctx.userId,
        next.rubric ? JSON.stringify(next.rubric) : null, next.standards ? JSON.stringify(next.standards) : null,
        next.quiz ? JSON.stringify(next.quiz) : null, next.instructionsDoc ? JSON.stringify(next.instructionsDoc) : null,
        next.groupSetId, next.groupHandIn, next.groupSubmitter, next.handIn],
    );
    return { ok: true, assignment: toAssignment(saved[0]), changed: true } as const;
  });
}

/**
 * Rich instructions as saved: only known shapes (normalizeDoc), pictures and
 * files only this school's own uploads, and no links to other Learning
 * materials (an assignment's page has no per-viewer resolver for them). The
 * text beside it is its words, so everything that reads `instructions` works.
 */
export async function cleanInstructionsDoc(ctx: Ctx, input: unknown, q: Queryable): Promise<{ instructions: string; instructionsDoc: PostDoc | null }> {
  let doc = normalizeDoc(input);
  const ids = docFileIds(doc);
  const ours = ids.length
    ? new Set((await q.query("SELECT id FROM course_files WHERE tenant_id = $1 AND id = ANY($2::uuid[])", [ctx.tenantId, ids])).map((r) => String(r.id)))
    : new Set<string>();
  doc = filterDoc(doc, (n) => n.type !== "material" && (n.type !== "file" || ours.has(n.fileId)));
  if (docIsEmpty(doc)) return { instructions: "", instructionsDoc: null };
  return { instructions: docText(doc).slice(0, LIMITS.instructions), instructionsDoc: doc };
}

/**
 * Archiving hides an assignment everywhere, grades included, but deletes
 * nothing: the grades and work stay in the database. Throws
 * PeriodClosedError for work that counts in a closed grading period.
 */
export async function archiveAssignment(ctx: Ctx, id: string): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const db = await getDb();
  return db.tx(async (t) => {
    const locked = await assignmentLock(t, ctx.tenantId, id);
    if (locked) throw new PeriodClosedError(locked);
    const rows = await t.query(
      "UPDATE assignments SET archived = true, updated_by = $3, updated_at = now() WHERE tenant_id = $1 AND id = $2 RETURNING id",
      [ctx.tenantId, id, ctx.userId],
    );
    return rows.length > 0;
  });
}

export async function versionCount(ctx: Ctx, id: string): Promise<number> {
  const db = await getDb();
  const [{ n }] = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM assignment_versions WHERE tenant_id = $1 AND assignment_id = $2",
    [ctx.tenantId, id],
  );
  return n;
}

// ---------- stop accepting work (migration 044) ----------

/**
 * Whether the assignment has stopped accepting work. `graceMs` lets a save
 * already on its way when the lock fell still land (open quiz attempts).
 * Every student write checks this on the server; grading never does.
 */
export function isClosed(a: Pick<Assignment, "closesAt">, now = new Date(), graceMs = 0): boolean {
  return !!a.closesAt && now.getTime() - graceMs >= new Date(a.closesAt).getTime();
}

/**
 * Why a student's write is refused now, or null: it needs the locked browser
 * (lockdown.ts), or it stopped accepting work. Every student write asks this.
 */
export function workRefused(a: Pick<Assignment, "closesAt" | "lockedOut">): "lockdown" | "closed" | null {
  return a.lockedOut ? "lockdown" : isClosed(a) ? "closed" : null;
}

/**
 * The teacher stops work now ("now"), at a moment (ISO), or opens it again
 * (null). A moment in the past counts as now. Returns the saved moment.
 */
export async function setClosesAt(ctx: Ctx, id: string, at: unknown): Promise<{ ok: true; closesAt: string | null } | { ok: false }> {
  if (!UUID.test(id)) return { ok: false };
  let when: string | null = null;
  if (at === "now") when = new Date().toISOString();
  else if (typeof at === "string" && at) {
    const t = new Date(at);
    if (Number.isNaN(t.getTime()) || t.getFullYear() > 2200) return { ok: false };
    when = (t.getTime() < Date.now() ? new Date() : t).toISOString();
  } else if (at !== null) return { ok: false };
  const db = await getDb();
  const rows = await db.query(
    "UPDATE assignments SET closes_at = $3 WHERE tenant_id = $1 AND id = $2 AND archived = false RETURNING closes_at",
    [ctx.tenantId, id, when],
  );
  return rows[0] ? { ok: true, closesAt: iso(rows[0].closes_at) } : { ok: false };
}

// ---------- submissions ----------

export type Submission = {
  assignmentId: string;
  studentId: string;
  body: string;
  version: number;
  submittedAt: string | null;
  updatedAt: string;
  /** The files handed in with it (migration 040), in order; null = none. */
  files?: WorkFile[] | null;
};

function toSubmission(r: Record<string, unknown>): Submission {
  return {
    assignmentId: String(r.assignment_id),
    studentId: String(r.student_id),
    body: String(r.body ?? ""),
    version: Number(r.version),
    submittedAt: iso(r.submitted_at),
    updatedAt: iso(r.updated_at) as string,
    files: handedFiles(r.files),
  };
}

/** Late = handed in after the moment it was due. */
export function isLate(a: Pick<Assignment, "dueAt">, s: Pick<Submission, "submittedAt"> | null): boolean {
  return !!a.dueAt && !!s?.submittedAt && new Date(s.submittedAt).getTime() > new Date(a.dueAt).getTime();
}

/** Past due and nothing handed in yet (for showing, never a grade by itself). */
export function isOverdue(a: Pick<Assignment, "dueAt">, s: Pick<Submission, "submittedAt"> | null, now = new Date()): boolean {
  return !!a.dueAt && !s?.submittedAt && now.getTime() > new Date(a.dueAt).getTime();
}

export async function getSubmission(ctx: Ctx, assignmentId: string, studentId: string): Promise<Submission | null> {
  if (!UUID.test(assignmentId)) return null;
  const db = await getDb();
  const rows = await db.query(
    "SELECT * FROM submissions WHERE tenant_id = $1 AND assignment_id = $2 AND student_id = $3",
    [ctx.tenantId, assignmentId, studentId],
  );
  return rows[0] ? toSubmission(rows[0]) : null;
}

export async function listSubmissions(ctx: Ctx, assignmentId: string): Promise<Submission[]> {
  if (!UUID.test(assignmentId)) return [];
  const db = await getDb();
  const rows = await db.query(
    "SELECT * FROM submissions WHERE tenant_id = $1 AND assignment_id = $2",
    [ctx.tenantId, assignmentId],
  );
  return rows.map(toSubmission);
}

/** Every submission in a course, for the gradebook's late marks. */
export async function courseSubmissions(ctx: Ctx, courseId: string, studentId?: string, q?: Queryable): Promise<Submission[]> {
  const db = q ?? await getDb();
  // The body is left out: the gradebook needs only when work was handed in.
  const rows = await db.query(
    `SELECT s.assignment_id, s.student_id, '' AS body, s.version, s.submitted_at, s.updated_at
       FROM submissions s JOIN assignments a ON a.id = s.assignment_id
      WHERE s.tenant_id = $1 AND a.tenant_id = $1 AND a.course_id = $2 AND a.archived = false
        AND ($3::text IS NULL OR s.student_id = $3)`,
    [ctx.tenantId, courseId, studentId ?? null],
  );
  return rows.map(toSubmission);
}

export type SubmissionSave =
  | { ok: true; submission: Submission }
  | { ok: false; reason: "conflict"; submission: Submission }
  | { ok: false; reason: "handed-in" | "missing" | "closed" | "lockdown" };

/**
 * Saves a student's own work. ctx.userId is the student; nobody can write
 * into someone else's submission. Work already handed in can't be changed
 * without taking it back first (unsubmit).
 */
export async function saveDraft(ctx: Ctx, a: Assignment, input: { baseVersion: number; body: unknown; pastes?: unknown }): Promise<SubmissionSave> {
  if (a.kind !== "online" || !a.published) return { ok: false, reason: "missing" };
  const no = workRefused(a);
  if (no) return { ok: false, reason: no };
  const body = String(input.body ?? "").slice(0, LIMITS.body);
  const pastes = cleanPastes(input.pastes);
  const db = await getDb();
  return db.tx(async (t) => {
    const rows = await t.query(
      "SELECT * FROM submissions WHERE tenant_id = $1 AND assignment_id = $2 AND student_id = $3 FOR UPDATE",
      [ctx.tenantId, a.id, ctx.userId],
    );
    if (!rows[0]) {
      // Version 0 means "I have never saved": the first save creates it.
      if (Number(input.baseVersion) !== 0) return { ok: false, reason: "missing" } as const;
      const made = await t.query(
        `INSERT INTO submissions (tenant_id, assignment_id, student_id, body) VALUES ($1, $2, $3, $4)
         ON CONFLICT (assignment_id, student_id) DO NOTHING RETURNING *`,
        [ctx.tenantId, a.id, ctx.userId, body],
      );
      if (!made[0]) {
        const now = await t.query("SELECT * FROM submissions WHERE assignment_id = $1 AND student_id = $2", [a.id, ctx.userId]);
        return { ok: false, reason: "conflict", submission: toSubmission(now[0]) } as const;
      }
      await record(t, ctx.tenantId, String(made[0].id), body, pastes);
      return { ok: true, submission: toSubmission(made[0]) } as const;
    }
    const cur = toSubmission(rows[0]);
    if (Number(input.baseVersion) !== cur.version) return { ok: false, reason: "conflict", submission: cur } as const;
    if (cur.submittedAt) return { ok: false, reason: "handed-in" } as const;
    if (body === cur.body) {
      if (pastes.length) await record(t, ctx.tenantId, String(rows[0].id), body, pastes);
      return { ok: true, submission: cur } as const;
    }
    const saved = await t.query(
      `UPDATE submissions SET body = $4, version = version + 1, updated_at = now()
        WHERE tenant_id = $1 AND assignment_id = $2 AND student_id = $3 RETURNING *`,
      [ctx.tenantId, a.id, ctx.userId, body],
    );
    await record(t, ctx.tenantId, String(saved[0].id), body, pastes);
    return { ok: true, submission: toSubmission(saved[0]) } as const;
  });
}

/**
 * Hands in (or takes back) the student's own work. Taking back is refused
 * once the teacher has graded it: the grade must stay attached to the work
 * it was given for.
 */
export async function setHandedIn(ctx: Ctx, a: Assignment, handIn: boolean, baseVersion: number): Promise<SubmissionSave | { ok: false; reason: "graded" }> {
  if (a.kind !== "online" || !a.published) return { ok: false, reason: "missing" };
  // Locked: no new hand-ins and no taking back (what's in stays in).
  const no = workRefused(a);
  if (no) return { ok: false, reason: no };
  const db = await getDb();
  return db.tx(async (t) => {
    const rows = await t.query(
      "SELECT * FROM submissions WHERE tenant_id = $1 AND assignment_id = $2 AND student_id = $3 FOR UPDATE",
      [ctx.tenantId, a.id, ctx.userId],
    );
    if (!rows[0]) return { ok: false, reason: "missing" } as const;
    const cur = toSubmission(rows[0]);
    if (Number(baseVersion) !== cur.version) return { ok: false, reason: "conflict", submission: cur } as const;
    if (!handIn) {
      const g = await t.query(
        "SELECT 1 FROM grades WHERE tenant_id = $1 AND assignment_id = $2 AND student_id = $3 AND (score IS NOT NULL OR flag = 'exempt')",
        [ctx.tenantId, a.id, ctx.userId],
      );
      if (g[0]) return { ok: false, reason: "graded" } as const;
    }
    const saved = await t.query(
      `UPDATE submissions SET submitted_at = ${handIn ? "now()" : "NULL"}, version = version + 1, updated_at = now()
        WHERE tenant_id = $1 AND assignment_id = $2 AND student_id = $3 RETURNING *`,
      [ctx.tenantId, a.id, ctx.userId],
    );
    // What was handed in is always the last thing the replay shows.
    if (handIn) await record(t, ctx.tenantId, String(saved[0].id), String(saved[0].body ?? ""), [], true);
    // The files handed in with it (story 01 A7): the student's list as it is now.
    if (handIn) saved[0].files = await snapshotHandIn(t, ctx.tenantId, a.id, studentOwner(ctx.userId), [String(saved[0].id)]).then((f) => f.length ? f : null);
    return { ok: true, submission: toSubmission(saved[0]) } as const;
  });
}

/**
 * Map Detective (Classroom Atlas): a new online assignment with its six
 * steps as rich instructions, an Open the map link (`link`, from atlasLink)
 * and the four-part 0-3 rubric. Everything after is a normal assignment.
 */
export async function createMapDetective(
  ctx: Ctx, courseId: string, input: { title: unknown; unitId?: unknown; min?: unknown; link: string },
): Promise<Assignment> {
  const a = await createAssignment(ctx, courseId, { title: input.title, unitId: input.unitId, kind: "online" });
  const r = await saveAssignment(ctx, a.id, {
    baseVersion: a.version, handIn: "text", rubric: mapDetectiveRubric(),
    instructionsDoc: mapDetectiveDoc({ min: input.min, link: input.link }),
  });
  return r.ok ? r.assignment : a;
}
