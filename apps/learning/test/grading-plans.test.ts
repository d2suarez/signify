import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { openPglite, migrate, useDb, type Db } from "../src/lib/db";
import {
  canChange, differences, editCategories, fitPlan, normalizePolicy, readPolicy, resolvePolicy, startingPolicy, weightRange,
  type ClassGrading, type Effective, type GradingPolicy, type Mode,
} from "../src/lib/grading-policy";
import { choosePlan, classChanges, classGrading, saveCategories, setLate, setMethod, setScale, type Who } from "../src/lib/class-grading";
import { classesOnPlans, impactOf, recordImpact } from "../src/lib/policy-impact";
import { courseSetup, effectivePolicy, policyFrom, saveLate, savePlans, saveScales, schoolLate, schoolPlans, schoolScales, settingHistory, versionValue } from "../src/lib/school-grading";
import { DEFAULT_SCALES } from "../src/lib/grade-scale";
import { listAssignments, saveAssignment } from "../src/lib/assignments";
import { listCategories } from "../src/lib/grades";
import { buildGradebook } from "../src/lib/gradebook";
import { finalsOf } from "../src/lib/finals-store";
import { closeAgain, reopenClass } from "../src/lib/closing";
import { copyContent } from "../src/lib/sections";
import { differenceText, shapeText, summaryText } from "../src/lib/grading-words";
import { dict } from "../src/lib/i18n";
import { gradesText, plansFixture, STUDENTS } from "./fixtures/plans-fixture";

/** Grading plans and who decides (gradebook plan step 3, migration 054). */

let db: Db;
before(async () => {
  db = await openPglite("memory://");
  await migrate(db, path.join(__dirname, "..", "migrations"));
  useDb(db);
});
after(() => db.close());

const GOLDEN = fs.readFileSync(path.join(__dirname, "fixtures", "plans-golden.txt"), "utf8").trim();
const words = { gpStartWeighted: "Weighted", gpStartPoints: "Total points", gpStartStandards: "Standards", gpStartHomework: "Homework", gpStartQuizzes: "Quizzes", gpStartTests: "Tests" };
const START = startingPolicy(words);
const modes = (m: Partial<Record<keyof GradingPolicy["settings"], Mode>>, plans = START.plans): GradingPolicy => ({
  plans, settings: { ...START.settings, ...Object.fromEntries(Object.entries(m).map(([k, mode]) => [k, { mode }])) },
});

let n = 0;
async function school(policy?: GradingPolicy) {
  const f = await plansFixture(`plans-${++n}`);
  const teacher: Who = { tenantId: f.T.tenantId, userId: "teacher-1", name: "Sam Teacher" };
  const office: Who = { tenantId: f.T.tenantId, userId: "registrar-1", name: "Reg Istrar", bySchool: true };
  if (policy) assert.ok((await savePlans(office, policy, 0)).ok);
  return { ...f, teacher, office };
}
const homework = async (f: { T: { tenantId: string; userId: string }; weighted: { id: string } }) => (await listCategories(f.T, f.weighted.id)).find((c) => c.name.toLowerCase() === "homework")!;

// ---------- nothing moves by itself ----------

test("plans: points, weighted and standards classes keep the exact grades they had before plans existed", async () => {
  const f = await school();
  assert.equal(await gradesText(f), GOLDEN, "with nothing set up");
  const before = await db.query("SELECT weighted, grading, grading_plan, scale_choice, late_policy FROM courses WHERE tenant_id = $1 ORDER BY name", [f.T.tenantId]);
  // Every mode, loosest to strictest: setting a policy up never reaches a class.
  for (const [i, m] of (["yes", "within", "no"] as Mode[]).entries()) {
    assert.ok((await savePlans(f.office, modes({ method: m, weights: m, drop: m, scale: m }), i)).ok);
    assert.equal(await gradesText(f), GOLDEN, `school sets everything to "${m}"`);
  }
  assert.deepEqual(await db.query("SELECT weighted, grading, grading_plan, scale_choice, late_policy FROM courses WHERE tenant_id = $1 ORDER BY name", [f.T.tenantId]), before);
  assert.deepEqual(await classChanges(f.T, f.weighted.id), []);
});

