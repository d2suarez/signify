import { getDb, type Queryable } from "./db";
import { asClosed, bookFrom, loadBook, type BookData, type Student } from "./gradebook";
import { cleanDrop, cleanWeight, deleteCategoryIn, linkedCategories, type PlanLinked } from "./grades";
import { closeState, type CloseState } from "./finals-store";
import { shortestOn } from "./closing-rules";
import { listCloses, listPeriods, openNow, writeLock, type LockCheck } from "./period-lock";
import { courseSetup, effectivePolicy, ownScale, schoolScales, setCoursePolicy } from "./school-grading";
import { saveStandardsSettings } from "./standards";
import {
  canChange, differences, editCategories, fitPlan, planOf, readScaleChoice,
  type CategoryEdit, type CategoryRefusal, type ClassCategory, type ClassGrading, type Difference, type Effective, type Picks, type PlanMethod, type ScaleChoice,
} from "./grading-policy";

/**
 * How one class is graded, and the only way to change it (gradebook plan
 * step 3). Every change: checked against the school's policy as it is in the
 * same transaction, behind the closing lock, and written to
 * class_grading_changes (the whole of it before and after, who, when).
 *
 * Saved finals never move: a closed period is worked out from what it was
 * closed with (gradebook.ts `asClosed`), and work that counts in one never
 * changes category here.
 */

type Ctx = { tenantId: string; userId: string };
/** `bySchool`: someone who manages grading policy, not the class's teacher. The route checks which. */
export type Who = Ctx & { name: string; bySchool?: boolean };
export type ChangeKind = "plan" | "method" | "categories" | "scale" | "late" | "standards" | "school";

const UUID = /^[0-9a-f-]{36}$/i;
const name60 = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
const json = (v: unknown) => (typeof v === "string" ? JSON.parse(v) : v ?? null);

/** Everything that decides a class's grades, as it is written in the record. */
export type Snapshot = {
  method: PlanMethod;
  plan: { id: string; name: string } | null;
  categories: { name: string; weight: number; dropLowest: number }[];
  scale: ScaleChoice | null;
  late: unknown;
  standards: unknown;
};

type ClassState = ClassGrading & { name: string; weighted: boolean; snapshot: Snapshot };

async function readClass(q: Queryable, ctx: Ctx, courseId: string, policy: Effective, lock = false): Promise<ClassState | null> {
  if (!UUID.test(courseId)) return null;
  const [r] = await q.query(`SELECT * FROM courses WHERE tenant_id = $1 AND id = $2 AND kind = 'class'${lock ? " FOR UPDATE" : ""}`, [ctx.tenantId, courseId]);
  if (!r) return null;
  const planId = r.grading_plan == null ? null : String(r.grading_plan);
  const method: PlanMethod = r.grading === "standards" ? "standards" : r.weighted ? "weighted" : "points";
  const linked = await linkedCategories(ctx, courseId, q);
  const held = await heldByClosed(q, ctx, courseId);
  const categories: ClassCategory[] = linked.map((c) => ({ ...c, ...(held.has(c.id) ? { closedOnly: true } : {}) }));
  const plan = planOf(policy, planId);
  return {
    name: String(r.name), weighted: !!r.weighted, planId, method, categories,
    snapshot: {
      method, plan: planId ? { id: planId, name: plan?.name ?? "" } : null,
      categories: linked.map((c) => ({ name: c.name, weight: c.weight, dropLowest: c.dropLowest })),
      scale: readScaleChoice(r.scale_choice), late: json(r.late_policy), standards: json(r.standards_settings),
    },
  };
}

/**
 * Whether a day's work belongs to finals worked out with their own saved
 * settings: every closed period, also one open again, unless it was opened
 * "with its current settings". Stricter than `lockCheck`: closing that class
 * again must give the same finals as before for anything not regraded.
 */
