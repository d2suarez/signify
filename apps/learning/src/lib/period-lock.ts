import { getDb, type Queryable } from "./db";
import { treeOrder, type Period } from "./periods";
import { shortestOn } from "./closing-rules";

/**
 * Which grading periods are closed, and for which classes they are open
 * again. Every write that could change a closed period's grades asks here,
 * inside its own transaction: take `writeLock` first (closing a period takes
 * the same lock alone, so a score can't slip in while finals are being
 * saved), then ask with the work's due date as the database has it. Work
 * with no due date is never locked (closing-rules.ts).
 */

function dayText(v: unknown): string {
  return v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10);
}

/**
 * The school's grading periods in tree order (a semester, then its
 * quarters), each with its parent and depth. This is the one reader: the
 * gradebook, the FACTS file and attendance's term view all use it.
 */
export async function listPeriods(tenantId: string, q?: Queryable): Promise<Period[]> {
  const db = q ?? await getDb();
  const rows = await db.query("SELECT * FROM grading_periods WHERE tenant_id = $1 ORDER BY starts_on", [tenantId]);
  return treeOrder(rows.map((r) => ({
    id: String(r.id), name: String(r.name), startsOn: dayText(r.starts_on), endsOn: dayText(r.ends_on),
    parentId: r.parent_id ? String(r.parent_id) : null,
  })));
}

/** When each period's dates were last set (null = before closing existed): automatic closing asks this (closing-rules.ts). */
export async function datesSetOn(tenantId: string): Promise<Map<string, string | null>> {
  const db = await getDb();
  const rows = await db.query("SELECT id, dates_set_on::text AS d FROM grading_periods WHERE tenant_id = $1", [tenantId]);
  return new Map(rows.map((r) => [String(r.id), r.d ? String(r.d) : null]));
}

export type PeriodClose = { periodId: string; by: string; byName: string; at: string };
export type Reopening = {
  id: string; courseId: string; periodId: string; periodIds: string[]; reason: string; useCurrent: boolean;
  byName: string; openedAt: string; until: string;
};

const iso = (v: unknown) => new Date(v as string).toISOString();
export const jsonOf = <T>(v: unknown): T => (typeof v === "string" ? JSON.parse(v) : v) as T;

export async function listCloses(tenantId: string, q?: Queryable): Promise<Map<string, PeriodClose>> {
  const db = q ?? await getDb();
  const rows = await db.query("SELECT * FROM period_closes WHERE tenant_id = $1", [tenantId]);
  return new Map(rows.map((r) => [String(r.period_id), {
    periodId: String(r.period_id), by: String(r.closed_by), byName: String(r.closed_by_name), at: iso(r.closed_at),
  }]));
}

export function toReopening(r: Record<string, unknown>): Reopening {
  return {
    id: String(r.id), courseId: String(r.course_id), periodId: String(r.period_id), periodIds: jsonOf<string[]>(r.period_ids),
    reason: String(r.reason), useCurrent: !!r.use_current, byName: String(r.opened_by_name), openedAt: iso(r.opened_at), until: iso(r.until),
  };
}

/** Classes open again now. One whose time ran out no longer counts, even before its finals are saved again. */
export async function openNow(tenantId: string, courseId?: string, q?: Queryable): Promise<Reopening[]> {
  const db = q ?? await getDb();
  const rows = await db.query(
    `SELECT * FROM period_reopenings WHERE tenant_id = $1 AND closed_at IS NULL AND until > now()
        AND ($2::uuid IS NULL OR course_id = $2::uuid) ORDER BY opened_at`,
    [tenantId, courseId ?? null]);
  return rows.map(toReopening);
}

export class PeriodClosedError extends Error {
  constructor(public period: string) { super(`The grading period ${period} is closed.`); }
}

const lockName = (tenantId: string) => `grades:${tenantId}`;

/** Held by every write that could change a grade, until its transaction ends. */
export async function writeLock(q: Queryable, tenantId: string): Promise<void> {
  await q.query("SELECT pg_advisory_xact_lock_shared(hashtext($1))", [lockName(tenantId)]);
}

/** Held alone while finals are saved. */
export async function closeLock(q: Queryable, tenantId: string): Promise<void> {
  await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [lockName(tenantId)]);
}

/** Says whether a day's work is locked in a class: the closed period's name, or null. */
export type LockCheck = (dueOn: string | null) => string | null;
const FREE: LockCheck = () => null;

/** The closed periods locking a class now. */
export async function lockedPeriods(tenantId: string, courseId: string, q?: Queryable): Promise<Period[]> {
  const db = q ?? await getDb();
  const closes = await listCloses(tenantId, db);
  if (!closes.size) return [];
  const open = new Set((await openNow(tenantId, courseId, db)).flatMap((r) => r.periodIds));
  return (await listPeriods(tenantId, db)).filter((p) => closes.has(p.id) && !open.has(p.id));
}

export async function lockCheck(tenantId: string, courseId: string, q?: Queryable): Promise<LockCheck> {
  const locked = await lockedPeriods(tenantId, courseId, q);
  return locked.length ? (d) => shortestOn(locked, d)?.name ?? null : FREE;
}

/** For one assignment: the closed period it is locked by now, or null. */
export async function lockedBy(tenantId: string, a: { courseId: string; dueOn: string | null }, q?: Queryable): Promise<string | null> {
  return a.dueOn ? (await lockCheck(tenantId, a.courseId, q))(a.dueOn) : null;
}

/** Inside a transaction: takes the write lock, then answers from the assignment's due date as saved. */
export async function assignmentLock(q: Queryable, tenantId: string, assignmentId: string): Promise<string | null> {
  await writeLock(q, tenantId);
  const [r] = await q.query("SELECT course_id, due_on FROM assignments WHERE tenant_id = $1 AND id = $2", [tenantId, assignmentId]);
  return r?.due_on ? lockedBy(tenantId, { courseId: String(r.course_id), dueOn: dayText(r.due_on) }, q) : null;
}
