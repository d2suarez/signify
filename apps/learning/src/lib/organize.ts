import { getDb, type Queryable } from "./db";
import type { Block } from "./blocks";
import { videoFromUrl, normalizeDoc, type DocNode, type PostDoc, DOC_LIMITS } from "./post-doc";
import { createPosts, moderatePost, type Viewer } from "./updates";
import { lockCheck, writeLock } from "./period-lock";

/**
 * Organizing a course's material (migration 025).
 *
 * - Order: lessons and assignments share one order inside each unit
 *   (`position`). Items never placed by hand have no position and sort after
 *   the placed ones by date, as the course page always did. Moving one item
 *   numbers the whole unit, so the order on screen is the order kept.
 * - Units: items move to another unit (or out of any unit) together, in the
 *   order chosen, at the end of their new unit.
 * - What students see of a lesson (`student_view`): 'hidden' (only teachers;
 *   every lesson before this), 'list' (in their unit list, opened with a
 *   click at /lessons/<id>), 'thread' (that, and an update in the class's
 *   Updates showing the lesson: its words, pictures, videos and files, with
 *   a link to open it). Published assignments can be shown in Updates too.
 *   The update is the teacher's own post (`thread_post_id`); taking the item
 *   out of the thread deletes that post.
 * - Materials (migration 027): a class resource placed in a unit is a third
 *   kind of item ("resource:<id>", order in `unit_position`). Students see
 *   it when the resource is `visible`. Out of every unit it is only in the
 *   Resources list, never in the course page's "Not in a unit".
 */

export type StudentView = "hidden" | "list" | "thread";
export const STUDENT_VIEWS: StudentView[] = ["hidden", "list", "thread"];
export type ItemKind = "lesson" | "assignment" | "resource";
export type ItemKey = `${ItemKind}:${string}`;
export type Place = { position: number | null; studentView: StudentView; threadPostId: string | null };

