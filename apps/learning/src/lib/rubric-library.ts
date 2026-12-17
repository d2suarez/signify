import { getDb, type Row } from "./db";
import { isParts, normalizeRubric, rubricMax, type Rubric } from "./rubric";

/**
 * The rubric library (migration 050): a teacher's saved rubrics of both
 * kinds, used again on any assignment, shared with the school's other
 * teachers when the owner says so. Every caller has checked that the person
 * teaches `courseId` now; students and parents never reach this.
 *
 * Using one gives the assignment its own copy with new ids. Nothing links
 * back, so a saved rubric can change or go without touching a grade.
 */

export type Ctx = { tenantId: string; userId: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LIBRARY_LIMITS = { title: 120, perTeacher: 200, listed: 600, outline: 20 };

export type SavedRubric = {
  id: string; title: string; mine: boolean;
  /** Whose it is, for a shared one that isn't yours. */
  ownerName: string;
  shared: boolean; kind: "criteria" | "parts";
  /** Rows (criteria) or parts, what it is worth, and its rows' or sections' names for a look before using it. */
  rows: number; points: number; outline: string[];
};

type Named = { item: string | null; code: string; description: string };

const cleanTitle = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, LIBRARY_LIMITS.title) : "");
const json = <X>(v: unknown): X => (typeof v === "string" ? JSON.parse(v) : v) as X;

function summary(ctx: Ctx, r: Row): SavedRubric {
  const rubric = json<Rubric>(r.rubric);
  const parts = isParts(rubric);
  const names = parts ? rubric.sections.map((s) => s.title) : rubric.criteria.map((c) => c.title);
  return {
    id: String(r.id), title: String(r.title), mine: r.owner_id === ctx.userId, ownerName: String(r.owner_name ?? ""), shared: !!r.shared,
    kind: parts ? "parts" : "criteria",
    rows: parts ? rubric.sections.reduce((n, s) => n + s.parts.length, 0) : rubric.criteria.length,
    points: rubricMax(rubric), outline: names.filter(Boolean).slice(0, LIBRARY_LIMITS.outline),
  };
}

/** This teacher's own, then the school's shared ones, each by name. */
export async function listSavedRubrics(ctx: Ctx): Promise<SavedRubric[]> {
  const db = await getDb();
  const rows = await db.query(
    `SELECT * FROM saved_rubrics WHERE tenant_id = $1 AND archived = false AND (owner_id = $2 OR shared = true)
      ORDER BY (owner_id = $2) DESC, lower(title), created_at LIMIT ${LIBRARY_LIMITS.listed}`,
    [ctx.tenantId, ctx.userId],
  );
  return rows.map((r) => summary(ctx, r));
}

/** The same rubric with new ids throughout: a copy that shares nothing with the first. */
export function freshRubric(r: Rubric): Rubric | null {
  return normalizeRubric(isParts(r)
    ? { kind: "parts", sections: r.sections.map((s) => ({ ...s, id: undefined, parts: s.parts.map((p) => ({ ...p, id: undefined })) })) }
    : { criteria: r.criteria.map((c) => ({ ...c, id: undefined, levels: c.levels.map((l) => ({ ...l, id: undefined })) })) });
}

export type SaveResult =
  | { ok: true; saved: SavedRubric }
  /** "exists": this teacher has one of that name already (nothing is saved until they say which way). */
  | { ok: false; reason: "title" | "empty" | "full" | "exists" };

/**
 * Keeps a rubric in this teacher's library. A name they have used already
 * asks first: `same: "replace"` puts this one in its place (its sharing
 * stays as it was), `same: "both"` keeps both, this one as "Name (2)".
 */
