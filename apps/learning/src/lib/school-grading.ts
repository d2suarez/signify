import { getDb, type Queryable } from "./db";
import { bandFor, normalizeScales, readScales, type GradeBand, type SchoolScales, type ScaleProblem } from "./grade-scale";
import { normalizePolicy, readPolicy, readScaleChoice, resolvePolicy, type Effective, type GradingPolicy, type PolicyProblem, type ScaleChoice } from "./grading-policy";
import {
  normalizeCoursePolicy, normalizePolicies, readPolicies, ruleFor,
  type Applied, type CoursePolicy, type LatePolicies, type WorkKind,
} from "./late-policy";
import { normalizeSchoolWidgets, type SchoolWidgets } from "./widgets";
import { normalizeClosing, type ClosingSettings } from "./closing-rules";
import { todayIn } from "./planner";

/**
 * A school's grade scales and late policies (school admins change them), and
 * what one course gets from them: its band's scale and the late policy for
 * each assignment.
 *
 * School settings are saved like lessons: each save names the version it
 * started from (a stale save is refused, never written over) and the
 * previous value is copied into school_setting_versions first. Restoring an
 * old version is a new save.
 */

type Ctx = { tenantId: string; userId: string };
const UUID = /^[0-9a-f-]{36}$/i;
export type SettingKey = "scales" | "late" | "widgets" | "closing" | "plans";
/** Where the school's grading periods, scales and late policies live. Teachers' and students' courses use "America/New_York" for now. */
export const SCHOOL_TZ = "America/New_York";

export type Setting<T> = { value: T; version: number; updatedBy: string | null; updatedAt: string | null };
export type SettingVersion<T> = { id: string; version: number; value: T; changedBy: string; changedAt: string };

const read = { scales: readScales, late: readPolicies, widgets: normalizeSchoolWidgets, closing: normalizeClosing, plans: readPolicy } as const;
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v));

async function getSetting<K extends SettingKey>(tenantId: string, key: K, q?: Queryable): Promise<Setting<ReturnType<typeof read[K]>>> {
  const db = q ?? await getDb();
  const [r] = await db.query("SELECT * FROM school_settings WHERE tenant_id = $1 AND key = $2", [tenantId, key]);
  return {
    value: read[key](r?.value) as ReturnType<typeof read[K]>,
    version: r ? Number(r.version) : 0,
    updatedBy: r ? String(r.updated_by) : null,
    updatedAt: r ? iso(r.updated_at) : null,
  };
}

export const schoolScales = (tenantId: string, q?: Queryable) => getSetting(tenantId, "scales", q);
export const schoolLate = (tenantId: string, q?: Queryable) => getSetting(tenantId, "late", q);
/** The school's Desk tools policy and defaults (src/lib/widgets.ts). */
export const schoolWidgets = (tenantId: string, q?: Queryable) => getSetting(tenantId, "widgets", q);
/** The grace window after a grading period, and whether periods close by themselves (closing-rules.ts). */
export const schoolClosing = (tenantId: string, q?: Queryable) => getSetting(tenantId, "closing", q);

/** The school's grading plans and who decides what (grading-policy.ts); value null = never set up. */
export const schoolPlans = (tenantId: string, q?: Queryable) => getSetting(tenantId, "plans", q);

/** The policy over a class, top level first. A district's would go before the school's: nothing else needs to know. */
export function policyFrom(school: GradingPolicy | null): Effective {
  return resolvePolicy([{ from: "school", policy: school }]);
}
export async function effectivePolicy(tenantId: string, q?: Queryable): Promise<Effective> {
  return policyFrom((await schoolPlans(tenantId, q)).value);
}

export type SaveResult<T> = { ok: true; setting: Setting<T> } | { ok: false; reason: "stale"; current: Setting<T> } | { ok: false; reason: "bad"; problem: ScaleProblem; band?: number };

/** Runs in the save's own transaction, once the new value is in (the record of which classes it changed). */
export type Also = (t: Queryable, version: number) => Promise<void>;

