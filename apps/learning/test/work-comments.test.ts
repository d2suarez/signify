import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { openPglite, migrate, useDb, type Db } from "../src/lib/db";
import { myCourses, type MyCourse } from "../src/lib/courses";
import { createAssignment, saveAssignment, saveDraft, setHandedIn, getAssignment, type Assignment } from "../src/lib/assignments";
import { createGroupSet } from "../src/lib/group-sets";
import { claimSubmitter, saveGroupDraft } from "../src/lib/group-work";
import { memoryStore, useFileStore } from "../src/lib/files";
import { addWorkFile } from "../src/lib/work-files";
import type { WorkFile } from "../src/lib/hand-in-files";
import { dict } from "../src/lib/i18n";
import { pinWhere, placePins, readPin } from "../src/lib/work-pins";
import { setGrade } from "../src/lib/grades";
import { courseWork } from "../src/lib/family";
import { addFileComment, addWorkComment, changeWorkComment, filesOf, listWorkComments, releasedComments, COMMENT_LIMITS } from "../src/lib/work-comments";
import { cutText, makeAnchor, placeAll, placeAnchor, trimSpan } from "../src/lib/work-anchor";

/** Comments on part of a student's written work (gradebook plan step 2). */

let db: Db;
const T = { tenantId: "school-a", userId: "t1" };
const as = (userId: string) => ({ tenantId: "school-a", userId });
const roster = new Set(["s1", "s2", "s3", "s4"]);
const TEXT = "Price ceilings help some people. Price ceilings also cause shortages.";
let course: MyCourse, setId = "";

before(async () => {
  db = await openPglite("memory://");
  await migrate(db, path.join(__dirname, "..", "migrations"));
  useDb(db);
  [course] = await myCourses("school-a", [{ id: "c-1", name: "Economics", role: "teacher" }], "t1");
  setId = (await createGroupSet(T, course.id, { name: "Pairs", groups: [{ id: "gA", name: "A", members: ["s1", "s2"] }, { id: "gB", name: "B", members: ["s3", "s4"] }] },
    new Map([["s1", "Ana"], ["s2", "Ben"], ["s3", "Cy"], ["s4", "Dee"]]))).id;
});
after(() => db.close());

async function make(input: Record<string, unknown> = {}): Promise<Assignment> {
  const a = await createAssignment(T, course.id, { title: "Essay" });
  const r = await saveAssignment(T, a.id, { baseVersion: a.version, published: true, ...input });
  assert.ok(r.ok);
  return r.assignment;
}
async function release(a: Assignment, on = true): Promise<void> {
  const now = (await getAssignment(T, a.id))!;
  assert.ok((await saveAssignment(T, a.id, { baseVersion: now.version, gradesReleased: on })).ok);
}
const on = (text: string, words: string, body: string) => ({ start: text.indexOf(words), end: text.indexOf(words) + words.length, quote: words, body });
const read = async (a: Assignment, student: string) => ((await releasedComments(as(student), course.id, student, a.id)).get(a.id) ?? []).map((c) => c.body);

test("anchor: the same words in the same place, or the one place they can only be", () => {
  const a = makeAnchor(TEXT, 0, 15)!;
  assert.equal(a.quote, "Price ceilings", "without the space after it");
  assert.deepEqual(placeAnchor(TEXT, a), { start: 0, end: 14 });
  const second = makeAnchor(TEXT, TEXT.lastIndexOf("Price"), TEXT.lastIndexOf("Price") + 14)!;
  const moved = `A new opening. ${TEXT}`;
  assert.deepEqual(placeAnchor(moved, second), { start: second.start + 15, end: second.end + 15 }, "text added far before it");
  assert.equal(placeAnchor(TEXT.replace(/Price ceilings/g, "Rent caps"), second), null, "the words are gone");
  assert.equal(placeAnchor("Price ceilings are bad. I think Price ceilings are bad.", second), null, "the words are there, but not these ones");
  const same = "one two ".repeat(20);
  assert.equal(placeAnchor(`X${same}`, makeAnchor(same, 80, 83)!), null, "never a guess between two");
  assert.equal(placeAnchor("other", { quote: "a", start: 0, end: 1, before: "", after: "" }), null);
});

