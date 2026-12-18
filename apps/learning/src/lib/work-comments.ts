import { getDb, type Queryable, type Row } from "./db";
import { getAssignment, getSubmission, type Assignment } from "./assignments";
import { getGroupWork, groupFor, workFor } from "./group-work";
import { groupOwner, studentOwner, type WorkFile } from "./hand-in-files";
import { filesForStudents, getWorkFile } from "./work-files";
import { MAX_QUOTE, makeAnchor, trimSpan, type Anchor } from "./work-anchor";
import { readPin, type Pin } from "./work-pins";

/**
 * Comments on part of a student's work: some of its words (migration 053) or
 * a point on a handed-in photo or PDF page (`pin`, migration 055).
 *
 * - Teachers of the class write, change and delete them (the route checks);
 *   they hold no score, so a closed grading period doesn't stop them.
 * - Students and parents read them ONLY through `releasedComments`, whose
 *   SQL is the rule: published, grades released, and this student has a
 *   grade on it. Never hand `listWorkComments` to a student or parent page.
 * - A group's shared text: its comments are the group's, seen by each
 *   member as the group is now, like the work itself.
 */

type Ctx = { tenantId: string; userId: string };
/** With a `pin` it is about a point on a file, and the anchor is empty. */
export type WorkComment = Anchor & { id: string; owner: string; body: string; pin: Pin | null };
export const COMMENT_LIMITS = { body: 2000, perWork: 200 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toComment = (r: Row): WorkComment => ({
  id: String(r.id), owner: String(r.owner), body: String(r.body), quote: String(r.quote),
  start: Number(r.start_at), end: Number(r.end_at), before: String(r.before_text), after: String(r.after_text),
  pin: r.file_id ? { fileId: String(r.file_id), fileName: String(r.file_name), page: r.page == null ? null : Number(r.page), x: Number(r.x), y: Number(r.y) } : null,
});
/** The words' comments in their order, then the files'. */
const ORDER = "w.file_id IS NOT NULL, w.start_at, w.file_name, w.page, w.y, w.created_at, w.id";
const cleanBody = (v: unknown) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : "");

/** The text a student's grade is for, and whose it is. */
export async function textOf(ctx: Ctx, a: Assignment, studentId: string, q?: Queryable): Promise<{ owner: string; text: string | null }> {
  const group = await groupFor(ctx, a, studentId, q);
  const sub = await getSubmission(ctx, a.id, studentId);
  return group
    ? { owner: groupOwner(group.id), text: workFor(sub, await getGroupWork(ctx, a.id, group.id, q)) }
    : { owner: studentOwner(studentId), text: sub?.body ?? null };
}

/** For the grading screen only: every comment on the assignment's work. */
export async function listWorkComments(ctx: Ctx, assignmentId: string): Promise<WorkComment[]> {
  const db = await getDb();
  return (await db.query(
    `SELECT w.* FROM work_comments w WHERE w.tenant_id = $1 AND w.assignment_id = $2 AND w.removed_at IS NULL ORDER BY ${ORDER}`,
    [ctx.tenantId, assignmentId])).map(toComment);
}

export type AddResult = { ok: true; comment: WorkComment } | { ok: false; reason: "empty" | "long" | "quote" | "changed" | "full" };

/**
 * A comment on characters start–end of the student's text. `quote` is what
 * the teacher saw there: when the server's copy says something else, the
 * page was out of date and nothing is saved ("changed").
 */
export async function addWorkComment(ctx: Ctx, a: Assignment, studentId: string, input: { start: unknown; end: unknown; quote: unknown; body: unknown }): Promise<AddResult> {
  const body = cleanBody(input.body);
  if (!body) return { ok: false, reason: "empty" };
  if (body.length > COMMENT_LIMITS.body) return { ok: false, reason: "long" };
  const start = Number(input.start), end = Number(input.end);
  if (!Number.isInteger(start) || !Number.isInteger(end) || a.kind !== "online") return { ok: false, reason: "changed" };
  const { owner, text } = await textOf(ctx, a, studentId);
  const span = text === null ? null : trimSpan(text, start, end);
  if (!span) return { ok: false, reason: "changed" };
  if (span.end - span.start > MAX_QUOTE) return { ok: false, reason: "quote" };
  const at = makeAnchor(text!, start, end)!;
  if (at.quote !== input.quote) return { ok: false, reason: "changed" };
  return insert(ctx, a.id, owner, body, at, null);
}

/**
 * A comment on a point of one of the student's photos or PDF pages. The file
 * must be one the grading screen shows for them (what they handed in, else
 * their list so far), or the page was out of date ("changed").
 */