test("plans: a school that never set any has no limits and no differences; a teacher changes what they could before", async () => {
  const f = await school();
  const g = (await classGrading(f.T, f.weighted.id))!;
  assert.deepEqual([g.policy.set, g.differences, g.planId, g.method], [false, [], null, "weighted"]);
  assert.deepEqual(canChange(g.policy, g), { plan: false, method: true, weights: "yes", own: true, drop: "yes", scale: "no" });
  assert.deepEqual(await setMethod(f.teacher, f.weighted.id, "points"), { ok: true, changed: true });
  assert.deepEqual(await setMethod(f.teacher, f.weighted.id, "weighted"), { ok: true, changed: true });
  assert.equal(await gradesText(f), GOLDEN, "there and back");
});

test("plans: a closed quarter's finals don't move when the class changes plan, and neither does its work", async () => {
  const f = await school(modes({}));
  const finals = JSON.stringify([...await finalsOf(f.T.tenantId, f.weighted.id, f.q1.id)]);
  const q1Lines = (t: string) => t.split("\n").filter((l) => l.includes("Quarter 1"));
  const was = await listAssignments(f.T, f.weighted.id, {});
  const r = await choosePlan(f.teacher, f.weighted.id, "weighted", { [f.essay.id]: "tests" }, true);
  assert.ok(r.ok && r.applied);
  assert.deepEqual(q1Lines(await gradesText(f)), q1Lines(GOLDEN));
  assert.equal(JSON.stringify([...await finalsOf(f.T.tenantId, f.weighted.id, f.q1.id)]), finals);
  const is = await listAssignments(f.T, f.weighted.id, {});
  for (const a of was.filter((x) => x.dueOn === "2026-09-14")) assert.equal(is.find((x) => x.id === a.id)!.categoryId, a.categoryId, a.title);
});

test("plans: a class opened again with the settings it was closed with gets the same finals when closed again after a plan change", async () => {
  const f = await school(modes({}));
  const admin = { tenantId: f.T.tenantId, id: "admin-1", name: "Pat Admin", admin: true };
  const percents = async () => [...await finalsOf(f.T.tenantId, f.weighted.id, f.q1.id)].map(([id, x]) => [id, x.percent, x.letter]);
  const before = await percents();
  const opened = await reopenClass(admin, f.weighted.id, f.q1.id, { reason: "A late paper", days: 3 });
  assert.ok(opened.ok, JSON.stringify(opened));
  const r = await choosePlan(f.teacher, f.weighted.id, "weighted", { [f.essay.id]: "homework" }, true);
  assert.ok(r.ok && r.applied);
  assert.ok(await closeAgain(admin, f.weighted.id, f.q1.id));
  assert.deepEqual(await percents(), before);
});

// ---------- the rules ----------

test("policy: cleaned and refused, never guessed", () => {
  assert.ok(normalizePolicy(START).ok);
  assert.deepEqual(readPolicy(JSON.stringify(START)), START, "the starting set saves as it is shown");
  assert.equal(readPolicy(null), null);
  const plan = START.plans[0];
  const bad = (over: object, settings = START.settings) => normalizePolicy({ plans: [{ ...plan, ...over }], settings });
  const cat = plan.categories[0];
  assert.deepEqual(bad({ name: " " }), { ok: false, problem: "planName", plan: 0 });
  assert.deepEqual(bad({ categories: [] }), { ok: false, problem: "noCategories", plan: 0 });
  assert.deepEqual(bad({ categories: [{ ...cat, weight: 90 }] }), { ok: false, problem: "total", plan: 0 });
  assert.deepEqual(bad({ categories: [{ ...cat, weight: 50 }, { ...cat, id: "x", name: "homework", weight: 50 }] }), { ok: false, problem: "sameCategory", plan: 0 });
  assert.deepEqual(bad({ categories: [{ ...cat, name: "", weight: 100 }] }), { ok: false, problem: "categoryName", plan: 0 });
  assert.deepEqual(normalizePolicy({ plans: [plan, { ...plan, id: "b" }] }), { ok: false, problem: "samePlan", plan: 1 });
  assert.deepEqual(normalizePolicy({ plans: Array.from({ length: 7 }, (_, i) => ({ ...plan, id: `${i}`, name: `P${i}` })) }), { ok: false, problem: "tooManyPlans" });
  assert.deepEqual(normalizePolicy({ plans: [], settings: {} }), { ok: false, problem: "noPlans" });
  assert.ok(normalizePolicy({ plans: [], settings: { method: { mode: "yes" } } }).ok);
  const thirds = normalizePolicy({ plans: [{ ...plan, categories: ["a", "b", "c"].map((name) => ({ name, weight: 33.33 })) }] });
  assert.ok(thirds.ok, "thirds");
});

