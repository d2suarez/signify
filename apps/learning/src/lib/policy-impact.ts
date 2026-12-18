import { getDb, type Queryable } from "./db";
import { loadBook } from "./gradebook";
import { openViews, readForPolicy, record, studentsMoved, type SchoolChange, type Who } from "./class-grading";
import { canChange, differences, type Difference, type Effective, type GradingPolicy } from "./grading-policy";
import type { SchoolScales } from "./grade-scale";
import type { LatePolicies } from "./late-policy";
import { classRow, policyFrom, schoolRules, setupFrom, type Also, type SchoolRules } from "./school-grading";
import { RECENT_DAYS } from "./school-plans";

/**
 * What a change to the school's grading policy would do, class by class,
 * before it is saved. Two kinds:
 *
 * - Plans and who decides: no class changes. The classes that would no
 *   longer fit are listed; each keeps its grades until someone changes it.
 * - The school's own values (letter scales, late rules, whether a class's
 *   own late policy or scale counts) hold at once, as they always have. The
 *   classes whose grades would move are listed with how many students.
 *
 * Nothing here runs on a timer: only when somebody presses Save.
 */

export type Next = { scales: SchoolScales } | { late: LatePolicies } | { plans: GradingPolicy };
export type ClassImpact = { courseId: string; name: string; changed: number; of: number; differences: Difference[] };

type Ctx = { tenantId: string; userId: string };

/** The school's classes: its plans concern those taught lately; grades can move in any. */
async function classes(q: Queryable, tenantId: string): Promise<{ id: string; name: string; recent: boolean; graded: boolean; row: Record<string, unknown> }[]> {
  const since = new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString();
  const rows = await q.query(
    `SELECT c.*, EXISTS (SELECT 1 FROM section_teachers t WHERE t.tenant_id = c.tenant_id AND t.course_id = c.id AND t.last_seen >= $2) AS recent,
            EXISTS (SELECT 1 FROM assignments a JOIN grades g ON g.assignment_id = a.id AND g.tenant_id = a.tenant_id
                     WHERE a.tenant_id = c.tenant_id AND a.course_id = c.id AND a.archived = false) AS graded
       FROM courses c WHERE c.tenant_id = $1 AND c.kind = 'class' ORDER BY c.name, c.id`,
    [tenantId, since]);
  return rows.map((r) => ({ id: String(r.id), name: String(r.name), recent: !!r.recent, graded: !!r.graded, row: r }));
}

/** Only the classes something happens to: a grade moves, or it would differ in a way it doesn't now. */
export async function impactOf(ctx: Ctx, next: Next, q?: Queryable): Promise<ClassImpact[]> {
  const db = q ?? await getDb();
  const now = await schoolRules(ctx.tenantId, db);
  const then: SchoolRules = {
    scales: "scales" in next ? next.scales : now.scales,
    late: "late" in next ? next.late : now.late,
    policy: "plans" in next ? policyFrom(next.plans) : now.policy,
  };
  const out: ClassImpact[] = [];
  for (const c of await classes(db, ctx.tenantId)) {
    const impact: ClassImpact = { courseId: c.id, name: c.name, changed: 0, of: 0, differences: [] };
    const row = classRow(c.row);
    // Plans move a grade only through a class's own scale starting or ceasing to count.
    if (c.graded && (!("plans" in next) || row.scaleChoice)) {
      const book = await loadBook(ctx, c.id, undefined, db);
      const moved = studentsMoved(book, { ...book, setup: setupFrom(then, row) }, await openViews(db, ctx.tenantId, c.id));
      impact.changed = moved.changed;
      impact.of = moved.of;
    }
    if ("plans" in next && c.recent) {
      const was = await readForPolicy(db, ctx, c.id, now.policy), is = await readForPolicy(db, ctx, c.id, then.policy);
      const before = JSON.stringify(was ? differences(now.policy, was) : []);
      const after = is ? differences(then.policy, is) : [];
      if (after.length && JSON.stringify(after) !== before) impact.differences = after;
    }
    if (impact.changed || impact.differences.length) out.push(impact);
  }
  return out;
}

/** Writes, in the school's own save, the record for each class whose grades it moved. */
export function recordImpact(who: Who, setting: SchoolChange["setting"], impact: ClassImpact[]): Also {
  return async (q, version) => {
    for (const c of impact) {
      if (!c.changed) continue;
      const was: SchoolChange = { setting, version: version - 1 }, became: SchoolChange = { setting, version, students: c.changed };
      await record(q, { ...who, bySchool: true }, c.courseId, "school", was, became);
    }
  };
}

export type ClassOnPlan = {
  courseId: string; name: string; teachers: string[]; planId: string | null; method: "points" | "weighted" | "standards";
  differences: Difference[];
  /** Its teacher may pick the plan; otherwise the school does. */
  teacherPicks: boolean;
};
/** The classes taught lately, each with its plan and where it doesn't fit: the list on the plans page. */
export async function classesOnPlans(ctx: Ctx, policy: Effective): Promise<ClassOnPlan[]> {
  const db = await getDb();
  const names = new Map<string, string[]>();
  for (const r of await db.query("SELECT course_id, name FROM section_teachers WHERE tenant_id = $1 AND name <> '' AND last_seen >= $2 ORDER BY name",
    [ctx.tenantId, new Date(Date.now() - RECENT_DAYS * 86_400_000).toISOString()])) {
    names.set(String(r.course_id), [...(names.get(String(r.course_id)) ?? []), String(r.name)]);
  }
  const out: ClassOnPlan[] = [];
  for (const c of await classes(db, ctx.tenantId)) {
    if (!c.recent) continue;
    const g = await readForPolicy(db, ctx, c.id, policy);
    if (g) out.push({ courseId: c.id, name: c.name, teachers: names.get(c.id) ?? [], planId: g.planId, method: g.method, differences: differences(policy, g), teacherPicks: canChange(policy, g).plan });
  }
  return out;
}
