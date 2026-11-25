import "server-only";
import { getDb } from "./db";
import type { Day } from "./calendar";
import type { Status } from "./attendance";

/** The redesigned home pages' small database questions (the pure parts are in home-view.ts). */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ids = (list: string[]) => list.filter((c) => UUID.test(c));

/** Of these classes, the ones with no attendance taken on `day` (the teacher's "Take attendance" card). */
export async function attendanceNotTaken(tenantId: string, courseIds: string[], day: Day): Promise<string[]> {
  const list = ids(courseIds);
  if (!list.length) return [];
  const db = await getDb();
  const rows = await db.query(
    "SELECT DISTINCT course_id FROM attendance WHERE tenant_id = $1 AND day = $2::date AND course_id = ANY($3::uuid[])",
    [tenantId, day, list]);
  const taken = new Set(rows.map((r) => String(r.course_id)));
  return list.filter((c) => !taken.has(c));
}

/** Of these classes, the ones with no lesson planned for `day` (the "Plan tomorrow" card). */
export async function unplannedOn(tenantId: string, courseIds: string[], day: Day): Promise<string[]> {
  const list = ids(courseIds);
  if (!list.length) return [];
  const db = await getDb();
  const rows = await db.query(
    "SELECT DISTINCT course_id FROM lessons WHERE tenant_id = $1 AND archived = false AND planned_for = $2::date AND course_id = ANY($3::uuid[])",
    [tenantId, day, list]);
  const planned = new Set(rows.map((r) => String(r.course_id)));
  return list.filter((c) => !planned.has(c));
}

export type DayMark = { status: Status | "notTaken"; courseName: string };

/**
 * Each child's attendance today for the parent home: the most serious mark
 * in any of their classes (absent, then tardy, then excused, then present),
 * or "notTaken" when no class has taken it yet. `classes` limits it to the
 * child's own classes (Signify ID says which, live).
 */
export async function attendanceToday(tenantId: string, children: { id: string; courseIds: string[] }[], day: Day): Promise<Map<string, DayMark>> {
  const out = new Map<string, DayMark>();
  const all = [...new Set(children.flatMap((c) => ids(c.courseIds)))];
  if (!all.length) { for (const c of children) out.set(c.id, { status: "notTaken", courseName: "" }); return out; }
  const db = await getDb();
  const rows = await db.query(
    `SELECT a.student_id, a.course_id, a.status, c.name AS course_name FROM attendance a JOIN courses c ON c.id = a.course_id
      WHERE a.tenant_id = $1 AND a.day = $2::date AND a.course_id = ANY($3::uuid[]) AND a.student_id = ANY($4::text[])`,
    [tenantId, day, all, children.map((c) => c.id)]);
  const rank: Record<Status, number> = { absent: 3, tardy: 2, excused: 1, present: 0 };
  for (const c of children) {
    const mine = rows.filter((r) => String(r.student_id) === c.id && c.courseIds.includes(String(r.course_id)));
    const worst = mine.sort((a, b) => rank[b.status as Status] - rank[a.status as Status])[0];
    out.set(c.id, worst ? { status: worst.status as Status, courseName: String(worst.course_name) } : { status: "notTaken", courseName: "" });
  }
  return out;
}