async function settledCheck(q: Queryable, tenantId: string, courseId: string): Promise<LockCheck> {
  const closes = await listCloses(tenantId, q);
  if (!closes.size) return () => null;
  const current = new Set((await openNow(tenantId, courseId, q)).filter((r) => r.useCurrent).flatMap((r) => r.periodIds));
  const kept = (await listPeriods(tenantId, q)).filter((p) => closes.has(p.id) && !current.has(p.id));
  return (d) => shortestOn(kept, d)?.name ?? null;
}

/** Categories whose every piece of work counts in a closed period. */
async function heldByClosed(q: Queryable, ctx: Ctx, courseId: string): Promise<Set<string>> {
  const locked = await settledCheck(q, ctx.tenantId, courseId);
  const rows = await q.query(
    "SELECT DISTINCT category_id, due_on::text AS due_on FROM assignments WHERE tenant_id = $1 AND course_id = $2 AND archived = false AND category_id IS NOT NULL",
    [ctx.tenantId, courseId]);
  const free = new Set<string>(), all = new Set<string>();
  for (const r of rows) {
    const id = String(r.category_id);
    all.add(id);
    if (!locked(r.due_on ? String(r.due_on) : null)) free.add(id);
  }
  return new Set([...all].filter((id) => !free.has(id)));
}

/** The class as the policy's rules see it. */
export const readForPolicy = (q: Queryable, ctx: Ctx, courseId: string, policy: Effective): Promise<ClassGrading | null> => readClass(q, ctx, courseId, policy);

/** For the class's grading page:its settings, the policy over them, and where they don't fit. */
export async function classGrading(ctx: Ctx, courseId: string): Promise<(ClassGrading & { name: string; snapshot: Snapshot; policy: Effective; differences: Difference[] }) | null> {
  const db = await getDb();
  const policy = await effectivePolicy(ctx.tenantId, db);
  const c = await readClass(db, ctx, courseId, policy);
  return c && { ...c, policy, differences: differences(policy, c) };
}

// ---------- the record ----------

export async function record(q: Queryable, who: Who, courseId: string, what: ChangeKind, was: unknown, became: unknown): Promise<void> {
  await q.query(
    `INSERT INTO class_grading_changes (tenant_id, course_id, what, was, became, by_school, changed_by, changed_by_name)
     VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8)`,
    [who.tenantId, courseId, what, JSON.stringify(was), JSON.stringify(became), !!who.bySchool || what === "school", who.userId, who.name.slice(0, 200)]);
}

/** A change of the school's settings that changed this class's grades. The values are in school_setting_versions. */
export type SchoolChange = { setting: "scales" | "late" | "plans"; version: number; students?: number };
export type ClassChange = { id: string; by: string; bySchool: boolean; at: string } & (
  | { what: Exclude<ChangeKind, "school">; was: Snapshot; became: Snapshot }
  | { what: "school"; was: SchoolChange; became: SchoolChange });

/** Newest first. For the class's teachers and the school only. */
export async function classChanges(ctx: Ctx, courseId: string, limit = 30): Promise<ClassChange[]> {
  if (!UUID.test(courseId)) return [];
  const db = await getDb();
  const rows = await db.query("SELECT * FROM class_grading_changes WHERE tenant_id = $1 AND course_id = $2 ORDER BY id DESC LIMIT $3", [ctx.tenantId, courseId, limit]);
  return rows.map((r) => ({
    id: String(r.id), what: r.what, was: json(r.was), became: json(r.became), by: String(r.changed_by_name), bySchool: !!r.by_school,
    at: r.changed_at instanceof Date ? r.changed_at.toISOString() : String(r.changed_at),
  }) as ClassChange);
}

