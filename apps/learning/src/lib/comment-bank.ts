import { getDb, type Queryable, type Row } from "./db";

/**
 * The comment bank (migration 052): comments a teacher keeps to use again
 * while grading. Every query is limited to the owner: nobody else ever
 * reads one. Callers have checked that the person teaches a class now.
 */

export type Ctx = { tenantId: string; userId: string };
export type SavedComment = { id: string; body: string };
export const BANK_LIMITS = { body: 1000, perTeacher: 300 };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const toComment = (r: Row): SavedComment => ({ id: String(r.id), body: String(r.body) });

/** The time of a new use ($1 tenant, $2 owner): always later than the owner's
 *  latest, so two uses in one clock tick keep their order. Run it under `lockBank`. */
const NEXT_USE = `greatest(clock_timestamp(), (SELECT max(last_used_at) + interval '1 microsecond'
  FROM saved_comments WHERE tenant_id = $1 AND owner_id = $2))`;

/** Two uses at once by one teacher wait for each other. */
const lockBank = (q: Queryable, ctx: Ctx) =>
  q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`comments:${ctx.tenantId}:${ctx.userId}`]);

/** This teacher's own, the last used first. */
export async function listComments(ctx: Ctx): Promise<SavedComment[]> {
  const db = await getDb();
  return (await db.query(
    "SELECT id, body FROM saved_comments WHERE tenant_id = $1 AND owner_id = $2 AND archived = false ORDER BY last_used_at DESC, created_at DESC, id",
    [ctx.tenantId, ctx.userId])).map(toComment);
}

/** Keeps a comment. The same words again only move it to the front. */
export async function saveComment(ctx: Ctx, input: unknown): Promise<{ ok: true; saved: SavedComment } | { ok: false; reason: "empty" | "long" | "full" }> {
  const body = typeof input === "string" ? input.replace(/\r\n?/g, "\n").trim() : "";
  if (!body) return { ok: false, reason: "empty" };
  if (body.length > BANK_LIMITS.body) return { ok: false, reason: "long" };
  const db = await getDb();
  return db.tx(async (q) => {
    await lockBank(q, ctx);
    const [same] = await q.query(
      `UPDATE saved_comments SET last_used_at = ${NEXT_USE}
        WHERE tenant_id = $1 AND owner_id = $2 AND archived = false AND lower(body) = lower($3) RETURNING id, body`,
      [ctx.tenantId, ctx.userId, body]);
    if (same) return { ok: true as const, saved: toComment(same) };
    const [{ n }] = await q.query("SELECT count(*)::int AS n FROM saved_comments WHERE tenant_id = $1 AND owner_id = $2 AND archived = false", [ctx.tenantId, ctx.userId]);
    if (Number(n) >= BANK_LIMITS.perTeacher) return { ok: false as const, reason: "full" as const };
    const [r] = await q.query(
      `INSERT INTO saved_comments (tenant_id, owner_id, body, last_used_at) VALUES ($1, $2, $3, ${NEXT_USE}) RETURNING id, body`, [ctx.tenantId, ctx.userId, body]);
    return { ok: true as const, saved: toComment(r) };
  });
}

/** "used" puts it first next time; "delete" takes it out of the bank. False when it isn't this teacher's. */
export async function touchComment(ctx: Ctx, id: string, action: "used" | "delete"): Promise<boolean> {
  if (!UUID.test(id)) return false;
  const db = await getDb();
  return db.tx(async (q) => {
    if (action === "used") await lockBank(q, ctx);
    const rows = await q.query(
      `UPDATE saved_comments SET ${action === "used" ? `last_used_at = ${NEXT_USE}` : "archived = true"}
        WHERE tenant_id = $1 AND owner_id = $2 AND id = $3 AND archived = false RETURNING id`,
      [ctx.tenantId, ctx.userId, id]);
    return rows.length > 0;
  });
}