test("policy: a school may be stricter than its district, never looser; where the district decides, its plans are the only ones", () => {
  const district = modes({ method: "within", weights: "no", scale: "yes" }, [START.plans[1]]), own = modes({ method: "yes", weights: "yes", scale: "within" }, [START.plans[0]]);
  const e = resolvePolicy([{ from: "district", policy: district }, { from: "school", policy: own }]);
  assert.deepEqual([e.settings.method, e.settings.weights, e.settings.scale], [{ mode: "within", from: "district" }, { mode: "no", from: "district" }, { mode: "within", from: "school" }]);
  assert.deepEqual(e.plans.map((p) => p.id), ["points", "weighted"]);
  const only = resolvePolicy([{ from: "district", policy: modes({ method: "no" }, [START.plans[1]]) }, { from: "school", policy: own }]);
  assert.deepEqual(only.plans.map((p) => p.id), ["points"]);
  assert.deepEqual(resolvePolicy([{ from: "district", policy: null }, { from: "school", policy: null }]).set, false);
});

const onPlan = (over: Partial<ClassGrading> = {}, w = [20, 30, 50]): ClassGrading => ({
  planId: "weighted", method: "weighted",
  categories: START.plans[0].categories.map((c, i) => ({ id: `c${i}`, name: c.name, weight: w[i], dropLowest: 0, planCategory: c.id })), ...over,
});

test("rules: a teacher moves weights inside the school's range, adding up to 100, and nothing else", () => {
  const e = policyFrom(START), c = onPlan();
  assert.deepEqual(weightRange(START.plans[0].categories[0]), [10, 30]);
  assert.deepEqual(canChange(e, c), { plan: true, method: false, weights: "within", own: false, drop: "within", scale: "no" });
  const w = (list: number[], cls = c) => editCategories(e, cls, list.map((weight, i) => ({ id: `c${i}`, weight })), []);
  assert.ok(w([30, 30, 40]).ok);
  assert.deepEqual(w([31, 29, 40]), { ok: false, reason: "weight", name: "Homework", min: 10, max: 30 });
  assert.deepEqual(w([30, 30, 50]), { ok: false, reason: "total", has: 110 });
  assert.deepEqual(editCategories(e, c, [{ id: "c0", name: "HW" }], []), { ok: false, reason: "notAllowed" });
  assert.deepEqual(editCategories(e, c, [], [{ name: "Labs", weight: 0, dropLowest: 0 }]), { ok: false, reason: "notAllowed" });
  assert.ok(editCategories(e, c, [{ id: "c0", dropLowest: 2 }], []).ok);
  assert.deepEqual(editCategories(e, c, [{ id: "c0", dropLowest: 3 }], []), { ok: false, reason: "drop", name: "Homework", min: 0, max: 2 });
  const strict = policyFrom(modes({ weights: "no", drop: "no" }));
  assert.deepEqual(editCategories(strict, c, [{ id: "c0", weight: 21 }], []), { ok: false, reason: "notAllowed" });
  assert.deepEqual(editCategories(strict, c, [{ id: "c0", dropLowest: 1 }], []), { ok: false, reason: "notAllowed" });
  // No plan yet, where the school wants one: as it is until a plan is chosen.
  assert.deepEqual(canChange(e, onPlan({ planId: null })), { plan: true, method: false, weights: "no", own: false, drop: "no", scale: "no" });
  // A points class may keep its own categories: they change no grade.
  assert.equal(canChange(e, onPlan({ planId: "points", method: "points" })).own, true);
});