type Refused<R> = { ok: false } & R;
/** One change to one class: the checks and the writes in `fn`, and the record of what came of it. */
async function change<R extends { reason: string }>(
  who: Who, courseId: string, what: ChangeKind,
  fn: (q: Queryable, c: ClassState, policy: Effective) => Promise<{ ok: true } | Refused<R>>,
): Promise<{ ok: true; changed: boolean } | Refused<R> | { ok: false; reason: "missing" }> {
  const db = await getDb();
  return db.tx(async (q) => {
    await writeLock(q, who.tenantId);
    const policy = await effectivePolicy(who.tenantId, q);
    const c = await readClass(q, who, courseId, policy, true);
    if (!c) return { ok: false, reason: "missing" } as const;
    const r = await fn(q, c, policy);
    if (!r.ok) return r;
    const now = (await readClass(q, who, courseId, policy))!;
    const changed = JSON.stringify(now.snapshot) !== JSON.stringify(c.snapshot);
    if (changed) await record(q, who, courseId, what, c.snapshot, now.snapshot);
    return { ok: true, changed } as const;
  });
}

// ---------- what a change would do to the grades ----------

const SAME = 0.005;
/** Everyone with a grade in the class: no class list is needed to see whose grade would move. */
export function gradedStudents(d: BookData): Student[] {
  const ids = new Set(d.grades.map((g) => g.studentId));
  return [...ids].sort().map((id) => ({ id, name: "", sortKey: id, factsName: "" }));
}

/** The views a change could move: every period not closed for this class, and the whole year. */
export async function openViews(q: Queryable, tenantId: string, courseId: string): Promise<{ period: Awaited<ReturnType<typeof listPeriods>>[number] | null; state: CloseState | null }[]> {
  const [periods, closes, reopened, year] = await Promise.all([
    listPeriods(tenantId, q), listCloses(tenantId, q), openNow(tenantId, courseId, q), closeState(tenantId, courseId, null, q),
  ]);
  const again = new Set(reopened.flatMap((r) => r.periodIds));
  const out: { period: (typeof periods)[number] | null; state: CloseState | null }[] = [{ period: null, state: year }];
  for (const p of periods) {
    if (!closes.has(p.id)) out.push({ period: p, state: year });
    // Open again "with its current settings": its new finals would follow the change.
    else if (again.has(p.id)) out.push({ period: p, state: await closeState(tenantId, courseId, p.id, q) });
  }
  return out;
}

/** How many students would see a different percent or letter. Saved finals never count: they don't move. */
export function studentsMoved(was: BookData, is: BookData, views: Awaited<ReturnType<typeof openViews>>): { changed: number; of: number } {
  const students = gradedStudents(was);
  const moved = new Set<string>();
  for (const { period, state } of views) {
    const useCurrent = !!state?.reopened?.useCurrent;
    const at = (d: BookData) => (state?.closedAt
      ? bookFrom(asClosed(d, state, useCurrent), students, period, {}, { ...state, closedAt: null, own: null })
      : bookFrom(d, students, period, {}, state));
    const a = at(was).rows, b = at(is).rows;
    a.forEach((x, i) => {
      const y = b[i], p = x.grade.percent, r = y.grade.percent;
      if (x.letter !== y.letter || (p === null) !== (r === null) || (p !== null && r !== null && Math.abs(p - r) > SAME)) moved.add(x.student.id);
    });
  }
  return { changed: moved.size, of: students.length };
}

// ---------- choosing a plan ----------

export type PlanPreview = {
  courseId: string; name: string;
  /** Students whose grade would change, of those with one. Null while `choose` still has to be answered. */
  changed: number | null; of: number;
  /** Categories with work that the plan doesn't have: where should their work go? */
  choose: { id: string; name: string; work: number }[];
  /** Categories that stay only because their work counts in a closed period. */
  stays: string[];
  /** Work in no category, which a weighted class doesn't count. */
  uncategorized: number;
  was: Snapshot; becomes: Snapshot;
};
export type PlanResult =
  | { ok: true; applied: boolean; preview: PlanPreview }
  | { ok: false; reason: "missing" | "notAllowed" | "noPlan" };

