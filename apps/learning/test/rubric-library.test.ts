import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { openPglite, migrate, useDb, type Db } from "../src/lib/db";
import { changeSavedRubric, freshRubric, listSavedRubrics, saveRubric, takeRubric } from "../src/lib/rubric-library";
import { normalizeRubric, rubricMax, type Rubric } from "../src/lib/rubric";

let db: Db;
const T = "school-a";
const ana = { tenantId: T, userId: "teacher-ana" };
const ben = { tenantId: T, userId: "teacher-ben" };
const other = { tenantId: "school-b", userId: "teacher-ana" };
let bible = "", history = "";
const std: Record<string, string> = {};

async function standard(course: string, key: string, code: string, item: string | null) {
  const [r] = await db.query("INSERT INTO standards (tenant_id, course_id, code, description, item_id) VALUES ($1, $2, $3, 'about', $4) RETURNING id", [T, course, code, item]);
  std[key] = String(r.id);
}
async function item(code: string) {
  const [f] = await db.query("INSERT INTO standard_frameworks (tenant_id, owner_kind, identifier, title) VALUES ($1, 'school', $2, 'Set') RETURNING id", [T, `f-${code}`]);
  const [i] = await db.query("INSERT INTO standard_items (tenant_id, framework_id, identifier, code, statement) VALUES ($1, $2, $3, $4, 'about') RETURNING id", [T, f.id, `i-${code}`, code]);
  return String(i.id);
}

before(async () => {
  db = await openPglite("memory://");
  await migrate(db, path.join(__dirname, "..", "migrations"));
  useDb(db);
  const mk = async (n: string) => String((await db.query("INSERT INTO courses (tenant_id, id_class_id, name) VALUES ($1, $2, $2) RETURNING id", [T, n]))[0].id);
  bible = await mk("Bible"); history = await mk("History");
  const shared = await item("W.1");
  await standard(bible, "b-item", "W.1", shared);
  await standard(bible, "b-code", "R.2", null);
  await standard(bible, "b-only", "B.9", null);
  // The same library item under another code, and the same code typed by hand.
  await standard(history, "h-item", "WRITING.1", shared);
  await standard(history, "h-code", "r.2", null);
});
after(() => db.close());

const essay = (): Rubric => normalizeRubric({ criteria: ["b-item", "b-code", "b-only"].map((k, n) => ({
  id: `c${n}`, title: `Row ${n}`, standardId: std[k], levels: [{ id: `l${n}a`, title: "Good", points: 4 }, { id: `l${n}b`, title: "Weak", points: 1 }],
})) })!;
const worksheet = (): Rubric => normalizeRubric({ kind: "parts", sections: [{ id: "s1", title: "Graphs", parts: [{ id: "p1", label: "1a", question: "Draw it", points: 0.75 }, { id: "p2", label: "1b", question: "Label it", points: 1.25 }] }] })!;
const idsOf = (r: Rubric) => [...r.criteria.flatMap((c) => [c.id, ...c.levels.map((l) => l.id)]), ...(r.sections ?? []).flatMap((s) => [s.id, ...s.parts.map((p) => p.id)])];

test("rubric library: both kinds are saved whole, and a copy has the same words and points under new ids", async () => {
  const a = await saveRubric(ana, bible, { title: "  Essay   rubric ", rubric: essay() });
  const b = await saveRubric(ana, bible, { title: "Worksheet", rubric: worksheet() });
  assert.ok(a.ok && b.ok);
  assert.deepEqual([a.saved.title, a.saved.kind, a.saved.rows, a.saved.points, a.saved.shared], ["Essay rubric", "criteria", 3, 12, false]);
  assert.deepEqual([b.saved.kind, b.saved.rows, b.saved.points, b.saved.outline], ["parts", 2, 2, ["Graphs"]]);
  const got = (await takeRubric(ana, bible, b.saved.id))!;
  assert.deepEqual(got.rubric.sections!.map((s) => s.parts.map((p) => [p.label, p.question, p.points])), [[["1a", "Draw it", 0.75], ["1b", "Label it", 1.25]]]);
  assert.equal(rubricMax(got.rubric), 2);
  assert.ok(!idsOf(got.rubric).some((id) => idsOf(worksheet()).includes(id)), "no id is shared with the saved one");
  const twice = (await takeRubric(ana, bible, b.saved.id))!;
  assert.ok(!idsOf(got.rubric).some((id) => idsOf(twice.rubric).includes(id)), "two copies share no id either");
  assert.equal(freshRubric({ criteria: [] }), null);
});