async function saveSetting<T>(ctx: Ctx, key: SettingKey, value: T, baseVersion: unknown, also?: Also): Promise<SaveResult<T>> {
  const db = await getDb();
  return db.tx(async (t) => {
    const [cur] = await t.query("SELECT * FROM school_settings WHERE tenant_id = $1 AND key = $2 FOR UPDATE", [ctx.tenantId, key]);
    const version = cur ? Number(cur.version) : 0;
    if (Number(baseVersion) !== version) {
      return { ok: false, reason: "stale", current: await getSetting(ctx.tenantId, key, t) as Setting<T> } as const;
    }
    if (cur) {
      await t.query(
        "INSERT INTO school_setting_versions (tenant_id, key, version, value, changed_by, changed_at) VALUES ($1, $2, $3, $4::jsonb, $5, $6)",
        [ctx.tenantId, key, version, typeof cur.value === "string" ? cur.value : JSON.stringify(cur.value), cur.updated_by, cur.updated_at]);
    }
    await t.query(
      `INSERT INTO school_settings (tenant_id, key, value, version, updated_by) VALUES ($1, $2, $3::jsonb, $4, $5)
       ON CONFLICT (tenant_id, key) DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version,
         updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [ctx.tenantId, key, JSON.stringify(value), version + 1, ctx.userId]);
    await also?.(t, version + 1);
    return { ok: true, setting: await getSetting(ctx.tenantId, key, t) as Setting<T> } as const;
  });
}

export async function saveScales(ctx: Ctx, input: unknown, baseVersion: unknown, also?: Also): Promise<SaveResult<SchoolScales>> {
  const r = normalizeScales(input);
  if (!r.ok) return { ok: false, reason: "bad", problem: r.problem, band: r.band };
  return saveSetting(ctx, "scales", r.scales, baseVersion, also);
}

export async function saveLate(ctx: Ctx, input: unknown, baseVersion: unknown, also?: Also): Promise<SaveResult<LatePolicies>> {
  return saveSetting(ctx, "late", normalizePolicies(input), baseVersion, also);
}

export type PlansResult = Exclude<SaveResult<GradingPolicy | null>, { reason: "bad" }> | { ok: false; reason: "badPlan"; problem: PolicyProblem; plan?: number };
/** The school's grading plans. No class changes: each keeps its own settings (class-grading.ts). */
export async function savePlans(ctx: Ctx, input: unknown, baseVersion: unknown, also?: Also): Promise<PlansResult> {
  const r = normalizePolicy(input);
  if (!r.ok) return { ok: false, reason: "badPlan", problem: r.problem, plan: r.plan };
  return await saveSetting<GradingPolicy | null>(ctx, "plans", r.policy, baseVersion, also) as PlansResult;
}

export async function saveWidgets(ctx: Ctx, input: unknown, baseVersion: unknown): Promise<SaveResult<SchoolWidgets>> {
  return saveSetting(ctx, "widgets", normalizeSchoolWidgets(input), baseVersion);
}

/** `changedOn` is always the school's today: a change never closes a period whose window has already passed. */
export async function saveClosing(ctx: Ctx, input: unknown, baseVersion: unknown, today = todayIn(SCHOOL_TZ)): Promise<SaveResult<ClosingSettings>> {
  return saveSetting(ctx, "closing", { ...normalizeClosing(input), changedOn: today }, baseVersion);
}

/** Earlier versions, newest first (the current one is not in this list). */
export async function settingHistory<K extends SettingKey>(tenantId: string, key: K, limit = 30): Promise<SettingVersion<ReturnType<typeof read[K]>>[]> {
  const db = await getDb();
  const rows = await db.query(
    "SELECT * FROM school_setting_versions WHERE tenant_id = $1 AND key = $2 ORDER BY id DESC LIMIT $3", [tenantId, key, limit]);
  return rows.map((r) => ({
    id: String(r.id), version: Number(r.version), value: read[key](r.value) as ReturnType<typeof read[K]>,
    changedBy: String(r.changed_by), changedAt: iso(r.changed_at) as string,
  }));
}

/** What an earlier version held (null when there is no such version). */
export async function versionValue<K extends SettingKey>(tenantId: string, key: K, versionId: string): Promise<ReturnType<typeof read[K]> | null> {
  if (!/^\d{1,18}$/.test(versionId)) return null;
  const db = await getDb();
  const [r] = await db.query("SELECT value FROM school_setting_versions WHERE tenant_id = $1 AND key = $2 AND id = $3", [tenantId, key, versionId]);
  return r ? read[key](r.value) as ReturnType<typeof read[K]> : null;
}

/** Puts an old version back, as a new save (so it can be undone too). */
export async function restoreSetting(ctx: Ctx, key: SettingKey, versionId: string, baseVersion: unknown): Promise<boolean> {
  if (!/^\d+$/.test(versionId)) return false;
  const db = await getDb();
  const [r] = await db.query("SELECT value FROM school_setting_versions WHERE tenant_id = $1 AND key = $2 AND id = $3", [ctx.tenantId, key, versionId]);
  if (!r) return false;
  const res = key === "scales" ? await saveScales(ctx, read.scales(r.value), baseVersion)
    : key === "widgets" ? await saveWidgets(ctx, read.widgets(r.value), baseVersion)
    : key === "closing" ? await saveClosing(ctx, read.closing(r.value), baseVersion)
    : key === "plans" ? await savePlans(ctx, read.plans(r.value), baseVersion)
    : await saveLate(ctx, read.late(r.value), baseVersion);
  return res.ok;
}

// ---------- one course ----------

export type CourseSetup = {
  scales: SchoolScales;
  /** The letter scale. */
  band: GradeBand;
  /** "teacher": picked for this class, where the school allows it. Else the class's grade levels in Signify ID, else the school's first band. */
  bandFrom: "teacher" | "grades" | "first";
  gradeLevels: string[];
  /** The band late rules go by: always the class's grade levels, whatever scale it picks. */
  lateBand: string;
  scaleChoice: ScaleChoice | null;
  late: LatePolicies;
  coursePolicy: CoursePolicy | null;
  policy: Effective;
  /** The late policy for an assignment of this course. */
  ruleFor(work: { category: string | null; kind: WorkKind }): Applied | null;
};

function json<T>(v: unknown): T | null {
  if (v === null || v === undefined) return null;
  return (typeof v === "string" ? JSON.parse(v) : v) as T;
}

/** The school's settings a class's grades depend on, all of them at once. */
export type SchoolRules = { scales: SchoolScales; late: LatePolicies; policy: Effective };
/** What the class's own row adds. */
export type ClassRow = { gradeLevels: string[]; latePolicy: unknown; scaleChoice: unknown };

/** Pure, so a change can be tried out before it is saved (policy-impact.ts). */
export function setupFrom({ scales, late, policy }: SchoolRules, c: ClassRow): CourseSetup {
  // The school owns the scales (Desmond, 2026-11-23): by default the band comes
  // only from its bands and the class's grade levels. A class's own choice
  // counts only while the school lets teachers pick (settings.scale).
  // courses.grade_band (a pick from before) is still never read.
  const { band: byGrades, from } = bandFor(scales, { gradeBand: null, gradeLevels: c.gradeLevels });
  const scaleChoice = readScaleChoice(c.scaleChoice);
  const picked = pickedScale(scales, policy, scaleChoice);
  const own = json<Record<string, unknown>>(c.latePolicy);
  const checked = own ? normalizeCoursePolicy(own, { ...late, teachers: "yes" }) : null;
  const coursePolicy = checked && checked.ok ? checked.policy : null;
  return {
    scales, band: picked ?? byGrades, bandFrom: picked ? "teacher" : from, gradeLevels: c.gradeLevels, lateBand: byGrades.id, scaleChoice,
    late, coursePolicy, policy,
    ruleFor: (work) => ruleFor(late, coursePolicy, { band: byGrades.id, ...work }),
  };
}

/** The scale a class chose, where the school allows that choice now; null = by its grade levels. */
function pickedScale(scales: SchoolScales, policy: Effective, choice: ScaleChoice | null): GradeBand | null {
  const mode = policy.settings.scale.mode;
  if (!choice || mode === "no") return null;
  if ("band" in choice) return scales.bands.find((b) => b.id === choice.band) ?? null;
  return mode === "yes" ? ownScale(choice.rows) : null;
}
/** A class's own cut-offs, checked like a school's; null when they can't be used. */
export function ownScale(rows: unknown): GradeBand | null {
  const r = normalizeScales({ bands: [{ id: "own", name: "Own", grades: [], rows }] });
  return r.ok ? r.scales.bands[0] : null;
}

export async function schoolRules(tenantId: string, q?: Queryable): Promise<SchoolRules> {
  const [scales, late, policy] = await Promise.all([schoolScales(tenantId, q), schoolLate(tenantId, q), effectivePolicy(tenantId, q)]);
  return { scales: scales.value, late: late.value, policy };
}

export const classRow = (r: Record<string, unknown> | undefined): ClassRow => ({
  gradeLevels: (json<unknown[]>(r?.grade_levels) ?? []).map(String), latePolicy: r?.late_policy, scaleChoice: r?.scale_choice,
});

export async function courseSetup(ctx: Ctx, courseId: string, q?: Queryable): Promise<CourseSetup> {
  const db = q ?? await getDb();
  const [[r], rules] = await Promise.all([
    UUID.test(courseId)
      ? db.query("SELECT grade_levels, late_policy, scale_choice FROM courses WHERE tenant_id = $1 AND id = $2", [ctx.tenantId, courseId])
      : Promise.resolve([] as Record<string, unknown>[]),
    schoolRules(ctx.tenantId, q),
  ]);
  return setupFrom(rules, classRow(r));
}

/** The teacher's own late policy, when the school allows it. */
export async function setCoursePolicy(ctx: Ctx, courseId: string, input: unknown, q?: Queryable): Promise<{ ok: true } | { ok: false; reason: "notAllowed" | "outsideLimits" }> {
  const late = (await schoolLate(ctx.tenantId, q)).value;
  const r = normalizeCoursePolicy(input, late);
  if (!r.ok) return r;
  const db = q ?? await getDb();
  await db.query("UPDATE courses SET late_policy = $3::jsonb WHERE tenant_id = $1 AND id = $2",
    [ctx.tenantId, courseId, r.policy ? JSON.stringify(r.policy) : null]);
  return { ok: true };
}