test("anchor: spans are trimmed, ordered and cut where comments overlap", () => {
  assert.deepEqual(trimSpan("  ab  ", 6, 0), { start: 2, end: 4 });
  assert.equal(trimSpan("   ", 0, 3), null);
  assert.equal(makeAnchor("x".repeat(3000), 0, 3000), null);
  const placed = placeAll("abcdef", [makeAnchor("abcdef", 2, 5)!, makeAnchor("abcdef", 0, 3)!, { quote: "zz", start: 0, end: 2, before: "", after: "" }]);
  assert.deepEqual(placed.map((p) => [p.n, p.quote, !!p.at]), [[1, "abc", true], [2, "cde", true], [3, "zz", false]]);
  const cuts = cutText("bcdef", 1, placed);
  assert.deepEqual(cuts.map((c) => [c.text, c.on.map((p) => p.n), c.ends.map((p) => p.n)]),
    [["b", [1], []], ["c", [1, 2], [1]], ["de", [2], [2]], ["f", [], []]]);
  assert.equal(cuts.map((c) => c.text).join(""), "bcdef");
});

test("comments: written on what the server has, never on an older page's words", async () => {
  const a = await make();
  assert.ok((await saveDraft(as("s1"), a, { baseVersion: 0, body: TEXT })).ok);
  const r = await addWorkComment(T, a, "s1", on(TEXT, "cause shortages", "  Say why.  "));
  assert.ok(r.ok);
  assert.equal(r.comment.body, "Say why.");
  assert.equal(r.comment.owner, "s:s1");
  assert.deepEqual(await addWorkComment(T, a, "s1", { ...on(TEXT, "cause shortages", "x"), quote: "cause a shortage" }), { ok: false, reason: "changed" });
  assert.deepEqual(await addWorkComment(T, a, "s3", on(TEXT, "cause shortages", "x")), { ok: false, reason: "changed" }, "a student with no work");
  assert.deepEqual(await addWorkComment(T, a, "s1", on(TEXT, "cause", " ")), { ok: false, reason: "empty" });
  assert.deepEqual(await addWorkComment(T, a, "s1", on(TEXT, "cause", "x".repeat(COMMENT_LIMITS.body + 1))), { ok: false, reason: "long" });
  assert.deepEqual(await addWorkComment(T, a, "s1", { start: "a", end: {}, quote: "x", body: "x" }), { ok: false, reason: "changed" });

  const changed = await changeWorkComment(T, a.id, r.comment.id, "Say why, with a graph.");
  assert.ok(changed?.ok && changed.comment?.body === "Say why, with a graph.");
  const another = await make();
  assert.equal(await changeWorkComment(T, another.id, r.comment.id, "x"), null, "another assignment's");
  assert.equal(await changeWorkComment({ tenantId: "school-b", userId: "t1" }, a.id, r.comment.id, null), null, "another school's");
  assert.deepEqual(await listWorkComments({ tenantId: "school-b", userId: "t1" }, a.id), []);
  assert.deepEqual(await changeWorkComment(T, a.id, r.comment.id, null), { ok: true, comment: null });
  assert.equal(await changeWorkComment(T, a.id, r.comment.id, "back?"), null);
  assert.equal((await listWorkComments(T, a.id)).length, 0);
});

test("comments: a student and their parent read them only with a released grade, and only their own", async () => {
  const a = await make();
  for (const s of ["s1", "s2"]) assert.ok((await saveDraft(as(s), a, { baseVersion: 0, body: TEXT })).ok);
  assert.ok((await addWorkComment(T, a, "s1", on(TEXT, "shortages", "For Ana"))).ok);
  assert.ok((await addWorkComment(T, a, "s2", on(TEXT, "shortages", "For Ben"))).ok);
  assert.deepEqual(await read(a, "s1"), [], "not graded, not released");
  assert.ok((await setGrade(T, a, "s1", roster, { score: 8, flag: null, comment: "" })).ok);
  assert.deepEqual(await read(a, "s1"), [], "graded, not released");
  await release(a);
  assert.deepEqual(await read(a, "s1"), ["For Ana"]);
  assert.deepEqual(await read(a, "s2"), [], "released, but Ben isn't graded yet");
  assert.equal((await releasedComments({ tenantId: "school-b", userId: "s1" }, course.id, "s1")).size, 0);

  // The parent's and student's grade pages.
  const item = async (s: string) => (await courseWork(as(s), course, s)).items.find((i) => i.id === a.id)!;
  assert.deepEqual((await item("s1")).notes, [{ id: (await listWorkComments(T, a.id))[0].id, quote: "shortages", on: null, body: "For Ana" }]);
  assert.deepEqual((await item("s2")).notes, []);
  await release(a, false);
  assert.deepEqual((await item("s1")).notes, []);
});

