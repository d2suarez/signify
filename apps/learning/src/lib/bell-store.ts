import { getDb } from "./db";
import { checkBell, type BellInput, type BellPeriod, type BellProblem } from "./bell";

/** The school's bell schedule, by start time (migration 045). */
export async function listBell(tenantId: string): Promise<BellPeriod[]> {
  const db = await getDb();
  const rows = await db.query(
    "SELECT id, name, starts_at, ends_at, position FROM bell_periods WHERE tenant_id = $1 AND archived = false ORDER BY position, starts_at",
    [tenantId]);
  return rows.map((r) => ({ id: String(r.id), name: String(r.name), startsAt: String(r.starts_at), endsAt: String(r.ends_at), position: Number(r.position) }));
}

/**
 * Replace the schedule with this list (a school admin; the caller checks).
 * Rows keeping their id are updated, new rows added, rows left out archived.
 * One transaction: all or nothing.
 */
export async function saveBell(tenantId: string, userId: string, input: BellInput[]): Promise<{ ok: true } | { ok: false; problem: BellProblem; row: number }> {
  const r = checkBell(input);
  if (!r.ok) return r;
  const db = await getDb();
  await db.tx(async (q) => {
    const have = new Set((await q.query("SELECT id FROM bell_periods WHERE tenant_id = $1 AND archived = false", [tenantId])).map((x) => String(x.id)));
    const kept = new Set<string>();
    for (const [i, p] of r.periods.entries()) {
      if (p.id && have.has(p.id)) {
        kept.add(p.id);
        await q.query("UPDATE bell_periods SET name = $3, starts_at = $4, ends_at = $5, position = $6, updated_by = $7 WHERE tenant_id = $1 AND id = $2",
          [tenantId, p.id, p.name, p.startsAt, p.endsAt, i, userId]);
      } else {
        await q.query("INSERT INTO bell_periods (tenant_id, name, starts_at, ends_at, position, updated_by) VALUES ($1, $2, $3, $4, $5, $6)",
          [tenantId, p.name, p.startsAt, p.endsAt, i, userId]);
      }
    }
    for (const id of have) if (!kept.has(id)) {
      await q.query("UPDATE bell_periods SET archived = true, updated_by = $3 WHERE tenant_id = $1 AND id = $2", [tenantId, id, userId]);
    }
  });
  return { ok: true };
}

/** The class's period (its teacher; the caller checks): one of the school's current periods, or none. */
export async function setClassPeriod(tenantId: string, courseId: string, periodId: string | null): Promise<boolean> {
  const db = await getDb();
  if (periodId) {
    const ok = await db.query("SELECT 1 FROM bell_periods WHERE tenant_id = $1 AND id = $2 AND archived = false", [tenantId, periodId]).catch(() => []);
    if (!ok.length) return false;
  }
  const rows = await db.query("UPDATE courses SET bell_period_id = $3 WHERE tenant_id = $1 AND id = $2 RETURNING id", [tenantId, courseId, periodId]);
  return rows.length > 0;
}

/** Course id → its (current, not archived) period, for these courses. */
export async function periodsOf(tenantId: string, courseIds: string[]): Promise<Map<string, BellPeriod>> {
  const out = new Map<string, BellPeriod>();
  const ids = courseIds.filter((c) => /^[0-9a-f-]{36}$/i.test(c));
  if (!ids.length) return out;
  const db = await getDb();
  const rows = await db.query(
    `SELECT c.id AS course_id, b.id, b.name, b.starts_at, b.ends_at, b.position
       FROM courses c JOIN bell_periods b ON b.id = c.bell_period_id AND b.tenant_id = c.tenant_id AND b.archived = false
      WHERE c.tenant_id = $1 AND c.id = ANY($2::uuid[])`, [tenantId, ids]);
  for (const r of rows) out.set(String(r.course_id), { id: String(r.id), name: String(r.name), startsAt: String(r.starts_at), endsAt: String(r.ends_at), position: Number(r.position) });
  return out;
}
