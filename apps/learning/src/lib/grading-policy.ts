/**
 * Who decides how a class is graded: the school's grading plans, the three
 * modes (late-policy.ts's: school decides, teacher within limits, teacher
 * decides), and what they mean for one class. Pure: the server enforces with
 * it and the browser shows with it.
 *
 * `resolvePolicy` is the ONE place policy is put together, top level first:
 * district (none yet), school, then the class. Everything else asks it.
 *
 * A class keeps its own method, categories and weights. A plan is a start
 * and a set of limits; a class that no longer fits its plan keeps its grades
 * and is listed (`differences`) until somebody changes it.
 *
 * Adding a setting (gradebook plan step 4): a row in SETTINGS, its limits
 * beside `mode` in the stored value, and its check for a class here.
 */

import { MAX_DROP } from "./grade-math";
import type { TeacherChoice } from "./late-policy";

export type Mode = TeacherChoice;
export const MODES: Mode[] = ["no", "within", "yes"];
const STRICT: Record<Mode, number> = { no: 0, within: 1, yes: 2 };

/**
 * The settings whose mode is kept with the plans. `start`: what a school
 * begins with when it sets plans up. `unset`: how it works until it does,
 * exactly as before plans existed. Late work keeps its mode in its own
 * setting (late-policy.ts `teachers`); grading periods are always the school's.
 */
export const SETTINGS = {
  method: { start: "within", unset: "yes" },
  weights: { start: "within", unset: "yes" },
  drop: { start: "within", unset: "yes" },
  scale: { start: "no", unset: "no" },
} as const satisfies Record<string, { start: Mode; unset: Mode }>;
export type PolicySetting = keyof typeof SETTINGS;
export const POLICY_SETTINGS = Object.keys(SETTINGS) as PolicySetting[];

export type PlanMethod = "points" | "weighted" | "standards";
export const PLAN_METHODS: PlanMethod[] = ["weighted", "points", "standards"];

/** `move`: how many points a teacher may go either side of the weight. `drop`: lowest grades left out to start with. */
export type PlanCategory = { id: string; name: string; weight: number; move: number; drop: number };
export type GradingPlan = { id: string; name: string; method: PlanMethod; categories: PlanCategory[]; maxDrop: number };
export type GradingPolicy = { plans: GradingPlan[]; settings: Record<PolicySetting, { mode: Mode }> };

export const PLAN_LIMITS = { plans: 6, categories: 12, name: 60 };

export type PolicyProblem = "noPlans" | "tooManyPlans" | "planName" | "samePlan" | "noCategories" | "tooManyCategories" | "categoryName" | "sameCategory" | "total";