export async function addFileComment(ctx: Ctx, a: Assignment, studentId: string, input: { pin: unknown; body: unknown }): Promise<AddResult> {
  const body = cleanBody(input.body);
  if (!body) return { ok: false, reason: "empty" };
  if (body.length > COMMENT_LIMITS.body) return { ok: false, reason: "long" };
  const pin = readPin(input.pin, await filesOf(ctx, a, studentId));
  const file = pin && await getWorkFile(ctx.tenantId, pin.fileId);
  if (!pin || !file || file.assignmentId !== a.id) return { ok: false, reason: "changed" };
  return insert(ctx, a.id, file.owner, body, { quote: "", start: 0, end: 0, before: "", after: "" }, pin);
}

/** The files a student's comments can be on, as the grading screen shows them. */
export async function filesOf(ctx: Ctx, a: Assignment, studentId: string): Promise<WorkFile[]> {
  const sub = await getSubmission(ctx, a.id, studentId);
  return (await filesForStudents(ctx, a, [studentId], new Map(sub ? [[studentId, sub]] : []))).get(studentId) ?? [];
}

async function insert(ctx: Ctx, assignmentId: string, owner: string, body: string, at: Anchor, pin: Pin | null): Promise<AddResult> {
  const db = await getDb();
  const [{ n }] = await db.query("SELECT count(*)::int AS n FROM work_comments WHERE tenant_id = $1 AND assignment_id = $2 AND owner = $3 AND removed_at IS NULL", [ctx.tenantId, assignmentId, owner]);
  if (Number(n) >= COMMENT_LIMITS.perWork) return { ok: false, reason: "full" };
  const [r] = await db.query(
    `INSERT INTO work_comments (tenant_id, assignment_id, owner, author_id, body, quote, start_at, end_at, before_text, after_text, file_id, file_name, page, x, y)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING *`,
    [ctx.tenantId, assignmentId, owner, ctx.userId, body, at.quote, at.start, at.end, at.before, at.after,
      pin?.fileId ?? null, pin?.fileName ?? null, pin?.page ?? null, pin?.x ?? null, pin?.y ?? null]);
  return { ok: true, comment: toComment(r) };
}

/** Changes a comment's words, or (null) deletes it. Null when there is no such comment on this assignment. */
export async function changeWorkComment(ctx: Ctx, assignmentId: string, id: string, words: unknown): Promise<{ ok: true; comment: WorkComment | null } | { ok: false; reason: "empty" | "long" } | null> {
  if (!UUID.test(id)) return null;
  const body = cleanBody(words);
  if (words !== null && !body) return { ok: false, reason: "empty" };
  if (body.length > COMMENT_LIMITS.body) return { ok: false, reason: "long" };
  const db = await getDb();
  const [r] = await db.query(
    `UPDATE work_comments SET ${words === null ? "removed_at = now()" : "body = $4, updated_at = now()"}
      WHERE tenant_id = $1 AND assignment_id = $2 AND id = $3 AND removed_at IS NULL RETURNING *`,
    words === null ? [ctx.tenantId, assignmentId, id] : [ctx.tenantId, assignmentId, id, body]);
  return r ? { ok: true, comment: words === null ? null : toComment(r) } : null;
}

/**
 * What a student, or their parent, may read: by assignment, the comments on
 * the student's own work in this class (one assignment's when given). The
 * caller has checked whose student this is.
 */
export async function releasedComments(ctx: Ctx, courseId: string, studentId: string, assignmentId: string | null = null): Promise<Map<string, WorkComment[]>> {
  const db = await getDb();
  const rows = await db.query(
    `SELECT w.* FROM work_comments w
       JOIN assignments a ON a.id = w.assignment_id AND a.tenant_id = w.tenant_id
      WHERE w.tenant_id = $1 AND a.course_id = $2 AND w.removed_at IS NULL AND ($4::uuid IS NULL OR a.id = $4::uuid)
        AND a.published = true AND a.grades_released = true AND a.archived = false
        AND EXISTS (SELECT 1 FROM grades g WHERE g.tenant_id = $1 AND g.assignment_id = a.id AND g.student_id = $3)
        AND (w.owner = $5 OR w.owner LIKE 'g:%')
      ORDER BY ${ORDER}`,
    [ctx.tenantId, courseId, studentId, assignmentId, studentOwner(studentId)]);
  const out = new Map<string, WorkComment[]>();
  const groupOn = new Map<string, string | null>();
  for (const r of rows) {
    const id = String(r.assignment_id), owner = String(r.owner);
    if (owner.startsWith("g:")) {
      // Only the group this student is in now.
      if (!groupOn.has(id)) {
        const a = await getAssignment(ctx, id);
        const g = a && await groupFor(ctx, a, studentId);
        groupOn.set(id, g ? groupOwner(g.id) : null);
      }
      if (groupOn.get(id) !== owner) continue;
    }
    out.set(id, [...(out.get(id) ?? []), toComment(r)]);
  }
  return out;
}