export async function saveRubric(ctx: Ctx, courseId: string, input: { title: unknown; rubric: unknown; shared?: unknown; ownerName?: string; same?: unknown }): Promise<SaveResult> {
  let title = cleanTitle(input.title);
  if (!title) return { ok: false, reason: "title" };
  const cleaned = normalizeRubric(input.rubric);
  if (!cleaned) return { ok: false, reason: "empty" };
  const db = await getDb();
  return db.tx(async (q) => {
    const T = ctx.tenantId;
    // Two saves at once by one teacher wait for each other, so a name is never taken twice.
    await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rubrics:${T}:${ctx.userId}`]);
    const mine = await q.query("SELECT id, title FROM saved_rubrics WHERE tenant_id = $1 AND owner_id = $2 AND archived = false", [T, ctx.userId]);
    const taken = new Map(mine.map((r) => [String(r.title).toLowerCase(), String(r.id)]));
    const same = taken.get(title.toLowerCase());
    if (same && input.same !== "replace" && input.same !== "both") return { ok: false, reason: "exists" };

    // What the rows' standards are called, so another class can match them. One that isn't this class's is left off.
    const ids = [...new Set(cleaned.criteria.map((c) => c.standardId).filter((x): x is string => !!x))];
    const rows = ids.length
      ? await q.query("SELECT id, item_id, code, description FROM standards WHERE tenant_id = $1 AND course_id = $2 AND id = ANY($3::uuid[])", [T, courseId, ids])
      : [];
    const standards: Record<string, Named> = {};
    for (const s of rows) standards[String(s.id)] = { item: s.item_id ? String(s.item_id) : null, code: String(s.code), description: String(s.description ?? "") };
    const rubric: Rubric = { ...cleaned, criteria: cleaned.criteria.map((c) => (c.standardId && !standards[c.standardId] ? { ...c, standardId: undefined } : c)) };

    if (same && input.same === "replace") {
      const [r] = await q.query(
        `UPDATE saved_rubrics SET title = $3, rubric = $4::jsonb, standards = $5::jsonb, owner_name = $6, updated_at = now()
          WHERE tenant_id = $1 AND id = $2 RETURNING *`,
        [T, same, title, JSON.stringify(rubric), JSON.stringify(standards), input.ownerName ?? ""]);
      return { ok: true, saved: summary(ctx, r) };
    }
    if (mine.length >= LIBRARY_LIMITS.perTeacher) return { ok: false, reason: "full" };
    if (same) {
      let n = 2;
      const base = title.slice(0, LIBRARY_LIMITS.title - 6);
      while (taken.has(`${base} (${n})`.toLowerCase())) n++;
      title = `${base} (${n})`;
    }
    const [r] = await q.query(
      `INSERT INTO saved_rubrics (tenant_id, owner_id, owner_name, title, rubric, standards, shared)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7) RETURNING *`,
      [T, ctx.userId, input.ownerName ?? "", title, JSON.stringify(rubric), JSON.stringify(standards), input.shared === true]);
    return { ok: true, saved: summary(ctx, r) };
  });
}

/**
 * A copy of a saved rubric for an assignment of `courseId`: new ids, and
 * each row's standard matched to this class's by library item, else by
 * code (the way Copy from another class matches them). A standard the class
 * doesn't have is left off its row, and its code is returned to say so.
 */
export async function takeRubric(ctx: Ctx, courseId: string, id: string): Promise<{ rubric: Rubric; dropped: string[] } | null> {
  if (!UUID.test(id)) return null;
  const db = await getDb();
  const [r] = await db.query(
    "SELECT * FROM saved_rubrics WHERE tenant_id = $1 AND id = $2 AND archived = false AND (owner_id = $3 OR shared = true)", [ctx.tenantId, id, ctx.userId]);
  if (!r) return null;
  const rubric = freshRubric(json<Rubric>(r.rubric));
  if (!rubric) return null;
  const named = json<Record<string, Named>>(r.standards);
  const dropped: string[] = [];
  if (rubric.criteria.some((c) => c.standardId)) {
    const here = await db.query("SELECT id, item_id, code FROM standards WHERE tenant_id = $1 AND course_id = $2 AND archived = false ORDER BY position", [ctx.tenantId, courseId]);
    rubric.criteria = rubric.criteria.map((c) => {
      if (!c.standardId) return c;
      const was = named[c.standardId];
      const match = here.find((s) => String(s.id) === c.standardId)
        ?? (was?.item ? here.find((s) => s.item_id && String(s.item_id) === was.item) : undefined)
        ?? (was ? here.find((s) => String(s.code).toLowerCase() === was.code.toLowerCase()) : undefined);
      if (match) return { ...c, standardId: String(match.id) };
      if (was && !dropped.includes(was.code)) dropped.push(was.code);
      const { standardId: _gone, ...rest } = c;
      return rest;
    });
  }
  return { rubric, dropped };
}

/** Shares, stops sharing or deletes one of your own. False when it isn't yours. */
export async function changeSavedRubric(ctx: Ctx, id: string, patch: { shared?: unknown; archived?: unknown }, ownerName = ""): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const db = await getDb();
  const rows = await db.query(
    `UPDATE saved_rubrics SET shared = COALESCE($4::boolean, shared), archived = COALESCE($5::boolean, archived),
            owner_name = CASE WHEN $6 = '' THEN owner_name ELSE $6 END, updated_at = now()
      WHERE tenant_id = $1 AND id = $2 AND owner_id = $3 AND archived = false RETURNING id`,
    [ctx.tenantId, id, ctx.userId, typeof patch.shared === "boolean" ? patch.shared : null, patch.archived === true ? true : null, ownerName]);
  return rows.length > 0;
}
