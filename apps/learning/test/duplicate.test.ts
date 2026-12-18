import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { openPglite, migrate, useDb, type Db } from "../src/lib/db";
import { myCourses } from "../src/lib/courses";
import { createLesson } from "../src/lib/lessons";
import { createUnit, listUnits } from "../src/lib/units";
import { moveItem, moveItemsToUnit } from "../src/lib/organize";
import { copyContent, copyName, duplicateHere, picksOf, CopyError } from "../src/lib/sections";

/** One-click duplicate (gradebook plan step 2): the copier in sections.ts, inside one class. */

let db: Db;
const T = "school-a";
const ana = { tenantId: T, userId: "teacher-ana" };
let course = "", other = "", unit = "", inner = "", exodus = "", essay = "", quiz = "", loose = "", std = "", cat = "", lesson = "", map = "";

/** A folder's items in the order the class page shows them. */
const order = async (u: string) => (await db.query(
  `SELECT title FROM (SELECT title, position, unit_id FROM lessons UNION ALL SELECT title, position, unit_id FROM assignments
     UNION ALL SELECT title, unit_position, unit_id FROM class_resources) x WHERE unit_id = $1 ORDER BY position`, [u])).map((r) => r.title);
const shows = (blocks: unknown) => (blocks as { assignmentId?: string }[]).flatMap((b) => b.assignmentId ?? []);

before(async () => {
  db = await openPglite("memory://");
  await migrate(db, path.join(__dirname, "..", "migrations"));
  useDb(db);
  const cls = (id: string, name: string) => ({ id, name, subject: "Bible", role: "teacher", school_year: "2026" });
  const mine = await myCourses(T, [cls("c1", "Bible 9"), cls("c2", "Bible 10")], ana.userId);
  course = mine.find((c) => c.name === "Bible 9")!.id;
  other = mine.find((c) => c.name === "Bible 10")!.id;
  unit = (await createUnit(ana, course, "Creation"))!.id;
  exodus = (await createUnit(ana, course, "Exodus"))!.id;
  const made = async (sql: string, args: unknown[]) => String((await db.query(sql, args))[0].id);
  inner = await made("INSERT INTO units (tenant_id, course_id, title, position, parent_id) VALUES ($1, $2, 'Week 1', 0, $3) RETURNING id", [T, course, unit]);
  std = await made("INSERT INTO standards (tenant_id, course_id, code, description) VALUES ($1, $2, 'B.1', 'Creation') RETURNING id", [T, course]);
  cat = await made("INSERT INTO grade_categories (tenant_id, course_id, name, weight) VALUES ($1, $2, 'Tests', 40) RETURNING id", [T, course]);
  const rubric = { criteria: [{ id: "c1", title: "Claim", standardId: std, levels: [{ id: "l1", title: "Good", points: 5 }] }] };
  const add = (title: string, kind: string, u: string | null) => made(
    `INSERT INTO assignments (tenant_id, course_id, unit_id, category_id, title, kind, points, standards, rubric, quiz, due_on, due_at, published, grades_released, lockdown, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, 20, $7::jsonb, $8::jsonb, $9::jsonb, '2026-09-10', '2026-09-10T12:00:00Z', true, true, true, $10, $10) RETURNING id`,
    [T, course, u, cat, title, kind, JSON.stringify([std]), JSON.stringify(rubric), kind === "quiz" ? JSON.stringify({ questions: [], settings: {} }) : null, ana.userId]);
  essay = await add("Essay", "online", unit);
  quiz = await add("Quiz 1", "quiz", inner);
  loose = await add("Loose work", "offline", null);
  await db.query("INSERT INTO grades (tenant_id, assignment_id, student_id, score, graded_by) VALUES ($1, $2, 's1', 18, $3)", [T, essay, ana.userId]);
  await db.query("INSERT INTO submissions (tenant_id, assignment_id, student_id, body, submitted_at) VALUES ($1, $2, 's1', 'my work', now())", [T, essay]);
  lesson = (await createLesson(ana, course, "Day one", [
    { id: "b1", type: "text", title: "Light", body: "Genesis 1" },
    { id: "b2", type: "assignment", title: "Essay", assignmentId: essay },
    { id: "b3", type: "assignment", title: "Loose work", assignmentId: loose },
  ], unit)).id;
  await db.query("UPDATE lessons SET planned_for = '2026-09-08', student_view = 'list' WHERE id = $1", [lesson]);
  map = await made(
    "INSERT INTO class_resources (tenant_id, course_id, kind, title, block, visible, unit_id, created_by, updated_by) VALUES ($1, $2, 'block', 'Map', $3::jsonb, true, $4, $5, $5) RETURNING id",
    [T, course, JSON.stringify({ id: "r1", type: "link", title: "Map", url: "https://example.org" }), unit, ana.userId]);
  await moveItemsToUnit(ana, course, [`lesson:${lesson}`, `assignment:${essay}`, `resource:${map}`], unit);
});
after(() => db.close());