test("comments: on a group's shared text, every member's, and no other group's", async () => {
  const a = await make({ groupSetId: setId, groupHandIn: "each" });
  assert.ok((await saveGroupDraft(as("s1"), a, { baseVersion: 0, body: TEXT })).ok);
  assert.ok((await saveGroupDraft(as("s3"), a, { baseVersion: 0, body: TEXT })).ok);
  const r = await addWorkComment(T, a, "s2", on(TEXT, "shortages", "For group A"));
  assert.ok(r.ok && r.comment.owner === "g:gA");
  for (const s of roster) assert.ok((await setGrade(T, a, s, roster, { score: 8, flag: null, comment: "" })).ok);
  await release(a);
  assert.deepEqual([await read(a, "s1"), await read(a, "s2"), await read(a, "s3"), await read(a, "s4")], [["For group A"], ["For group A"], [], []]);
});

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from("JFIF".padEnd(80, "x"))]);
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF");

test("pins: only a place on one of these files; numbered by file, page and place, with earlier files last", () => {
  const files = [{ id: "a", name: "a.jpg", kind: "image" }, { id: "b", name: "b.pdf", kind: "pdf" }, { id: "c", name: "c.docx", kind: "doc" }] as WorkFile[];
  assert.deepEqual(readPin({ fileId: "a", x: 0.123456, y: 1 }, files), { fileId: "a", fileName: "a.jpg", page: null, x: 0.1235, y: 1 });
  assert.equal(readPin({ fileId: "b", page: 2, x: 0, y: 0 }, files)?.page, 2);
  for (const bad of [null, "a", { fileId: "z", x: 0, y: 0 }, { fileId: "c", x: 0, y: 0 }, { fileId: "a", x: 1.1, y: 0 }, { fileId: "a", x: NaN, y: 0 }, { fileId: "a", x: "0", y: 0 },
    { fileId: "a", page: 1, x: 0, y: 0 }, { fileId: "b", x: 0, y: 0 }, { fileId: "b", page: 0, x: 0, y: 0 }, { fileId: "b", page: 1.5, x: 0, y: 0 }]) assert.equal(readPin(bad, files), null, JSON.stringify(bad));
  const at = (fileId: string, page: number | null, y: number) => ({ pin: { fileId, fileName: fileId, page, x: 0.5, y } });
  const placed = placePins(files, [at("gone", null, 0), at("b", 2, 0.1), at("b", 1, 0.9), { pin: null }, at("a", null, 0.8), at("a", null, 0.2)], 3);
  assert.deepEqual(placed.map((p) => [p.n, p.pin.fileId, p.pin.page, p.pin.y, p.here]),
    [[3, "a", null, 0.2, true], [4, "a", null, 0.8, true], [5, "b", 1, 0.9, true], [6, "b", 2, 0.1, true], [7, "gone", null, 0, false]]);
  assert.equal(pinWhere({ fileName: "$& b.pdf", page: 2 }, dict("en")), "On page 2 of $& b.pdf");
});