/**
 * Puts a class on one of the school's plans. Nothing to ask and nobody's
 * grade moves: it is done at once. Otherwise the answer is what would
 * happen, and it is done only when asked again with `confirm`. Choosing the
 * plan the class is already on brings it back inside the plan, keeping the
 * weights the school allows; a new plan starts with its own weights.
 */
export async function choosePlan(who: Who, courseId: string, planId: string, rawPicks: unknown, confirm: boolean): Promise<PlanResult> {
  const db = await getDb();
  return db.tx(async (q): Promise<PlanResult> => {
    await writeLock(q, who.tenantId);
    const policy = await effectivePolicy(who.tenantId, q);
    const c = await readClass(q, who, courseId, policy, true);
    if (!c) return { ok: false, reason: "missing" };
    const plan = policy.plans.find((p) => p.id === planId);
    if (!who.bySchool && !canChange(policy, c).plan) return { ok: false, reason: "notAllowed" };
    if (!plan) return { ok: false, reason: "noPlan" };

    const locked = await settledCheck(q, who.tenantId, courseId);
    const work = await q.query(
      "SELECT id, category_id, due_on::text AS due_on FROM assignments WHERE tenant_id = $1 AND course_id = $2 AND archived = false", [who.tenantId, courseId]);
    const count = (id: string, all = true) => work.filter((w) => String(w.category_id) === id && (all || !locked(w.due_on ? String(w.due_on) : null))).length;
    const used = new Set(c.categories.filter((x) => count(x.id)).map((x) => x.id));
    const picks: Picks = {};
    for (const x of c.categories) {
      const pick = (rawPicks as Record<string, unknown> | null)?.[x.id];
      if (x.closedOnly) picks[x.id] = "keep";
      else if (typeof pick === "string" && plan.categories.some((p) => p.id === pick)) picks[x.id] = pick;
    }
    const fit = fitPlan(policy, plan, c, picks, used, c.planId !== planId);

    // What the class would look like, worked out with the same code as its grades.
    const tempId = (i: number) => `new-${i}`;
    const merged = new Map(fit.merges.map((m) => [m.from, fit.categories[m.into]?.id ?? tempId(m.into)]));
    const stays = fit.merges.map((m) => c.categories.find((x) => x.id === m.from)!)
      .filter((x) => count(x.id) > count(x.id, false)).map((x) => ({ ...x, planCategory: null }));
    const after: PlanLinked[] = [...fit.categories.map((x, i) => ({ ...x, id: x.id ?? tempId(i) })), ...stays]
      .map(({ id, name, weight, dropLowest, planCategory }) => ({ id, name, weight, dropLowest, planCategory }));
    const book = await loadBook(who, courseId, undefined, q);
    const next: BookData = {
      ...book, categories: after, weighted: plan.method === "standards" ? c.weighted : plan.method === "weighted",
      grading: { ...book.grading, mode: plan.method === "standards" ? "standards" : "points" },
      assignments: book.assignments.map((a) => (a.categoryId && merged.has(a.categoryId) && !locked(a.dueOn) ? { ...a, categoryId: merged.get(a.categoryId)! } : a)),
    };
    const { changed, of } = studentsMoved(book, next, await openViews(q, who.tenantId, courseId));
    const preview: PlanPreview = {
      courseId, name: c.name, changed: fit.choose.length ? null : changed, of,
      choose: fit.choose.map((x) => ({ id: x.id, name: x.name, work: count(x.id) })),
      stays: [...stays, ...c.categories.filter((x) => x.closedOnly && fit.categories.some((y) => y.id === x.id && !y.planCategory))].map((x) => x.name),
      uncategorized: plan.method === "weighted" ? work.filter((w) => !w.category_id).length : 0,
      was: c.snapshot,
      becomes: { ...c.snapshot, method: plan.method, plan: { id: plan.id, name: plan.name }, categories: after.map((x) => ({ name: x.name, weight: x.weight, dropLowest: x.dropLowest })) },
    };
    if (fit.choose.length || (changed > 0 && !confirm)) return { ok: true, applied: false, preview };

    const T = [who.tenantId, courseId];
    const ids: string[] = [];
    for (const [i, x] of after.entries()) {
      if (x.id.startsWith("new-")) {
        const [n] = await q.query(
          "INSERT INTO grade_categories (tenant_id, course_id, name, weight, drop_lowest, position, plan_category) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
          [...T, x.name, x.weight, x.dropLowest, i, x.planCategory]);
        ids.push(String(n.id));
      } else {
        await q.query("UPDATE grade_categories SET name = $4, weight = $5, drop_lowest = $6, position = $7, plan_category = $8 WHERE tenant_id = $1 AND course_id = $2 AND id = $3",
          [...T, x.id, x.name, x.weight, x.dropLowest, i, x.planCategory]);
        ids.push(x.id);
      }
    }
    for (const m of fit.merges) {
      const moving = work.filter((w) => String(w.category_id) === m.from && !locked(w.due_on ? String(w.due_on) : null)).map((w) => String(w.id));
      // A new version, so an editor left open can't put the old category back.
      if (moving.length) await q.query("UPDATE assignments SET category_id = $3, version = version + 1 WHERE tenant_id = $1 AND course_id = $2 AND id = ANY($4::uuid[])", [...T, ids[m.into], moving]);
      if (!stays.some((x) => x.id === m.from)) await deleteCategoryIn(q, who, courseId, m.from);
    }
    await q.query("UPDATE courses SET grading = $3, weighted = $4, grading_plan = $5 WHERE tenant_id = $1 AND id = $2",
      [...T, plan.method === "standards" ? "standards" : "points", next.weighted, plan.id]);
    const now = (await readClass(q, who, courseId, policy))!;
    if (JSON.stringify(now.snapshot) !== JSON.stringify(c.snapshot)) await record(q, who, courseId, "plan", c.snapshot, now.snapshot);
    return { ok: true, applied: true, preview: { ...preview, becomes: now.snapshot } };
  });
}