test("duplicate: names count up, and never pile up", () => {
  assert.equal(copyName("Essay", "copy", ["Essay"]), "Essay (copy)");
  assert.equal(copyName("Essay", "copy", ["Essay", "essay (COPY)"]), "Essay (copy 2)");
  assert.equal(copyName("Essay (copy)", "copy", ["Essay", "Essay (copy)"]), "Essay (copy 2)");
  assert.equal(copyName("Ensayo (copia 2)", "copia", []), "Ensayo (copia)");
  assert.equal(copyName("x".repeat(200), "copy", []).length, 200);
  assert.deepEqual(picksOf(["folder:nope", `folder:${essay}`, "lesson:1", `assignment:${essay}`, 4]),
    { units: [essay], lessons: [], assignments: [essay], resources: [] });
});

test("duplicate: an assignment becomes a draft right after the original, with its rubric, standards and category, and nobody's work", async () => {
  const original = async () => (await db.query("SELECT to_jsonb(a) - 'position' AS a FROM assignments a WHERE id = $1", [essay]))[0].a;
  const was = await original();
  const made = await duplicateHere(ana, course, [`assignment:${essay}`], "copy");
  assert.deepEqual(made.map((m) => m.title), ["Essay (copy)"]);
  const [c] = await db.query("SELECT * FROM assignments WHERE id = $1", [made[0].key.split(":")[1]]);
  assert.deepEqual([c.published, c.grades_released, c.due_on, c.due_at, c.unit_id, c.category_id, c.lockdown], [false, false, null, null, unit, cat, true]);
  assert.deepEqual(c.standards, [std]);
  assert.equal((c.rubric as { criteria: { standardId: string }[] }).criteria[0].standardId, std);
  assert.deepEqual(await order(unit), ["Day one", "Essay", "Essay (copy)", "Map"]);
  const [{ n }] = await db.query("SELECT (SELECT count(*) FROM grades WHERE assignment_id = $1)::int + (SELECT count(*) FROM submissions WHERE assignment_id = $1)::int AS n", [c.id]);
  assert.equal(n, 0);
  assert.deepEqual(await original(), was, "the original is as it was");
  assert.equal(Number((await db.query("SELECT score FROM grades WHERE assignment_id = $1", [essay]))[0].score), 18);
  const [{ s }] = await db.query("SELECT count(*)::int AS s FROM standards WHERE course_id = $1", [course]);
  assert.equal(s, 1, "no standard is added twice");
});

test("duplicate: a page goes on showing the same assignments; a material stays hidden", async () => {
  const made = await duplicateHere(ana, course, [`lesson:${lesson}`, `resource:${map}`], "copia");
  assert.deepEqual(made.map((m) => m.title).sort(), ["Day one (copia)", "Map (copia)"]);
  const [l] = await db.query("SELECT * FROM lessons WHERE title = 'Day one (copia)'");
  assert.deepEqual(shows(l.blocks), [essay, loose]);
  assert.deepEqual([l.planned_for, l.student_view], [null, "hidden"]);
  assert.equal((await db.query("SELECT visible FROM class_resources WHERE title = 'Map (copia)'"))[0].visible, false);
  assert.deepEqual(await order(unit), ["Day one", "Day one (copia)", "Essay", "Essay (copy)", "Map", "Map (copia)"]);
});