test("rules: what doesn't fit is named, one by one", () => {
  const e = policyFrom(START);
  assert.deepEqual(differences(e, onPlan()), []);
  assert.deepEqual(differences(e, onPlan({}, [5, 45, 50])), [
    { kind: "weight", name: "Homework", has: 5, min: 10, max: 30 }, { kind: "weight", name: "Quizzes", has: 45, min: 20, max: 40 }]);
  assert.deepEqual(differences(e, onPlan({}, [20, 30, 45])), [{ kind: "total", has: 95 }]);
  assert.deepEqual(differences(e, onPlan({ planId: null })), [{ kind: "noPlan" }]);
  assert.deepEqual(differences(e, onPlan({ planId: "gone" })), [{ kind: "planGone" }]);
  assert.deepEqual(differences(e, onPlan({ method: "points" })), [{ kind: "method", has: "points", wants: "weighted" }]);
  const extra = onPlan();
  extra.categories = [...extra.categories.slice(1), { id: "x", name: "Labs", weight: 20, dropLowest: 4, planCategory: null }];
  assert.deepEqual(differences(e, extra), [
    { kind: "missing", name: "Homework", weight: 20 }, { kind: "extra", name: "Labs", weight: 20 }, { kind: "drop", name: "Labs", has: 4, min: 0, max: 2 }]);
  extra.categories[2].closedOnly = true;
  assert.deepEqual(differences(e, extra), [{ kind: "missing", name: "Homework", weight: 20 }], "one that only holds a closed period's work is left alone");
});

test("rules: matching a class to a plan goes by name, and asks where other work goes", () => {
  const e: Effective = policyFrom(START), plan = START.plans[0];
  const c: ClassGrading = { planId: null, method: "weighted", categories: [
    { id: "a", name: "homework", weight: 40, dropLowest: 5, planCategory: null }, { id: "b", name: "Essays", weight: 60, dropLowest: 0, planCategory: null },
    { id: "z", name: "Never used", weight: 0, dropLowest: 0, planCategory: null }] };
  const ask = fitPlan(e, plan, c, {}, new Set(["a", "b"]), true);
  assert.deepEqual(ask.choose.map((x) => x.name), ["Essays"]);
  const fit = fitPlan(e, plan, c, { b: "tests" }, new Set(["a", "b"]), true);
  assert.deepEqual(fit.choose, []);
  assert.deepEqual(fit.categories.map((x) => [x.id, x.name, x.weight, x.dropLowest]), [["a", "Homework", 20, 2], [null, "Quizzes", 30, 0], ["b", "Tests", 50, 0]]);
  // Two into one: the second is merged.
  assert.deepEqual(fitPlan(e, plan, c, { b: "homework" }, new Set(["a", "b"]), true).merges.find((m) => m.from === "b"), { from: "b", into: 0 });
});

// ---------- one class, saved ----------

test("class: the preview says whose grades move and changes nothing; confirming does exactly that", async () => {
  const f = await school(modes({}));
  const text = await gradesText(f);
  const ask = await choosePlan(f.teacher, f.weighted.id, "weighted", null, true);
  assert.ok(ask.ok && !ask.applied);
  assert.deepEqual(ask.preview.choose.map((x) => [x.name, x.work]), [["Essays", 2]]);
  assert.equal(ask.preview.changed, null);
  assert.equal(ask.preview.uncategorized, 1, "work in no category is pointed out");
  const picks = { [f.essay.id]: "tests" };
  const look = await choosePlan(f.teacher, f.weighted.id, "weighted", picks, false);
  assert.ok(look.ok && !look.applied && look.preview.changed! > 0 && look.preview.of === 3, JSON.stringify(look));
  assert.equal(await gradesText(f), text, "nothing saved yet");
  const q2 = async () => (await buildGradebook(f.T, f.weighted.id, STUDENTS, f.q2)).rows.map((r) => r.grade.percent!.toFixed(4));
  const before = await q2();
  const done = await choosePlan(f.teacher, f.weighted.id, "weighted", picks, true);
  assert.ok(done.ok && done.applied);
  assert.notDeepEqual(await q2(), before);
  const g = (await classGrading(f.T, f.weighted.id))!;
  assert.deepEqual([g.planId, g.method, g.differences], ["weighted", "weighted", []]);
  assert.deepEqual(g.categories.map((c) => [c.name, c.weight]), [["Homework", 20], ["Quizzes", 30], ["Tests", 50]]);
  // Again: nothing to change, so nothing is asked and nothing is recorded.
  const again = await choosePlan(f.teacher, f.weighted.id, "weighted", null, false);
  assert.ok(again.ok && again.applied);
  const log = await classChanges(f.T, f.weighted.id);
  assert.equal(log.length, 1);
  assert.ok(log[0].what === "plan" && log[0].by === "Sam Teacher" && !log[0].bySchool);
  assert.deepEqual([log[0].was.plan, log[0].was.categories.map((c) => c.weight), log[0].became.plan], [null, [25, 25, 60], { id: "weighted", name: "Weighted" }]);
});