// ---------- the teacher's own choices ----------

/** The method without a plan, where the school leaves it to teachers. The class leaves its plan. */
export function setMethod(who: Who, courseId: string, method: unknown) {
  const m: PlanMethod = method === "standards" || method === "weighted" ? method : "points";
  return change<{ reason: "notAllowed" }>(who, courseId, "method", async (q, c, policy) => {
    if (!canChange(policy, c).method) return { ok: false, reason: "notAllowed" };
    // Standards keep the points method's own setting, so switching back restores it.
    await q.query("UPDATE courses SET grading = $3, weighted = $4, grading_plan = NULL WHERE tenant_id = $1 AND id = $2",
      [who.tenantId, courseId, m === "standards" ? "standards" : "points", m === "standards" ? c.weighted : m === "weighted"]);
    await q.query("UPDATE grade_categories SET plan_category = NULL WHERE tenant_id = $1 AND course_id = $2 AND plan_category IS NOT NULL", [who.tenantId, courseId]);
    return { ok: true };
  });
}

export type CategoriesInput = { edits?: unknown; added?: unknown; removed?: unknown };
/** All of a class's categories in one save, so weights that must add up to 100 can be moved together. */
export function saveCategories(who: Who, courseId: string, input: CategoriesInput) {
  const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 100) as Record<string, unknown>[] : []);
  const edits: CategoryEdit[] = list(input.edits).map((x) => ({
    id: String(x?.id ?? ""),
    ...(x?.name === undefined ? {} : { name: name60(x.name) }),
    ...(x?.weight === undefined ? {} : { weight: cleanWeight(x.weight) }),
    ...(x?.dropLowest === undefined ? {} : { dropLowest: cleanDrop(x.dropLowest) }),
  }));
  const added = list(input.added).slice(0, 30).map((x) => ({ name: name60(x?.name), weight: cleanWeight(x?.weight), dropLowest: cleanDrop(x?.dropLowest) }));
  const removed = new Set((Array.isArray(input.removed) ? input.removed : []).map(String));
  return change<CategoryRefusal>(who, courseId, "categories", async (q, c, policy) => {
    const can = canChange(policy, c);
    const gone = c.categories.filter((x) => removed.has(x.id));
    if (gone.some((x) => !can.own || (can.weights !== "yes" && x.planCategory))) return { ok: false, reason: "notAllowed" };
    const r = editCategories(policy, { ...c, categories: c.categories.filter((x) => !removed.has(x.id)) }, edits, added);
    if (!r.ok) return r;
    // Throws PeriodClosedError (and undoes the rest) while one holds work of a closed period.
    for (const x of gone) await deleteCategoryIn(q, who, courseId, x.id);
    for (const x of r.categories) {
      await q.query("UPDATE grade_categories SET name = $4, weight = $5, drop_lowest = $6, plan_category = $7 WHERE tenant_id = $1 AND course_id = $2 AND id = $3",
        [who.tenantId, courseId, x.id, x.name, x.weight, x.dropLowest, x.planCategory]);
    }
    for (const x of r.added) {
      await q.query(
        `INSERT INTO grade_categories (tenant_id, course_id, name, weight, drop_lowest, position)
         VALUES ($1, $2, $3, $4, $5, (SELECT coalesce(max(position), -1) + 1 FROM grade_categories WHERE tenant_id = $1 AND course_id = $2))`,
        [who.tenantId, courseId, x.name, x.weight, x.dropLowest]);
    }
    return { ok: true };
  });
}