test("comments on files: only the student's own files as handed in, read like any other, kept when the files change", async () => {
  useFileStore(memoryStore());
  process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
  try {
    const a = await make({ handIn: "files" }), b = await make({ handIn: "files" });
    const photo = await addWorkFile(as("s1"), a, "graph.jpg", JPEG), pdf = await addWorkFile(as("s1"), a, "work.pdf", PDF);
    const bens = await addWorkFile(as("s2"), a, "ben.jpg", JPEG), elsewhere = await addWorkFile(as("s1"), b, "other.jpg", JPEG);
    const first = await saveDraft(as("s1"), a, { baseVersion: 0, body: "" });
    assert.ok(first.ok && (await setHandedIn(as("s1"), a, true, first.submission.version)).ok);
    const pin = (fileId: string, page: number | null = null) => ({ fileId, page, x: 0.25, y: 0.5 });
    const r = await addFileComment(T, a, "s1", { pin: pin(photo.id), body: " Label this line. " });
    assert.ok(r.ok);
    assert.deepEqual([r.comment.owner, r.comment.body, r.comment.quote, r.comment.pin], ["s:s1", "Label this line.", "", { ...pin(photo.id), fileName: "graph.jpg" }]);
    assert.ok((await addFileComment(T, a, "s1", { pin: pin(pdf.id, 2), body: "Page two" })).ok);
    for (const [who, p] of [["s1", pin(bens.id)], ["s2", pin(photo.id)], ["s1", pin(elsewhere.id)], ["s1", pin(photo.id, 1)], ["s1", pin(pdf.id)]] as const) {
      assert.deepEqual(await addFileComment(T, a, who, { pin: p, body: "x" }), { ok: false, reason: "changed" });
    }
    assert.deepEqual(await addFileComment({ tenantId: "school-b", userId: "t1" }, a, "s1", { pin: pin(photo.id), body: "x" }), { ok: false, reason: "changed" });
    assert.deepEqual(await addFileComment(T, a, "s1", { pin: pin(photo.id), body: " " }), { ok: false, reason: "empty" });

    assert.deepEqual(await read(a, "s1"), []);
    for (const s of ["s1", "s2"]) assert.ok((await setGrade(T, a, s, roster, { score: 8, flag: null, comment: "" })).ok);
    await release(a);
    assert.deepEqual(await read(a, "s1"), ["Label this line.", "Page two"]);
    assert.deepEqual(await read(a, "s2"), []);
    const item = (await courseWork(as("s1"), course, "s1")).items.find((i) => i.id === a.id)!;
    assert.deepEqual(item.notes!.map((n) => [n.on, n.body]), [[{ fileName: "graph.jpg", page: null }, "Label this line."], [{ fileName: "work.pdf", page: 2 }, "Page two"]], "the file's name, never its id");

    // Another hand-in without the photo: its comment stays, as one on an earlier file.
    await db.query("UPDATE submissions SET files = $2::jsonb WHERE assignment_id = $1 AND student_id = 's1'", [a.id, JSON.stringify([pdf])]);
    const now = placePins(await filesOf(T, a, "s1"), (await releasedComments(as("s1"), course.id, "s1", a.id)).get(a.id)!);
    assert.deepEqual(now.map((p) => [p.body, p.here]), [["Page two", true], ["Label this line.", false]]);
  } finally { delete process.env.BACKUP_ENCRYPTION_KEY; useFileStore(undefined as never); }
});

test("comments on files: a group's one hand-in is every member's", async () => {
  useFileStore(memoryStore());
  process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString("hex");
  try {
    const a = await make({ handIn: "files", groupSetId: setId, groupHandIn: "one" });
    assert.ok((await claimSubmitter(as("s1"), a)).ok);
    const photo = await addWorkFile(as("s1"), a, "poster.jpg", JPEG);
    const r = await addFileComment(T, a, "s2", { pin: { fileId: photo.id, x: 0, y: 0 }, body: "Good poster" });
    assert.ok(r.ok && r.comment.owner === "g:gA");
    for (const s of roster) assert.ok((await setGrade(T, a, s, roster, { score: 8, flag: null, comment: "" })).ok);
    await release(a);
    assert.deepEqual([await read(a, "s1"), await read(a, "s2"), await read(a, "s3")], [["Good poster"], ["Good poster"], []]);
  } finally { delete process.env.BACKUP_ENCRYPTION_KEY; useFileStore(undefined as never); }
});

test("comments: only the teacher's screen reads the unreleased list, and no student page reads the table itself", () => {
  const src = path.join(__dirname, "..", "src"), all: string[] = [], table: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!/\.tsx?$/.test(e.name)) continue;
      const code = fs.readFileSync(p, "utf8"), name = path.relative(src, p);
      if (/listWorkComments/.test(code)) all.push(name);
      if (/\b(FROM|INTO|UPDATE|JOIN) work_comments\b/.test(code)) table.push(name);
    }
  };
  walk(src);
  assert.deepEqual(all.sort(), ["app/assignments/[id]/grade/page.tsx", "lib/work-comments.ts"]);
  assert.deepEqual(table, ["lib/work-comments.ts"]);
});