test("class: a plan that moves nobody's grade is chosen in one go, and a points class can take it without losing work", async () => {
  const f = await school(modes({}));
  const r = await choosePlan(f.teacher, f.points.id, "points", null, false);
  assert.ok(r.ok && r.applied && r.preview.changed === 0, JSON.stringify(r));
  assert.equal(await gradesText(f), GOLDEN);
  assert.deepEqual((await listCategories(f.T, f.points.id)).map((c) => c.name), ["Homework", "Quizzes", "Tests", "Labs"]);
});

test("class: merging moves open work only; an editor left open can't put the old category back", async () => {
  const f = await school(modes({}));
  const open = (await listAssignments(f.T, f.weighted.id, {})).find((a) => a.title === "W6")!;
  const r = await choosePlan(f.teacher, f.weighted.id, "weighted", { [f.essay.id]: "homework" }, true);
  assert.ok(r.ok && r.applied);
  assert.deepEqual(r.preview.stays, ["Essays"], "it still holds the closed quarter's work");
  const hw = await homework(f), all = await listAssignments(f.T, f.weighted.id, {});
  assert.equal(all.find((a) => a.title === "W6")!.categoryId, hw.id);
  assert.equal(all.find((a) => a.title === "W2")!.categoryId, f.essay.id);
  const late = await saveAssignment(f.T, open.id, { baseVersion: open.version, categoryId: f.essay.id });
  assert.ok(!late.ok, "stale");
  assert.deepEqual((await classGrading(f.T, f.weighted.id))!.differences, []);
});

test("class: every limit is checked on the server, and a refusal changes nothing", async () => {
  const f = await school(modes({}));
  assert.ok((await choosePlan(f.teacher, f.weighted.id, "weighted", { [f.essay.id]: "tests" }, true)).ok);
  const snap = async () => JSON.stringify((await classGrading(f.T, f.weighted.id))!.snapshot);
  const was = await snap(), cats = await listCategories(f.T, f.weighted.id);
  const w = (list: number[]) => ({ edits: cats.map((c, i) => ({ id: c.id, weight: list[i] })) });
  assert.deepEqual(await saveCategories(f.teacher, f.weighted.id, w([35, 25, 40])), { ok: false, reason: "weight", name: "Homework", min: 10, max: 30 });
  assert.deepEqual(await saveCategories(f.teacher, f.weighted.id, w([30, 30, 50])), { ok: false, reason: "total", has: 110 });
  assert.deepEqual(await saveCategories(f.teacher, f.weighted.id, { removed: [cats[0].id] }), { ok: false, reason: "notAllowed" });
  assert.deepEqual(await saveCategories(f.teacher, f.weighted.id, { added: [{ name: "Bonus", weight: 10 }] }), { ok: false, reason: "notAllowed" });
  assert.deepEqual(await setMethod(f.teacher, f.weighted.id, "points"), { ok: false, reason: "notAllowed" });
  assert.deepEqual(await setScale(f.teacher, f.weighted.id, { band: "3-8" }), { ok: false, reason: "notAllowed" });
  assert.deepEqual(await choosePlan(f.teacher, f.weighted.id, "nope", null, true), { ok: false, reason: "noPlan" });
  assert.deepEqual(await saveCategories({ ...f.teacher, tenantId: "other-school" }, f.weighted.id, w([20, 30, 50])), { ok: false, reason: "missing" });
  assert.equal(await snap(), was);
  assert.deepEqual(await saveCategories(f.teacher, f.weighted.id, w([30, 30, 40])), { ok: true, changed: true });
  assert.deepEqual((await listCategories(f.T, f.weighted.id)).map((c) => c.weight), [30, 30, 40]);

  // The school decides the plan: the teacher can't, the school can.
  assert.ok((await savePlans(f.office, modes({ method: "no" }), 1)).ok);
  assert.deepEqual(await choosePlan(f.teacher, f.points.id, "points", null, true), { ok: false, reason: "notAllowed" });
  assert.ok((await choosePlan(f.office, f.points.id, "points", null, true)).ok);
  assert.ok((await classChanges(f.T, f.points.id))[0].bySchool);
});