/** The class's letter scale: one of the school's, or (where teachers decide) its own cut-offs. Null = by its grade levels. */
export function setScale(who: Who, courseId: string, input: unknown) {
  return change<{ reason: "notAllowed" | "badScale" }>(who, courseId, "scale", async (q, c, policy) => {
    const can = canChange(policy, c).scale;
    if (can === "no") return { ok: false, reason: "notAllowed" };
    let choice: ScaleChoice | null = null;
    if (input !== null && input !== undefined) {
      const raw = readScaleChoice(input);
      if (!raw) return { ok: false, reason: "badScale" };
      if ("band" in raw) {
        if (!(await schoolScales(who.tenantId, q)).value.bands.some((b) => b.id === raw.band)) return { ok: false, reason: "badScale" };
        choice = { band: raw.band };
      } else {
        if (can !== "yes") return { ok: false, reason: "notAllowed" };
        const own = ownScale(raw.rows);
        if (!own) return { ok: false, reason: "badScale" };
        choice = { rows: own.rows };
      }
    }
    await q.query("UPDATE courses SET scale_choice = $3::jsonb WHERE tenant_id = $1 AND id = $2", [who.tenantId, courseId, choice ? JSON.stringify(choice) : null]);
    return { ok: true };
  });
}

/** The class's own late policy (school-grading.ts checks the limits), recorded. */
export function setLate(who: Who, courseId: string, input: unknown) {
  return change<{ reason: "notAllowed" | "outsideLimits" }>(who, courseId, "late", (q) => setCoursePolicy(who, courseId, input, q));
}

/** The class's own proficiency scale and conversion, recorded. Null = the school's. */
export function setStandards(who: Who, courseId: string, input: unknown) {
  return change<{ reason: "notAllowed" }>(who, courseId, "standards", async (q) =>
    (await saveStandardsSettings(who, courseId, input, q)) === null && input !== null ? { ok: false, reason: "notAllowed" } : { ok: true });
}

/** For the summary sentence: the scale and late policy the class really gets. */
export const classSetup = (ctx: Ctx, courseId: string) => courseSetup(ctx, courseId);
