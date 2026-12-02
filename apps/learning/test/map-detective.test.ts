import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { openPglite, migrate, useDb, type Db } from "../src/lib/db";
import { myCourses } from "../src/lib/courses";
import { createMapDetective, saveAssignment, saveDraft, setHandedIn, getAssignment } from "../src/lib/assignments";
import { setGrade } from "../src/lib/grades";
import { rubricMax, rubricScore } from "../src/lib/rubric";
import { docText } from "../src/lib/post-doc";
import {
  atlasLink, atlasLinksIn, cleanMin, mapDetectiveDoc, mapDetectiveRubric, ATLAS_HOME, MD_STEPS, MD_RUBRIC, MD_LEVELS,
} from "../src/lib/map-detective";

// Map Detective (Classroom Atlas's connections assignment) made from Learning's Create menu.

let db: Db;
const T = { tenantId: "school-a", userId: "t1" };
const S = { tenantId: "school-a", userId: "stu-1" };
const ROSTER = new Set(["stu-1"]);
const SHARE = "https://maps.signify.one/#m=eyJvIjpbInF1YWtlcyIsImNoaXBvdGxlIl0sInoiOjR9";
let course = "";

before(async () => {
  db = await openPglite("memory://");
  await migrate(db, path.join(__dirname, "..", "migrations"));
  useDb(db);
  [course] = (await myCourses("school-a", [{ id: "geo", name: "Geography", role: "teacher" }], "t1")).map((c) => c.id);
});
after(() => db.close());

test("map detective: steps, rubric and levels are worded as Atlas's detective.js words them", () => {
  // Atlas lives in the Drive folder, not this repo: compare when it is on this machine.
  const atlas = path.join(os.homedir(), "Library/CloudStorage/GoogleDrive-d2suarez@gmail.com/My Drive/Anthropic apps/classroom-atlas/js/detective.js");
  if (fs.existsSync(atlas)) {
    const js = fs.readFileSync(atlas, "utf8");
    for (const [name, words] of [...MD_STEPS, ...MD_RUBRIC]) assert.ok(js.includes(`['${name}', '${words}']`), `${name} matches detective.js`);
    assert.ok(js.includes(`const LEVELS = [${MD_LEVELS.map((l) => `'${l}'`).join(", ")}]`));
  }
  assert.deepEqual(MD_STEPS.map(([n]) => n), ["Choose", "Notice", "Claim", "Evidence", "Other explanation", "Hand in"]);
  assert.deepEqual(MD_RUBRIC.map(([n]) => n), ["Observation", "Claim", "Evidence", "Other explanation"]);
  assert.deepEqual(MD_LEVELS, ["Not yet", "Beginning", "Good", "Strong"]);
  assert.match(MD_STEPS[0][1], /^Turn on at least \{min\} layers: at least one serious/);
});

test("map detective: only Atlas links pass; a share link keeps its map state", () => {
  assert.equal(atlasLink(""), ATLAS_HOME);
  assert.equal(atlasLink("  "), ATLAS_HOME);
  assert.equal(atlasLink(SHARE), SHARE);
  assert.equal(atlasLink("maps.signify.one/#m=abc_-1"), "https://maps.signify.one/#m=abc_-1");
  assert.equal(atlasLink("https://maps.signify.one/?x=1#somewhere"), ATLAS_HOME);
  assert.equal(atlasLink("https://evil.example/#m=abc"), null);
  assert.equal(atlasLink("https://maps.signify.one.evil.example/"), null);
  assert.equal(atlasLink("javascript:alert(1)"), null);
  assert.equal(atlasLink(`https://maps.signify.one/#m=${"a".repeat(3000)}`), null, "too long for a document link");
  assert.equal(cleanMin("4"), 4);
  assert.equal(cleanMin(1), 3);
  assert.equal(cleanMin("lots"), 3);
});

test("map detective: finds the student's map links in their work", () => {
  const body = `Claim: quakes and tacos.\nMy map: ${SHARE}\nand again ${SHARE} plus maps.signify.one`;
  assert.deepEqual(atlasLinksIn(body), [SHARE, ATLAS_HOME]);
  assert.deepEqual(atlasLinksIn("no map here, see https://maps.example.com/#m=x"), []);
  assert.deepEqual(atlasLinksIn(null), []);
});

test("map detective: the document has the steps, the map link and the rubric", () => {
  const doc = mapDetectiveDoc({ min: 4, link: SHARE });
  const text = docText(doc);
  assert.match(text, /Open the map/);
  assert.ok(text.includes(SHARE));
  assert.match(text, /Turn on at least 4 layers/);
  for (const [name] of [...MD_STEPS, ...MD_RUBRIC]) assert.ok(text.includes(`${name}: `), name);
  const r = mapDetectiveRubric();
  assert.equal(r.criteria.length, 4);
  assert.deepEqual(r.criteria[0].levels.map((l) => [l.title, l.points]), [["Strong", 3], ["Good", 2], ["Beginning", 1], ["Not yet", 0]]);
  assert.equal(rubricMax(r), 12);
});

test("map detective: a teacher makes it, a student hands in a map link, the teacher scores it with the rubric", async () => {
  const a = await createMapDetective(T, course, { title: "Map Detective: quakes", min: 3, link: SHARE });
  assert.equal(a.kind, "online");
  assert.equal(a.handIn, "text");
  assert.equal(a.points, 12);
  assert.equal(a.rubric?.criteria.map((c) => c.title).join("|"), "Observation|Claim|Evidence|Other explanation");
  assert.ok(a.instructionsDoc);
  const link = a.instructionsDoc!.nodes.flatMap((n) => (n.type === "p" ? n.content : [])).find((r) => r.text === "Open the map");
  assert.equal(link?.href, SHARE);
  assert.match(a.instructions, /Turn on at least 3 layers/);

  // Publishing from the editor sends the untouched instructions as text: the formatting (and the map link) stays.
  const pub = await saveAssignment(T, a.id, { baseVersion: a.version, instructions: a.instructions, published: true });
  assert.ok(pub.ok);
  assert.deepEqual(pub.assignment.instructionsDoc, a.instructionsDoc);
  // Changed words are still saved as plain text, as before.
  const edited = await saveAssignment(T, a.id, { baseVersion: pub.assignment.version, instructions: "Just text" });
  assert.ok(edited.ok && edited.assignment.instructionsDoc === null);
  await saveAssignment(T, a.id, { baseVersion: edited.assignment.version, instructionsDoc: a.instructionsDoc });
  const live = (await getAssignment(T, a.id))!;
  const work = `Claim: stores follow people.\nMap: ${SHARE}`;
  const d = await saveDraft(S, live, { baseVersion: 0, body: work });
  assert.ok(d.ok);
  const h = await setHandedIn(S, live, true, 1);
  assert.ok(h.ok);
  assert.deepEqual(atlasLinksIn(work), [SHARE]);

  const pick = Object.fromEntries(live.rubric!.criteria.map((c, i) => [c.id, c.levels[i % 4].id]));
  // The grading screen sends the levels and the score they add up to.
  const { score, complete } = rubricScore(live.rubric!, pick);
  assert.ok(complete);
  const g = await setGrade(T, live, "stu-1", ROSTER, { score, rubric: pick });
  assert.ok(g.ok);
  if (g.ok) assert.equal(g.grade?.score, 3 + 2 + 1 + 0);
});