test("class: a teacher's own weights are kept when the class is brought back inside a changed plan", async () => {
  const f = await school(modes({}));
  assert.ok((await choosePlan(f.teacher, f.weighted.id, "weighted", { [f.essay.id]: "tests" }, true)).ok);
  const cats = await listCategories(f.T, f.weighted.id);
  assert.ok((await saveCategories(f.teacher, f.weighted.id, { edits: [{ id: cats[0].id, weight: 25 }, { id: cats[1].id, weight: 30 }, { id: cats[2].id, weight: 45 }] })).ok);
  const plans = structuredClone(START.plans);
  plans[0].categories.push({ id: "labs", name: "Labs", weight: 0, move: 0, drop: 0 });
  assert.ok((await savePlans(f.office, modes({}, plans), 1)).ok);
  assert.deepEqual((await classGrading(f.T, f.weighted.id))!.differences, [{ kind: "missing", name: "Labs", weight: 0 }]);
  const r = await choosePlan(f.teacher, f.weighted.id, "weighted", null, false);
  assert.ok(r.ok && r.applied, "no grade moves, so it isn't asked");
  assert.deepEqual((await listCategories(f.T, f.weighted.id)).map((c) => [c.name, c.weight]), [["Homework", 25], ["Quizzes", 30], ["Tests", 45], ["Labs", 0]]);
});

// ---------- scale and late work ----------

test("scale: the class's pick counts only while the school allows it, and late rules still go by its grade levels", async () => {
  const f = await school(modes({ scale: "within" }));
  assert.ok((await saveLate(f.office, { teachers: "yes", rules: [{ id: "hs", kind: "flat", percent: 7, bands: ["9-12"] }] }, 1)).ok);
  assert.deepEqual(await setScale(f.teacher, f.weighted.id, { band: "nope" }), { ok: false, reason: "badScale" });
  assert.deepEqual(await setScale(f.teacher, f.weighted.id, { rows: [{ letter: "P", min: 60 }, { letter: "F", min: 0 }] }), { ok: false, reason: "notAllowed" });
  assert.deepEqual(await setScale(f.teacher, f.weighted.id, { band: "3-8" }), { ok: true, changed: true });
  let s = await courseSetup(f.T, f.weighted.id);
  assert.deepEqual([s.band.id, s.bandFrom, s.lateBand, s.ruleFor({ category: null, kind: "offline" })?.percent], ["3-8", "teacher", "9-12", 7]);
  assert.ok((await savePlans(f.office, modes({ scale: "yes" }), 1)).ok);
  assert.ok((await setScale(f.teacher, f.weighted.id, { rows: [{ letter: "P", min: 60 }, { letter: "F", min: 0 }] })).ok);
  s = await courseSetup(f.T, f.weighted.id);
  assert.deepEqual(s.band.rows.map((r) => r.letter), ["P", "F"]);
  assert.ok((await savePlans(f.office, modes({ scale: "no" }), 2)).ok);
  assert.equal((await courseSetup(f.T, f.weighted.id)).band.id, "9-12");
});

test("late: a class's own policy is still held to the school's limits, and recorded", async () => {
  const f = await school();
  assert.ok((await saveLate(f.office, { teachers: "within", limits: { minPercent: 5, maxPercent: 10, maxCap: 50 }, rules: [] }, 1)).ok);
  assert.deepEqual(await setLate(f.teacher, f.weighted.id, { kind: "flat", percent: 20 }), { ok: false, reason: "outsideLimits" });
  assert.deepEqual(await setLate(f.teacher, f.weighted.id, { kind: "flat", percent: 10 }), { ok: true, changed: true });
  const [c] = await classChanges(f.T, f.weighted.id);
  assert.ok(c.what === "late" && c.was.late === null);
  assert.deepEqual(c.became.late, { kind: "flat", percent: 10, max: 0 });
});

// ---------- before the school saves ----------