test("duplicate: a whole folder sits beside the original, its items in the same order under their own names", async () => {
  const made = await duplicateHere(ana, course, [`folder:${unit}`], "copy");
  assert.deepEqual(made.map((m) => m.title), ["Creation (copy)"]);
  const id = made[0].key.split(":")[1];
  const tree = await listUnits(ana, course);
  assert.deepEqual(tree.map((u) => u.path), ["Creation", "Creation › Week 1", "Creation (copy)", "Creation (copy) › Week 1", "Exodus"]);
  assert.equal(tree.at(-1)!.id, exodus);
  assert.deepEqual(await order(id), await order(unit));
  // Slides follow an assignment that was copied with the folder, and keep one that wasn't.
  const [l] = await db.query("SELECT blocks FROM lessons WHERE unit_id = $1 AND title = 'Day one'", [id]);
  const [copied] = await db.query("SELECT id FROM assignments WHERE unit_id = $1 AND title = 'Essay'", [id]);
  assert.deepEqual(shows(l.blocks), [copied.id, loose]);
  const [q2] = await db.query("SELECT published FROM assignments WHERE title = 'Quiz 1' AND id <> $1", [quiz]);
  assert.equal(q2.published, false);
});

test("duplicate: in a folder nobody has arranged, nothing else changes place", async () => {
  const u = (await createUnit(ana, other, "Unarranged"))!.id;
  // Made in the opposite order to the page's: materials, then work, then pages; one with a date comes first.
  for (const t of ["Link B", "Link A"]) {
    await db.query("INSERT INTO class_resources (tenant_id, course_id, kind, title, block, unit_id, position, created_by, updated_by) VALUES ($1, $2, 'block', $3, $4::jsonb, $5, $6, $7, $7)",
      [T, other, t, JSON.stringify({ id: "r", type: "link", title: t, url: "https://example.org" }), u, t === "Link A" ? 101 : 102, ana.userId]);
  }
  for (const [t, due] of [["Worksheet", null], ["Dated work", "2026-09-10"]]) {
    await db.query("INSERT INTO assignments (tenant_id, course_id, unit_id, title, due_on, created_by, updated_by) VALUES ($1, $2, $3, $4, $5, $6, $6)", [T, other, u, t, due, ana.userId]);
  }
  await createLesson(ana, other, "Page", [], u);
  const id = async (title: string) => String((await db.query("SELECT id FROM assignments WHERE title = $1", [title]))[0].id);
  await duplicateHere(ana, other, [`assignment:${await id("Worksheet")}`], "copy");
  assert.deepEqual(await order(u), ["Dated work", "Page", "Worksheet", "Worksheet (copy)", "Link A", "Link B"]);
  // The arrows number the folder the same way.
  await db.query("UPDATE lessons SET position = NULL WHERE unit_id = $1", [u]);
  await db.query("UPDATE assignments SET position = NULL WHERE unit_id = $1", [u]);
  await db.query("UPDATE class_resources SET unit_position = NULL WHERE unit_id = $1", [u]);
  assert.ok(await moveItem(ana, other, `assignment:${await id("Worksheet")}`, -1));
  assert.deepEqual(await order(u), ["Dated work", "Worksheet", "Page", "Worksheet (copy)", "Link A", "Link B"]);
});

test("duplicate: work in no folder stays in no folder; another school, a stranger, another class's item and an empty pick copy nothing", async () => {
  const [made] = await duplicateHere(ana, course, [`assignment:${loose}`], "copy");
  assert.equal((await db.query("SELECT unit_id FROM assignments WHERE id = $1", [made.key.split(":")[1]]))[0].unit_id, null);
  await assert.rejects(duplicateHere({ tenantId: "school-b", userId: ana.userId }, course, [`assignment:${loose}`], "copy"), CopyError);
  await assert.rejects(duplicateHere({ tenantId: T, userId: "stranger" }, course, [`assignment:${loose}`], "copy"), CopyError);
  await assert.rejects(duplicateHere(ana, course, [], "copy"), CopyError);
  assert.deepEqual(await duplicateHere(ana, other, [`assignment:${loose}`], "copy"), []);
  await assert.rejects(copyContent(ana, course, course, { assignments: [loose] }), CopyError, "the copy page still needs two classes");
});

test("duplicate: into another class the name stays, and a copied folder keeps its order", async () => {
  const r = await copyContent(ana, course, other, picksOf([`folder:${unit}`]));
  assert.equal(r.units, 2);
  const [u] = await db.query("SELECT id, title FROM units WHERE course_id = $1 AND parent_id IS NULL AND title <> 'Unarranged'", [other]);
  assert.equal(u.title, "Creation");
  assert.deepEqual(await order(String(u.id)), await order(unit));
});