test("rubric library: standards follow by library item, then by code; one the class doesn't have is dropped and named", async () => {
  const [saved] = (await listSavedRubrics(ana)).filter((r) => r.title === "Essay rubric");
  const same = (await takeRubric(ana, bible, saved.id))!;
  assert.deepEqual(same.rubric.criteria.map((c) => c.standardId), [std["b-item"], std["b-code"], std["b-only"]], "in the same class nothing changes");
  assert.deepEqual(same.dropped, []);
  const moved = (await takeRubric(ana, history, saved.id))!;
  assert.deepEqual(moved.rubric.criteria.map((c) => c.standardId), [std["h-item"], std["h-code"], undefined]);
  assert.deepEqual(moved.dropped, ["B.9"]);
  assert.ok(!("standardId" in moved.rubric.criteria[2]));
  // A standard id that isn't the class's own is never kept.
  const stray = await saveRubric(ana, history, { title: "Stray", rubric: essay() });
  assert.ok(stray.ok);
  assert.deepEqual((await takeRubric(ana, bible, stray.saved.id))!.rubric.criteria.map((c) => c.standardId), [undefined, undefined, undefined]);
});

test("rubric library: a name used already asks, then replaces or keeps both", async () => {
  const again = await saveRubric(ana, bible, { title: "WORKSHEET", rubric: essay() });
  assert.deepEqual(again, { ok: false, reason: "exists" });
  const both = await saveRubric(ana, bible, { title: "Worksheet", rubric: essay(), same: "both" });
  assert.ok(both.ok && both.saved.title === "Worksheet (2)");
  const three = await saveRubric(ana, bible, { title: "Worksheet", rubric: essay(), same: "both" });
  assert.ok(three.ok && three.saved.title === "Worksheet (3)");
  const before = (await listSavedRubrics(ana)).length;
  const put = await saveRubric(ana, bible, { title: "Worksheet", rubric: essay(), same: "replace" });
  assert.ok(put.ok && put.saved.kind === "criteria");
  assert.equal((await listSavedRubrics(ana)).length, before);
  assert.deepEqual(await saveRubric(ana, bible, { title: " ", rubric: essay() }), { ok: false, reason: "title" });
  assert.deepEqual(await saveRubric(ana, bible, { title: "Empty", rubric: { criteria: [] } }), { ok: false, reason: "empty" });
  // Another teacher may use the same name.
  assert.ok((await saveRubric(ben, history, { title: "Worksheet", rubric: worksheet() })).ok);
});

test("rubric library: only the owner sees one until it is shared, only the owner changes it, and never another school", async () => {
  const r = await saveRubric(ana, bible, { title: "Lab report", rubric: essay(), ownerName: "Ana" });
  assert.ok(r.ok);
  const id = r.saved.id;
  assert.ok(!(await listSavedRubrics(ben)).some((x) => x.id === id));
  assert.equal(await takeRubric(ben, history, id), null);
  assert.equal(await changeSavedRubric(ben, id, { shared: true }), false);
  assert.equal(await changeSavedRubric(ana, id, { shared: true }, "Ana"), true);
  const seen = (await listSavedRubrics(ben)).find((x) => x.id === id)!;
  assert.deepEqual([seen.mine, seen.ownerName, seen.shared], [false, "Ana", true]);
  assert.ok(await takeRubric(ben, history, id));
  assert.equal(await changeSavedRubric(ben, id, { archived: true }), false, "shared is to use, not to change");
  assert.equal(await takeRubric(other, history, id), null);
  assert.ok(!(await listSavedRubrics(other)).length);
  assert.equal(await changeSavedRubric(other, id, { archived: true }), false);
  // Replacing keeps the sharing as it was.
  const put = await saveRubric(ana, bible, { title: "Lab report", rubric: worksheet(), same: "replace" });
  assert.ok(put.ok && put.saved.shared);
  assert.equal(await changeSavedRubric(ana, id, { shared: false }), true);
  assert.equal(await takeRubric(ben, history, id), null);
  assert.equal(await changeSavedRubric(ana, id, { archived: true }), true);
  assert.equal(await takeRubric(ana, bible, id), null);
  assert.equal(await takeRubric(ana, bible, "not-an-id"), null);
  // The name is free again.
  assert.ok((await saveRubric(ana, bible, { title: "Lab report", rubric: essay() })).ok);
});