test("before saving: plans list the classes that would stop fitting; scales and late rules list whose grades would move", async () => {
  const f = await school(modes({ method: "yes", weights: "yes", drop: "yes" }));
  assert.deepEqual(await impactOf(f.office, { plans: modes({ method: "yes", weights: "yes", drop: "yes" }) }), [], "nothing new");
  const plans = await impactOf(f.office, { plans: modes({}) });
  assert.deepEqual(plans.map((c) => [c.name, c.changed, c.differences]), [
    ["Points", 0, [{ kind: "noPlan" }]], ["Standards", 0, [{ kind: "noPlan" }]], ["Weighted", 0, [{ kind: "noPlan" }]]]);

  const scales = structuredClone(DEFAULT_SCALES);
  scales.bands[0].rows[0].min = 99;
  const s = await impactOf(f.office, { scales });
  assert.deepEqual(s.map((c) => c.name), ["Standards"], "only the class with someone between 94 and 99 moves");
  assert.deepEqual(await impactOf(f.office, { scales: DEFAULT_SCALES }), []);

  // Teachers may no longer have their own late policy: the points class loses its 20%.
  const late = (await schoolLate(f.T.tenantId)).value;
  const l = await impactOf(f.office, { late: { ...late, teachers: "no" } });
  assert.deepEqual(l.map((c) => [c.name, c.changed, c.of]), [["Points", 1, 3]]);
  const before = await gradesText(f);
  assert.equal(await gradesText(f), before, "looking changes nothing");

  // Saved: the value, its earlier version, and a record on the class it moved.
  const saved = await saveLate(f.office, { ...late, teachers: "no" }, 1, recordImpact(f.office, "late", l));
  assert.ok(saved.ok);
  const [c] = await classChanges(f.T, f.points.id);
  assert.ok(c.what === "school" && c.bySchool && c.by === "Reg Istrar");
  assert.deepEqual([c.was, c.became], [{ setting: "late", version: 1 }, { setting: "late", version: 2, students: 1 }]);
  assert.deepEqual(await classChanges(f.T, f.weighted.id), []);
  const after = await gradesText(f);
  assert.notEqual(after, before);
  assert.deepEqual(after.split("\n").filter((x) => x.includes("Quarter 1")), before.split("\n").filter((x) => x.includes("Quarter 1")), "the closed quarter stays");
});

test("before saving: a save from an older version is refused, and records nothing", async () => {
  const f = await school(modes({}));
  const r = await saveScales(f.office, DEFAULT_SCALES, 5, recordImpact(f.office, "scales", [{ courseId: f.points.id, name: "Points", changed: 3, of: 3, differences: [] }]));
  assert.ok(!r.ok && r.reason === "stale");
  assert.deepEqual(await classChanges(f.T, f.points.id), []);
  assert.ok(!(await savePlans(f.office, modes({}), 0)).ok);
});

test("plans: each save keeps the one before, by school, and can be read back", async () => {
  const f = await school(modes({})), other = await school();
  assert.ok((await savePlans(f.office, modes({ weights: "no" }), 1)).ok);
  const [h] = await settingHistory(f.T.tenantId, "plans");
  assert.deepEqual([h.version, h.changedBy, h.value?.settings.weights.mode], [1, "registrar-1", "within"]);
  assert.deepEqual(await versionValue(f.T.tenantId, "plans", h.id), modes({}));
  assert.equal(await versionValue(other.T.tenantId, "plans", h.id), null, "never another school's");
  assert.equal((await schoolPlans(other.T.tenantId)).value, null);
  assert.equal((await effectivePolicy(other.T.tenantId)).set, false);
  assert.equal((await schoolScales(f.T.tenantId)).version, 0);
});

test("plans page: classes taught lately, with their plan and what doesn't fit; only this school's", async () => {
  const f = await school(modes({}));
  assert.ok((await choosePlan(f.teacher, f.standards.id, "standards", null, true)).ok);
  const list = await classesOnPlans(f.office, await effectivePolicy(f.T.tenantId));
  assert.deepEqual(list.map((c) => [c.name, c.planId, c.differences.map((x) => x.kind), c.teacherPicks]), [
    ["Points", null, ["noPlan"], true], ["Standards", "standards", [], true], ["Weighted", null, ["noPlan"], true]]);
});

test("record: class grading changes can't be edited or deleted", async () => {
  const f = await school();
  await setMethod(f.teacher, f.points.id, "weighted");
  await assert.rejects(db.query("UPDATE class_grading_changes SET changed_by = 'x' WHERE tenant_id = $1", [f.T.tenantId]));
  await assert.rejects(db.query("DELETE FROM class_grading_changes WHERE tenant_id = $1", [f.T.tenantId]));
});