const line = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const round2 = (n: number) => Math.round(n * 100) / 100;
function num(v: unknown, lo: number, hi: number, dflt: number): number {
  const t = String(v ?? "").trim().replace(",", ".");
  const n = Number(t);
  return t !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, round2(n))) : dflt;
}
function idOf(v: unknown, seen: Set<string>, prefix: string): string {
  let id = line(v, 40).replace(/[^\w-]/g, "");
  if (!id || seen.has(id)) id = `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
  seen.add(id);
  return id;
}
/** Weights that add up to 100, allowing for thirds typed as 33.33. */
export const isWhole = (total: number) => Math.abs(total - 100) < 0.05;
export const sumOf = (list: { weight: number }[]) => round2(list.reduce((n, c) => n + c.weight, 0));
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The only way a school's plans come in. Refuses rather than guesses: a
 * wrong weight is a wrong report card. `plan` says which one (0 = first).
 */
export function normalizePolicy(input: unknown): { ok: true; policy: GradingPolicy } | { ok: false; problem: PolicyProblem; plan?: number } {
  const v = (input ?? {}) as Record<string, unknown>;
  const raw = Array.isArray(v.plans) ? v.plans as Record<string, unknown>[] : [];
  if (raw.length > PLAN_LIMITS.plans) return { ok: false, problem: "tooManyPlans" };
  const given = (v.settings ?? {}) as Record<string, { mode?: unknown } | undefined>;
  const settings = Object.fromEntries(POLICY_SETTINGS.map((k) => {
    const mode = given[k]?.mode;
    return [k, { mode: MODES.includes(mode as Mode) ? mode as Mode : SETTINGS[k].start }];
  })) as GradingPolicy["settings"];
  const planIds = new Set<string>();
  const plans: GradingPlan[] = [];
  for (const [i, p] of raw.entries()) {
    const name = line(p?.name, PLAN_LIMITS.name);
    if (!name) return { ok: false, problem: "planName", plan: i };
    if (plans.some((x) => same(x.name, name))) return { ok: false, problem: "samePlan", plan: i };
    const method = PLAN_METHODS.includes(p?.method as PlanMethod) ? p.method as PlanMethod : "points";
    const rows = method !== "standards" && Array.isArray(p?.categories) ? p.categories as Record<string, unknown>[] : [];
    if (rows.length > PLAN_LIMITS.categories) return { ok: false, problem: "tooManyCategories", plan: i };
    if (method === "weighted" && !rows.length) return { ok: false, problem: "noCategories", plan: i };
    const dropOf = (v: unknown) => Math.floor(num(v, 0, MAX_DROP, 0));
    // Never below what the plan itself drops.
    const maxDrop = Math.max(dropOf(p?.maxDrop), ...rows.map((r) => dropOf(r?.drop)));
    const catIds = new Set<string>();
    const categories: PlanCategory[] = [];
    for (const r of rows) {
      const cat = line(r?.name, PLAN_LIMITS.name);
      if (!cat) return { ok: false, problem: "categoryName", plan: i };
      if (categories.some((c) => same(c.name, cat))) return { ok: false, problem: "sameCategory", plan: i };
      categories.push({
        id: idOf(r?.id, catIds, "c"), name: cat,
        weight: method === "weighted" ? num(r?.weight, 0, 100, 0) : 0,
        move: method === "weighted" ? num(r?.move, 0, 100, 0) : 0,
        drop: dropOf(r?.drop),
      });
    }
    if (method === "weighted" && !isWhole(sumOf(categories))) return { ok: false, problem: "total", plan: i };
    plans.push({ id: idOf(p?.id, planIds, "p"), name, method, categories, maxDrop });
  }
  // With nothing to pick from, every class would be stuck as it is.
  if (!plans.length && settings.method.mode !== "yes") return { ok: false, problem: "noPlans" };
  return { ok: true, policy: { plans, settings } };
}

/** A saved policy; null when the school has never set one up (or it can't be read): everything then works as before. */
export function readPolicy(value: unknown): GradingPolicy | null {
  if (!value) return null;
  const r = normalizePolicy(typeof value === "string" ? JSON.parse(value) : value);
  return r.ok ? r.policy : null;
}

// ---------- district, school, class ----------

export type Level = "district" | "school";
export type PolicyLevel = { from: Level; policy: GradingPolicy | null };
/** What holds for a class before its own choices. `from` null = nobody has set it: as before plans. */
export type Effective = { set: boolean; plans: GradingPlan[]; settings: Record<PolicySetting, { mode: Mode; from: Level | null }> };

/**
 * Policy from the top down. A level may be stricter than the one above it,
 * never looser; where a level decides ("no"), the ones below it don't count,
 * and neither do their plans if it decides the method.
 */
export function resolvePolicy(levels: PolicyLevel[]): Effective {
  const set = levels.filter((l): l is { from: Level; policy: GradingPolicy } => !!l.policy);
  const settings = {} as Effective["settings"];
  for (const k of POLICY_SETTINGS) {
    let now: { mode: Mode; from: Level | null } | null = null;
    for (const l of set) {
      const mode = l.policy.settings[k].mode;
      if (!now || STRICT[mode] < STRICT[now.mode]) now = { mode, from: l.from };
    }
    settings[k] = now ?? { mode: SETTINGS[k].unset, from: null };
  }
  const plans: GradingPlan[] = [];
  for (const l of set) {
    for (const p of l.policy.plans) if (!plans.some((x) => x.id === p.id)) plans.push(p);
    if (l.policy.settings.method.mode === "no") break;
  }
  return { set: set.length > 0, plans, settings };
}

/** The plans and modes a school may start from (the names come in its language). */
export function startingPolicy(d: { gpStartWeighted: string; gpStartPoints: string; gpStartStandards: string; gpStartHomework: string; gpStartQuizzes: string; gpStartTests: string }): GradingPolicy {
  const cats = (w: number[]): PlanCategory[] => [d.gpStartHomework, d.gpStartQuizzes, d.gpStartTests]
    .map((name, i) => ({ id: ["homework", "quizzes", "tests"][i], name, weight: w[i] ?? 0, move: w.length ? 10 : 0, drop: 0 }));
  return {
    plans: [
      { id: "weighted", name: d.gpStartWeighted, method: "weighted", categories: cats([20, 30, 50]), maxDrop: 2 },
      { id: "points", name: d.gpStartPoints, method: "points", categories: cats([]), maxDrop: 2 },
      { id: "standards", name: d.gpStartStandards, method: "standards", categories: [], maxDrop: 0 },
    ],
    settings: Object.fromEntries(POLICY_SETTINGS.map((k) => [k, { mode: SETTINGS[k].start }])) as GradingPolicy["settings"],
  };
}

// ---------- one class ----------

export type ClassCategory = { id: string; name: string; weight: number; dropLowest: number; planCategory: string | null;
  /** Holds only work of a closed grading period: it stays, changes nothing from here on, and isn't a difference. */
  closedOnly?: boolean };
export type ClassGrading = { planId: string | null; method: PlanMethod; categories: ClassCategory[] };

export const planOf = (e: Effective, planId: string | null) => (planId ? e.plans.find((p) => p.id === planId) ?? null : null);
export const weightRange = (c: PlanCategory): [number, number] => [Math.max(0, round2(c.weight - c.move)), Math.min(100, round2(c.weight + c.move))];

/** The most lowest grades a category may drop: the plan's, or with no plan the school's most generous plan's. */
export function dropMax(e: Effective, plan: GradingPlan | null): number {
  if (e.settings.drop.mode === "yes") return MAX_DROP;
  if (plan) return plan.maxDrop;
  return e.plans.length ? Math.max(...e.plans.map((p) => p.maxDrop)) : MAX_DROP;
}

/** What the class's teacher may change. The server checks every save against this. */
export type Can = {
  /** Choose one of the school's plans. */
  plan: boolean;
  /** Set the method without a plan. */
  method: boolean;
  weights: Mode;
  /** Add, rename and remove categories of the class's own. */
  own: boolean;
  drop: Mode;
  scale: Mode;
};

export function canChange(e: Effective, c: ClassGrading): Can {
  const plan = planOf(e, c.planId), method = e.settings.method.mode;
  // No plan, where the school wants one: as it is until a plan is chosen.
  const stuck = !plan && method !== "yes";
  const weights: Mode = stuck ? "no" : plan ? e.settings.weights.mode : "yes";
  return {
    plan: e.plans.length > 0 && method !== "no",
    method: method === "yes",
    weights,
    // In a points class a category only groups work, so its own ones change no grade.
    own: weights === "yes" || (weights === "within" && c.method === "points"),
    drop: stuck ? "no" : e.settings.drop.mode,
    scale: e.settings.scale.mode,
  };
}

/** How a class doesn't fit what the school asks for now. Its grades stay as they are until someone changes it. */
export type Difference =
  | { kind: "noPlan" }
  | { kind: "planGone" }
  | { kind: "method"; has: PlanMethod; wants: PlanMethod }
  | { kind: "weight"; name: string; has: number; min: number; max: number }
  | { kind: "total"; has: number }
  | { kind: "missing"; name: string; weight: number }
  | { kind: "extra"; name: string; weight: number }
  | { kind: "drop"; name: string; has: number; min: number; max: number };

export function differences(e: Effective, c: ClassGrading): Difference[] {
  if (!e.set) return [];
  const out: Difference[] = [];
  const plan = planOf(e, c.planId);
  if (!plan) {
    if (c.planId) out.push({ kind: "planGone" });
    else if (e.settings.method.mode !== "yes") out.push({ kind: "noPlan" });
  } else if (plan.method !== c.method) {
    return [{ kind: "method", has: c.method, wants: plan.method }];
  }
  if (c.method === "standards") return out;
  if (plan?.method === "weighted" && e.settings.weights.mode !== "yes") {
    const before = out.length;
    for (const p of plan.categories) {
      const mine = c.categories.find((x) => x.planCategory === p.id);
      if (!mine) { out.push({ kind: "missing", name: p.name, weight: p.weight }); continue; }
      const [min, max] = e.settings.weights.mode === "no" ? [p.weight, p.weight] : weightRange(p);
      if (mine.weight < min || mine.weight > max) out.push({ kind: "weight", name: mine.name, has: mine.weight, min, max });
    }
    for (const x of c.categories) if (!x.closedOnly && !plan.categories.some((p) => p.id === x.planCategory)) out.push({ kind: "extra", name: x.name, weight: x.weight });
    const total = sumOf(c.categories.filter((x) => plan.categories.some((p) => p.id === x.planCategory)));
    if (out.length === before && !isWhole(total)) out.push({ kind: "total", has: total });
  }
  if (e.settings.drop.mode !== "yes") {
    for (const x of c.categories) {
      if (x.closedOnly) continue;
      const p = plan?.categories.find((y) => y.id === x.planCategory);
      const [min, max] = e.settings.drop.mode === "no" && p ? [p.drop, p.drop] : [0, dropMax(e, plan)];
      if (x.dropLowest < min || x.dropLowest > max) out.push({ kind: "drop", name: x.name, has: x.dropLowest, min, max });
    }
  }
  return out;
}

// ---------- saving a class's categories ----------

/** undefined = not sent: stays as it is. */
export type CategoryEdit = { id: string; name?: string; weight?: number; dropLowest?: number };
export type CategoryRefusal =
  | { reason: "notAllowed" }
  | { reason: "categoryName" | "sameCategory" }
  | { reason: "weight"; name: string; min: number; max: number }
  | { reason: "total"; has: number }
  | { reason: "drop"; name: string; min: number; max: number };

/** The class's categories after a save, or why it is refused. `added`: new ones of the class's own. */
export function editCategories(
  e: Effective, c: ClassGrading, edits: CategoryEdit[], added: { name: string; weight: number; dropLowest: number }[],
): { ok: true; categories: ClassCategory[]; added: { name: string; weight: number; dropLowest: number }[] } | ({ ok: false } & CategoryRefusal) {
  const can = canChange(e, c), plan = planOf(e, c.planId), max = dropMax(e, plan);
  if (added.length && !can.own) return { ok: false, reason: "notAllowed" };
  const categories: ClassCategory[] = [];
  for (const cur of c.categories) {
    const x = edits.find((y) => y.id === cur.id);
    const p = plan?.categories.find((y) => y.id === cur.planCategory) ?? null;
    const next = { ...cur, name: x?.name ?? cur.name, weight: x?.weight ?? cur.weight, dropLowest: x?.dropLowest ?? cur.dropLowest };
    if (!next.name) return { ok: false, reason: "categoryName" };
    if (next.name !== cur.name && !(can.own && (can.weights === "yes" || !p))) return { ok: false, reason: "notAllowed" };
    if (next.weight !== cur.weight && (can.weights === "no" || (can.weights === "within" && !p && c.method === "weighted"))) return { ok: false, reason: "notAllowed" };
    if (next.dropLowest !== cur.dropLowest && can.drop === "no") return { ok: false, reason: "notAllowed" };
    if (can.weights === "within" && c.method === "weighted" && p) {
      const [lo, hi] = weightRange(p);
      if (next.weight < lo || next.weight > hi) return { ok: false, reason: "weight", name: next.name, min: lo, max: hi };
    }
    if (can.drop === "within" && next.dropLowest > max) return { ok: false, reason: "drop", name: next.name, min: 0, max };
    // Renamed freely, it is the class's own now.
    categories.push({ ...next, planCategory: p && !same(next.name, p.name) && next.name !== cur.name ? null : next.planCategory });
  }
  for (const x of categories) {
    const renamed = c.categories.find((y) => y.id === x.id)!.name !== x.name;
    if (renamed && categories.some((y) => y.id !== x.id && same(y.name, x.name))) return { ok: false, reason: "sameCategory" };
  }
  for (const [i, a] of added.entries()) {
    if (!a.name) return { ok: false, reason: "categoryName" };
    if (categories.some((y) => same(y.name, a.name)) || added.slice(0, i).some((y) => same(y.name, a.name))) return { ok: false, reason: "sameCategory" };
    if (can.drop === "no" && a.dropLowest > 0) return { ok: false, reason: "notAllowed" };
    if (can.drop === "within" && a.dropLowest > max) return { ok: false, reason: "drop", name: a.name, min: 0, max };
  }
  if (can.weights === "within" && plan && c.method === "weighted") {
    // Weights are scaled to 100 when a grade is worked out, so a range only holds when they add up to it.
    const total = sumOf(categories.filter((x) => plan.categories.some((p) => p.id === x.planCategory)));
    if (!isWhole(total)) return { ok: false, reason: "total", has: total };
  }
  return { ok: true, categories, added };
}

// ---------- putting a class on a plan ----------

/** Where the work in a category the plan doesn't have goes: a plan category's id, or "keep". */
export type Picks = Record<string, string>;
export type PlanFit = {
  method: PlanMethod;
  /** The class's categories after, in the plan's order; id null = added. */
  categories: (Omit<ClassCategory, "id"> & { id: string | null })[];
  /** Categories whose work moves into another: they go, unless work in a closed period holds them. */
  merges: { from: string; into: number }[];
  /** Categories the plan doesn't have, with work in them and nowhere to put it yet. */
  choose: ClassCategory[];
};

/**
 * What following a plan makes of a class's categories. They are matched by
 * the plan's own link, then by name, then by the teacher's picks; a matched
 * one is kept (same id, so closed periods are untouched) and takes the
 * plan's name. `fresh` = chosen now: the plan's weights. Otherwise the
 * class's weights stay where the school allows them. `used` = categories
 * holding work; an unused one the plan doesn't have is dropped.
 */
export function fitPlan(e: Effective, plan: GradingPlan, c: ClassGrading, picks: Picks, used: Set<string>, fresh: boolean): PlanFit {
  if (plan.method === "standards") return { method: "standards", categories: c.categories, merges: [], choose: [] };
  const weights = e.settings.weights.mode, drop = e.settings.drop.mode;
  const taken = new Map<string, string>();
  for (const p of plan.categories) {
    const free = c.categories.filter((x) => !taken.has(x.id));
    const mine = (!fresh ? free.find((x) => x.planCategory === p.id) : undefined)
      ?? free.find((x) => same(x.name, p.name)) ?? free.find((x) => picks[x.id] === p.id);
    if (mine) taken.set(mine.id, p.id);
  }
  const categories: PlanFit["categories"] = plan.categories.map((p) => {
    const mine = c.categories.find((x) => taken.get(x.id) === p.id);
    const [lo, hi] = weightRange(p);
    const weight = plan.method === "points" ? mine?.weight ?? 0
      : !mine || fresh || weights === "no" ? p.weight : weights === "yes" ? mine.weight : Math.min(hi, Math.max(lo, mine.weight));
    const dropLowest = !mine || drop === "no" ? p.drop : drop === "yes" ? mine.dropLowest : Math.min(plan.maxDrop, mine.dropLowest);
    return { id: mine?.id ?? null, name: !mine || fresh || weights !== "yes" ? p.name : mine.name, weight, dropLowest, planCategory: p.id };
  });
  // Moved into range one by one they may not add up any more: then the plan's own weights.
  if (plan.method === "weighted" && weights !== "yes" && !isWhole(sumOf(categories))) categories.forEach((x, i) => { x.weight = plan.categories[i].weight; });
  const merges: PlanFit["merges"] = [], choose: ClassCategory[] = [];
  for (const x of c.categories) {
    if (taken.has(x.id)) continue;
    const into = plan.categories.findIndex((p) => p.id === picks[x.id]);
    if (into >= 0) { merges.push({ from: x.id, into }); continue; }
    const keep = plan.method === "points" || weights === "yes" || picks[x.id] === "keep";
    if (!keep && !used.has(x.id)) { merges.push({ from: x.id, into: 0 }); continue; }
    if (!keep) choose.push(x);
    categories.push({ ...x, dropLowest: drop === "within" ? Math.min(plan.maxDrop, x.dropLowest) : x.dropLowest, planCategory: null });
  }
  return { method: plan.method, categories, merges, choose };
}

// ---------- the class's own letter scale ----------

export type ScaleChoice = { band: string } | { rows: unknown };
export function readScaleChoice(v: unknown): ScaleChoice | null {
  const o = (typeof v === "string" ? JSON.parse(v) : v) as Record<string, unknown> | null;
  if (!o || typeof o !== "object") return null;
  if (typeof o.band === "string") return { band: o.band };
  return Array.isArray(o.rows) ? { rows: o.rows } : null;
}