type Ctx = { tenantId: string; userId: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TABLE = { lesson: "lessons", assignment: "assignments", resource: "class_resources" } as const;
/** A material's place in its folder is `unit_position` (its `position` is its place in the Resources list). */
const POS = { lesson: "position", assignment: "position", resource: "unit_position" } as const;

export function parseKey(raw: unknown): { kind: ItemKind; id: string } | null {
  const m = /^(lesson|assignment|resource):([0-9a-f-]{36})$/i.exec(String(raw ?? ""));
  return m && UUID.test(m[2]) ? { kind: m[1].toLowerCase() as ItemKind, id: m[2].toLowerCase() } : null;
}

export const asView = (v: unknown): StudentView | null => (STUDENT_VIEWS.includes(v as StudentView) ? (v as StudentView) : null);

/** Every live lesson's and assignment's place in this course, by "kind:id". */
export async function itemPlaces(ctx: Ctx, courseId: string): Promise<Map<string, Place>> {
  const db = await getDb();
  const rows = await db.query(
    `SELECT 'lesson' AS kind, id, position, student_view, thread_post_id FROM lessons WHERE tenant_id = $1 AND course_id = $2 AND archived = false
     UNION ALL
     SELECT 'assignment', id, position, 'list', thread_post_id FROM assignments WHERE tenant_id = $1 AND course_id = $2 AND archived = false
     UNION ALL
     SELECT 'resource', id, unit_position, CASE WHEN visible THEN 'list' ELSE 'hidden' END, NULL FROM class_resources
      WHERE tenant_id = $1 AND course_id = $2 AND archived = false AND unit_id IS NOT NULL`,
    [ctx.tenantId, courseId],
  );
  return new Map(rows.map((r) => [`${r.kind}:${r.id}`, {
    position: r.position == null ? null : Number(r.position),
    studentView: (asView(r.student_view) ?? "hidden"),
    threadPostId: r.thread_post_id ? String(r.thread_post_id) : null,
  }]));
}

/**
 * A unit's items in the order the course page shows them: placed by hand
 * first, then by date; where those are the same, pages, then work, then
 * materials, each in its own list's order (listLessons, listAssignments,
 * listResources). Moving or duplicating numbers the whole folder from this,
 * so any difference from the page would make other items change place.
 */
async function unitItems(q: Queryable, ctx: Ctx, courseId: string, unitId: string | null): Promise<string[]> {
  const rows = await q.query(
    `SELECT kind, id FROM (
       SELECT 'lesson' AS kind, 1 AS rank, id, unit_id, position, planned_for AS day, NULL::timestamptz AS due_at, 0 AS listed, created_at FROM lessons WHERE tenant_id = $1 AND course_id = $2 AND archived = false
       UNION ALL
       SELECT 'assignment', 2, id, unit_id, position, due_on, due_at, 0, created_at FROM assignments WHERE tenant_id = $1 AND course_id = $2 AND archived = false
       UNION ALL
       SELECT 'resource', 3, id, unit_id, unit_position, NULL::date, NULL::timestamptz, position, created_at FROM class_resources WHERE tenant_id = $1 AND course_id = $2 AND archived = false
     ) x WHERE unit_id IS NOT DISTINCT FROM $3::uuid
     ORDER BY position NULLS LAST, CASE WHEN position IS NULL THEN coalesce(day::text, '9999') END, rank, day NULLS LAST, due_at NULLS LAST, listed, created_at, id`,
    [ctx.tenantId, courseId, unitId],
  );
  return rows.map((r) => `${r.kind}:${r.id}`);
}

async function numberUnit(q: Queryable, ctx: Ctx, courseId: string, order: string[]) {
  for (const [i, key] of order.entries()) {
    const k = parseKey(key)!;
    await q.query(`UPDATE ${TABLE[k.kind]} SET ${POS[k.kind]} = $4 WHERE tenant_id = $1 AND course_id = $2 AND id = $3`, [ctx.tenantId, courseId, k.id, i]);
  }
}

async function unitOf(q: Queryable, ctx: Ctx, courseId: string, kind: ItemKind, id: string): Promise<{ unitId: string | null } | null> {
  const [r] = await q.query(`SELECT unit_id FROM ${TABLE[kind]} WHERE tenant_id = $1 AND course_id = $2 AND id = $3 AND archived = false`, [ctx.tenantId, courseId, id]);
  return r ? { unitId: r.unit_id ? String(r.unit_id) : null } : null;
}

/** Moves one item up or down inside its unit. */
export async function moveItem(ctx: Ctx, courseId: string, key: unknown, by: -1 | 1): Promise<boolean> {
  const k = parseKey(key);
  if (!k) return false;
  const db = await getDb();
  return db.tx(async (q) => {
    const at = await unitOf(q, ctx, courseId, k.kind, k.id);
    if (!at) return false;
    const order = await unitItems(q, ctx, courseId, at.unitId);
    const i = order.indexOf(`${k.kind}:${k.id}`);
    const j = i + by;
    if (i < 0 || j < 0 || j >= order.length) return false;
    [order[i], order[j]] = [order[j], order[i]];
    await numberUnit(q, ctx, courseId, order);
    return true;
  });
}

/**
 * Moves items (in the order given) to the end of a unit of this course, or
 * out of any unit (null). A material moved out of every unit stays in the
 * class's Resources list only.
 */
export async function moveItemsToUnit(ctx: Ctx, courseId: string, keys: unknown[], unitId: string | null): Promise<number> {
  const items = keys.map(parseKey).filter((k): k is NonNullable<typeof k> => !!k);
  if (!items.length) return 0;
  const db = await getDb();
  return db.tx(async (q) => {
    if (unitId) {
      const [u] = await q.query("SELECT id FROM units WHERE tenant_id = $1 AND course_id = $2 AND id = $3", [ctx.tenantId, courseId, unitId]);
      if (!u) return 0;
    }
    const moving = new Set(items.map((k) => `${k.kind}:${k.id}`));
    const order = (await unitItems(q, ctx, courseId, unitId)).filter((k) => !moving.has(k));
    let n = 0;
    for (const k of items) {
      const rows = await q.query(
        `UPDATE ${TABLE[k.kind]} SET unit_id = $4 WHERE tenant_id = $1 AND course_id = $2 AND id = $3 AND archived = false RETURNING id`,
        [ctx.tenantId, courseId, k.id, unitId],
      );
      if (rows.length) { order.push(`${k.kind}:${k.id}`); n++; }
    }
    await numberUnit(q, ctx, courseId, order);
    return n;
  });
}

/** Puts `key`, an item already in the same folder as `after`, right after it (a duplicate beside its original). */
export async function placeAfter(q: Queryable, ctx: Ctx, courseId: string, after: ItemKey, key: ItemKey): Promise<void> {
  const k = parseKey(after)!;
  const at = await unitOf(q, ctx, courseId, k.kind, k.id);
  if (!at) return;
  const order = (await unitItems(q, ctx, courseId, at.unitId)).filter((x) => x !== key);
  const i = order.indexOf(after);
  if (i < 0) return;
  order.splice(i + 1, 0, key);
  await numberUnit(q, ctx, courseId, order);
}

/** Gives a copied folder's items the order their originals have (`copies`: original key -> copy's key). */
export async function orderLike(q: Queryable, ctx: Ctx, from: { courseId: string; unitId: string }, toCourseId: string, copies: Map<string, string>): Promise<void> {
  const order = (await unitItems(q, ctx, from.courseId, from.unitId)).flatMap((k) => copies.get(k) ?? []);
  await numberUnit(q, ctx, toCourseId, order);
}

// ---------- what students see, and the class's Updates ----------

/** A lesson as an update's document: its words, pictures, videos and files, then the link to open it. */
export function lessonDoc(lesson: { id: string; title: string; blocks: Block[] }): PostDoc {
  const nodes: DocNode[] = [];
  let embeds = 0;
  const room = () => nodes.length < DOC_LIMITS.nodes - 1;
  const embed = () => embeds < DOC_LIMITS.embeds - 1;
  const para = (text: string, type: "p" | "h" = "p") => { if (text.trim() && room()) nodes.push({ type, content: [{ text }] }); };
  for (const b of lesson.blocks) {
    if (b.type === "text") {
      if (b.title && b.title !== lesson.title) para(b.title, "h");
      for (const chunk of b.body.split(/\n{2,}/)) para(chunk);
    } else if (b.type === "file" && b.fileId) {
      if (b.title && b.title !== b.name && b.title !== lesson.title && b.kind !== "image") para(b.title, "h");
      if (embed() && room()) { nodes.push({ type: "file", fileId: b.fileId, name: b.name, kind: b.kind || "doc", alt: b.alt || b.title }); embeds++; }
    } else if (b.type === "link" && b.url) {
      const v = videoFromUrl(b.url);
      if (v && embed() && room()) {
        if (b.title) para(b.title, "h");
        nodes.push({ type: "video", ...v }); embeds++;
      } else if (room()) nodes.push({ type: "p", content: [{ text: b.title || b.url, href: b.url }] });
    } else if (b.type === "assignment" && b.assignmentId && room()) {
      // The assignment itself, as a link; its title is filled in per reader (a student sees a draft's only once it's published).
      nodes.push({ type: "material", kind: "assignment", id: b.assignmentId, title: "" });
    }
  }
  nodes.push({ type: "material", kind: "lesson", id: lesson.id, title: lesson.title });
  return { v: 1, nodes };
}

export function assignmentDoc(a: { id: string; title: string; instructions: string; instructionsDoc?: PostDoc | null }): PostDoc {
  const nodes: DocNode[] = [];
  if (a.instructionsDoc) {
    // Rich instructions as written, leaving room for the link to the assignment.
    let embeds = 0;
    for (const n of a.instructionsDoc.nodes) {
      if (nodes.length >= DOC_LIMITS.nodes - 1) break;
      if (n.type === "material") continue;
      if (n.type === "file" || n.type === "video") { if (embeds >= DOC_LIMITS.embeds - 1) continue; embeds++; }
      nodes.push(n);
    }
  } else for (const chunk of a.instructions.split(/\n{2,}/).slice(0, DOC_LIMITS.nodes - 1)) if (chunk.trim()) nodes.push({ type: "p", content: [{ text: chunk }] });
  nodes.push({ type: "material", kind: "assignment", id: a.id, title: a.title });
  return { v: 1, nodes };
}

async function dropPost(v: Viewer, postId: string | null) {
  if (postId) await moderatePost(v, postId, "delete").catch(() => false);
}

/**
 * Sets what students see of these lessons (ids of this course). 'thread'
 * posts each one to the class's Updates if it isn't there yet; anything
 * else removes its post. Returns how many changed. The viewer must teach the
 * course (the caller checks; posting checks again).
 */
export async function setStudentView(v: Viewer, courseId: string, ids: unknown[], view: StudentView, opts: { byHand?: boolean } = {}): Promise<number> {
  const byHand = opts.byHand !== false;
  const want = [...new Set(ids.map(String).filter((x) => UUID.test(x)))];
  if (!want.length) return 0;
  const db = await getDb();
  const rows = await db.query(
    "SELECT id, title, blocks, student_view, thread_post_id FROM lessons WHERE tenant_id = $1 AND course_id = $2 AND id = ANY($3::uuid[]) AND archived = false",
    [v.tenantId, courseId, want],
  );
  let n = 0;
  // In the order asked for (posts made later sit higher in Updates).
  const at = new Map(want.map((id, i) => [id.toLowerCase(), i]));
  rows.sort((x, y) => (at.get(String(x.id)) ?? 0) - (at.get(String(y.id)) ?? 0));
  for (const r of rows) {
    const id = String(r.id);
    let post: string | null = r.thread_post_id ? String(r.thread_post_id) : null;
    if (view === "thread" && !post) {
      const blocks = (typeof r.blocks === "string" ? JSON.parse(r.blocks) : r.blocks) as Block[];
      const [p] = await createPosts(v, { to: [courseId], title: String(r.title), doc: lessonDoc({ id, title: String(r.title), blocks }) });
      post = p.id;
    } else if (view !== "thread" && post) {
      await dropPost(v, post);
      post = null;
    }
    if (r.student_view !== view || String(r.thread_post_id ?? "") !== String(post ?? "")) n++;
    await db.query("UPDATE lessons SET student_view = $3, thread_post_id = $4, student_view_by_hand = student_view_by_hand OR $5 WHERE tenant_id = $1 AND id = $2",
      [v.tenantId, id, view, post, byHand]);
  }
  return n;
}

/**
 * A teacher ended a live presentation (story 01, E1). `keep` is the
 * presenter's "students keep these slides" switch, which starts on unless the
 * teacher hid the lesson by hand: on, a hidden lesson becomes visible in the
 * class's list (one already shown stays as it is); off, the lesson is hidden
 * and that counts as the teacher's choice. Returns what students see now, or null if there is no
 * such lesson in the course. The caller checks the teacher role.
 */
export async function afterClass(v: Viewer, courseId: string, lessonId: string, keep: boolean): Promise<StudentView | null> {
  if (!UUID.test(lessonId)) return null;
  const db = await getDb();
  const [r] = await db.query(
    "SELECT student_view, student_view_by_hand FROM lessons WHERE tenant_id = $1 AND course_id = $2 AND id = $3 AND archived = false",
    [v.tenantId, courseId, lessonId]);
  if (!r) return null;
  const now = String(r.student_view) as StudentView;
  if (keep) {
    if (now !== "hidden") return now;
    // Shown by default; a lesson the teacher had hidden by hand and now switched on stays their choice.
    await setStudentView(v, courseId, [lessonId], "list", { byHand: !!r.student_view_by_hand });
    return "list";
  }
  if (now !== "hidden") await setStudentView(v, courseId, [lessonId], "hidden");
  else await db.query("UPDATE lessons SET student_view_by_hand = true WHERE tenant_id = $1 AND id = $2", [v.tenantId, lessonId]);
  return "hidden";
}

export const TELL_LIMIT = 1_000;

/**
 * "Tell the class what changed" (story 01, E2): after saving a lesson
 * students can already open, the teacher posts a short note to the class's
 * Updates, as themselves, with the lesson linked under it. Null when the
 * lesson isn't this course's or students can't see it (nothing to tell).
 * The caller checks the teacher role; posting checks again.
 */
export async function tellClass(v: Viewer, courseId: string, lessonId: string, note: unknown, title: string): Promise<string | null> {
  if (!UUID.test(lessonId)) return null;
  const db = await getDb();
  const [r] = await db.query(
    "SELECT id, title, student_view FROM lessons WHERE tenant_id = $1 AND course_id = $2 AND id = $3 AND archived = false",
    [v.tenantId, courseId, lessonId]);
  if (!r || r.student_view === "hidden") return null;
  const text = typeof note === "string" ? note.replace(/\r\n/g, "\n").trim().slice(0, TELL_LIMIT) : "";
  const nodes: DocNode[] = text.split(/\n{2,}/).filter((c) => c.trim()).map((c) => ({ type: "p" as const, content: [{ text: c.trim() }] }));
  nodes.push({ type: "material", kind: "lesson", id: String(r.id), title: String(r.title) });
  const [p] = await createPosts(v, { to: [courseId], title, doc: { v: 1, nodes } });
  return p.id;
}

/** Shows published assignments in the class's Updates (on) or takes them out. Drafts are never posted. */
export async function setAssignmentThread(v: Viewer, courseId: string, ids: unknown[], on: boolean): Promise<number> {
  const want = [...new Set(ids.map(String).filter((x) => UUID.test(x)))];
  if (!want.length) return 0;
  const db = await getDb();
  const rows = await db.query(
    "SELECT id, title, instructions, instructions_doc, published, thread_post_id, (lockdown AND kind <> 'offline') AS locked FROM assignments WHERE tenant_id = $1 AND course_id = $2 AND id = ANY($3::uuid[]) AND archived = false",
    [v.tenantId, courseId, want],
  );
  let n = 0;
  for (const r of rows) {
    const id = String(r.id);
    let post: string | null = r.thread_post_id ? String(r.thread_post_id) : null;
    if (on && !post && r.published) {
      const [p] = await createPosts(v, { to: [courseId], title: String(r.title), doc: assignmentDoc({
        // A locked-browser assignment's prompt stays inside it; the post only links there.
        id, title: String(r.title), instructions: r.locked ? "" : String(r.instructions ?? ""),
        instructionsDoc: r.instructions_doc && !r.locked ? normalizeDoc(typeof r.instructions_doc === "string" ? JSON.parse(r.instructions_doc) : r.instructions_doc) : null,
      }) });
      post = p.id;
      n++;
    } else if (!on && post) {
      await dropPost(v, post);
      post = null;
      n++;
    }
    await db.query("UPDATE assignments SET thread_post_id = $3 WHERE tenant_id = $1 AND id = $2", [v.tenantId, id, post]);
  }
  return n;
}

/** Lessons students may open in this course (shown in their list), in the course's order. */
export async function shownLessons(ctx: Ctx, courseId: string): Promise<{ id: string; title: string; unitId: string | null; position: number | null }[]> {
  const db = await getDb();
  const rows = await db.query(
    `SELECT id, title, unit_id, position FROM lessons
      WHERE tenant_id = $1 AND course_id = $2 AND archived = false AND student_view IN ('list', 'thread')
      ORDER BY position NULLS LAST, planned_for NULLS LAST, created_at`,
    [ctx.tenantId, courseId],
  );
  return rows.map((r) => ({ id: String(r.id), title: String(r.title), unitId: r.unit_id ? String(r.unit_id) : null, position: r.position == null ? null : Number(r.position) }));
}

// ---------- undoing an import ----------

export type ImportRecord = { id: string; fileName: string; createdAt: string; undoneAt: string | null; lessons: number; assignments: number; units: number };

export async function listImports(ctx: Ctx, courseId: string): Promise<ImportRecord[]> {
  const db = await getDb();
  const rows = await db.query(
    `SELECT i.id, i.file_name, i.created_at, i.undone_at,
            (SELECT count(*) FROM lessons l WHERE l.tenant_id = i.tenant_id AND l.import_id = i.id AND l.archived = false) AS lessons,
            (SELECT count(*) FROM assignments a WHERE a.tenant_id = i.tenant_id AND a.import_id = i.id AND a.archived = false) AS assignments,
            (SELECT count(*) FROM units u WHERE u.tenant_id = i.tenant_id AND u.import_id = i.id) AS units
       FROM course_imports i WHERE i.tenant_id = $1 AND i.course_id = $2 ORDER BY i.created_at DESC LIMIT 20`,
    [ctx.tenantId, courseId],
  );
  const iso = (x: unknown) => (x instanceof Date ? x.toISOString() : String(x));
  return rows.map((r) => ({
    id: String(r.id), fileName: String(r.file_name), createdAt: iso(r.created_at), undoneAt: r.undone_at ? iso(r.undone_at) : null,
    lessons: Number(r.lessons), assignments: Number(r.assignments), units: Number(r.units),
  }));
}

/**
 * Takes an import back out: its lessons and assignments are archived (kept,
 * never deleted; their posts in Updates deleted), except assignments that
 * already have students' work or grades, which stay. Its units go when
 * nothing is left in them. Returns what was removed and what was kept.
 */
export async function undoImport(v: Viewer, courseId: string, importId: string): Promise<{ lessons: number; assignments: number; units: number; kept: number } | null> {
  if (!UUID.test(importId)) return null;
  const db = await getDb();
  const [rec] = await db.query("SELECT id FROM course_imports WHERE tenant_id = $1 AND course_id = $2 AND id = $3", [v.tenantId, courseId, importId]);
  if (!rec) return null;
  const posts: string[] = [];
  const out = await db.tx(async (q) => {
    const ls = await q.query(
      "UPDATE lessons SET archived = true, updated_by = $4, updated_at = now() WHERE tenant_id = $1 AND course_id = $2 AND import_id = $3 AND archived = false RETURNING thread_post_id",
      [v.tenantId, courseId, importId, v.userId],
    );
    const busy = await q.query(
      `SELECT a.id FROM assignments a WHERE a.tenant_id = $1 AND a.course_id = $2 AND a.import_id = $3 AND a.archived = false
         AND (EXISTS (SELECT 1 FROM submissions s WHERE s.tenant_id = a.tenant_id AND s.assignment_id = a.id)
           OR EXISTS (SELECT 1 FROM grades g WHERE g.tenant_id = a.tenant_id AND g.assignment_id = a.id))`,
      [v.tenantId, courseId, importId],
    );
    // Work in a closed grading period stays too (period-lock.ts).
    await writeLock(q, v.tenantId);
    const closed = await lockCheck(v.tenantId, courseId, q);
    const dated = await q.query(
      "SELECT id, due_on::text AS due FROM assignments WHERE tenant_id = $1 AND course_id = $2 AND import_id = $3 AND archived = false AND due_on IS NOT NULL",
      [v.tenantId, courseId, importId]);
    const keep = [...new Set([...busy, ...dated.filter((r) => closed(String(r.due)))].map((r) => String(r.id)))];
    const as = await q.query(
      `UPDATE assignments SET archived = true, updated_by = $4, updated_at = now()
        WHERE tenant_id = $1 AND course_id = $2 AND import_id = $3 AND archived = false AND NOT (id = ANY($5::uuid[])) RETURNING thread_post_id`,
      [v.tenantId, courseId, importId, v.userId, keep],
    );
    for (const r of [...ls, ...as]) if (r.thread_post_id) posts.push(String(r.thread_post_id));
    // Empty folders go, innermost first, so a folder holding a kept folder stays.
    const us: unknown[] = [];
    for (;;) {
      const gone = await q.query(
        `DELETE FROM units u WHERE u.tenant_id = $1 AND u.course_id = $2 AND u.import_id = $3
           AND NOT EXISTS (SELECT 1 FROM lessons l WHERE l.unit_id = u.id AND l.archived = false)
           AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.unit_id = u.id AND a.archived = false)
           AND NOT EXISTS (SELECT 1 FROM units c WHERE c.parent_id = u.id)
         RETURNING id`,
        [v.tenantId, courseId, importId],
      );
      if (!gone.length) break;
      us.push(...gone);
    }
    await q.query("UPDATE course_imports SET undone_at = now() WHERE tenant_id = $1 AND id = $2", [v.tenantId, importId]);
    return { lessons: ls.length, assignments: as.length, units: us.length, kept: keep.length };
  });
  for (const p of posts) await dropPost(v, p);
  return out;
}

/**
 * Lessons students may see (list/thread) planned for a day between `from`
 * and `to` in any of these courses: the This week grid (Phase 4c).
 */
export async function shownLessonsBetween(ctx: Pick<Ctx, "tenantId">, courseIds: string[], from: string, to: string): Promise<{ id: string; courseId: string; title: string; day: string }[]> {
  if (!courseIds.length) return [];
  const db = await getDb();
  const rows = await db.query(
    `SELECT id, course_id, title, planned_for FROM lessons
      WHERE tenant_id = $1 AND course_id = ANY($2::uuid[]) AND archived = false AND student_view IN ('list', 'thread')
        AND planned_for >= $3 AND planned_for <= $4
      ORDER BY planned_for, position NULLS LAST, created_at`,
    [ctx.tenantId, courseIds, from, to],
  );
  return rows.map((r) => ({ id: String(r.id), courseId: String(r.course_id), title: String(r.title), day: r.planned_for instanceof Date ? r.planned_for.toISOString().slice(0, 10) : String(r.planned_for).slice(0, 10) }));
}