test("copying from another class adds no category the school doesn't allow, and no drop above its limit", async () => {
  const f = await school(modes({}));
  assert.ok((await choosePlan(f.teacher, f.weighted.id, "weighted", { [f.essay.id]: "tests" }, true)).ok);
  const names = async (id: string) => (await listCategories(f.T, id)).map((c) => c.name);
  const was = await names(f.weighted.id);
  const lab = (await listCategories(f.T, f.points.id)).find((c) => c.name === "Labs")!;
  const work = (await listAssignments(f.T, f.points.id, {}))[0];
  await db.query("UPDATE assignments SET category_id = $1 WHERE id = $2", [lab.id, work.id]);
  await db.query("UPDATE grade_categories SET drop_lowest = 5 WHERE id = $1", [lab.id]);
  await db.query("INSERT INTO section_teachers (tenant_id, course_id, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [f.T.tenantId, f.points.id, f.T.userId]);
  const before = new Set((await listAssignments(f.T, f.weighted.id, {})).map((a) => a.id));
  await copyContent(f.T, f.points.id, f.weighted.id, { assignments: [work.id] });
  assert.deepEqual(await names(f.weighted.id), was);
  const copy = (await listAssignments(f.T, f.weighted.id, {})).find((a) => !before.has(a.id))!;
  assert.equal(copy.categoryId, null);
  assert.deepEqual((await classGrading(f.T, f.weighted.id))!.differences, []);

  // Where the school leaves it to teachers, it is added as before, up to the limit.
  assert.ok((await savePlans(f.office, modes({ weights: "yes" }), 1)).ok);
  await copyContent(f.T, f.points.id, f.weighted.id, { assignments: [work.id] });
  assert.equal((await listCategories(f.T, f.weighted.id)).find((c) => c.name === "Labs")?.dropLowest, 2);
});

test("policy: a plan that drops more than its limit raises the limit, never quietly lowers the number typed", () => {
  const plan = START.plans[0];
  const r = normalizePolicy({ plans: [{ ...plan, maxDrop: 0, categories: plan.categories.map((c, i) => ({ ...c, drop: i ? 0 : 3 })) }] });
  assert.ok(r.ok && r.policy.plans[0].maxDrop === 3 && r.policy.plans[0].categories[0].drop === 3);
});

test("words: one plain sentence says how a class is graded, in both languages", () => {
  const en = dict("en"), es = dict("es");
  const c = [{ name: "Homework", weight: 20, dropLowest: 1 }, { name: "Tests", weight: 80, dropLowest: 0 }];
  const school = [{ id: "a", name: "", kind: "perDay" as const, percent: 10, max: 50, bands: [], categories: [], kinds: [] }];
  const s = { method: "weighted" as const, categories: c, scaleName: "Grades 9–12", ownScale: false, late: { own: null, school } };
  assert.equal(summaryText(s, en), "This class is graded by weighted categories (Homework 20%, Tests 80%), drops the lowest grades (Homework: 1) and uses the Grades 9–12 letters; late work: 10% off per school day, at most 50%.");
  assert.equal(summaryText({ ...s, method: "standards" }, en), "This class is graded by a level on each standard and uses the Grades 9–12 letters.");
  assert.equal(summaryText({ ...s, method: "points", categories: [], late: { own: null, school: [] } }, en), "This class is graded by total points and uses the Grades 9–12 letters; late work loses nothing.");
  assert.match(summaryText({ ...s, categories: [] }, en), /^This class is graded by weighted categories and uses/);
  for (const d of [en, es]) {
    const kinds = [{ kind: "noPlan" }, { kind: "planGone" }, { kind: "method", has: "points", wants: "weighted" }, { kind: "weight", name: "A", has: 5, min: 10, max: 30 }, { kind: "weight", name: "A", has: 5, min: 10, max: 10 },
      { kind: "total", has: 95 }, { kind: "missing", name: "A", weight: 20 }, { kind: "extra", name: "A", weight: 5 }, { kind: "drop", name: "A", has: 4, min: 0, max: 2 }, { kind: "drop", name: "A", has: 4, min: 1, max: 1 }] as const;
    for (const t of [...kinds.map((k) => differenceText(k, d)), summaryText(s, d), shapeText(s, d)]) assert.ok(t && !/[{}]|undefined/.test(t), t);
  }
});
