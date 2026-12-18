import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { openPglite, migrate, useDb, type Db } from "../src/lib/db";
import { BANK_LIMITS, listComments, saveComment, touchComment } from "../src/lib/comment-bank";

/** The comment bank (gradebook plan step 2): a teacher's own, and nobody else's. */

let db: Db;
const ana = { tenantId: "school-a", userId: "teacher-ana" };
const ben = { tenantId: "school-a", userId: "teacher-ben" };
const other = { tenantId: "school-b", userId: "teacher-ana" };
const bodies = async (c: typeof ana) => (await listComments(c)).map((x) => x.body);

before(async () => {
  db = await openPglite("memory://");
  await migrate(db, path.join(__dirname, "..", "migrations"));
  useDb(db);
});
after(() => db.close());

test("bank: kept once, the last used first", async () => {
  await saveComment(ana, "Clear claim.");
  await saveComment(ana, "  Show your\r\nevidence.  ");
  const again = await saveComment(ana, "clear CLAIM.");
  assert.ok(again.ok);
  assert.equal(again.saved.body, "Clear claim.", "the words as first saved");
  assert.deepEqual(await bodies(ana), ["Clear claim.", "Show your\nevidence."]);
  const [, second] = await listComments(ana);
  assert.equal(await touchComment(ana, second.id, "used"), true);
  assert.deepEqual(await bodies(ana), ["Show your\nevidence.", "Clear claim."]);
});

test("bank: another teacher and another school see nothing and change nothing", async () => {
  const [mine] = await listComments(ana);
  for (const c of [ben, other]) {
    assert.deepEqual(await bodies(c), []);
    assert.equal(await touchComment(c, mine.id, "delete"), false);
    assert.equal(await touchComment(c, mine.id, "used"), false);
  }
  assert.equal((await listComments(ana)).length, 2);
});

test("bank: deleted is gone from the list and can be saved again", async () => {
  const [c] = await listComments(ana);
  assert.equal(await touchComment(ana, c.id, "delete"), true);
  assert.equal(await touchComment(ana, c.id, "used"), false);
  assert.deepEqual(await bodies(ana), ["Clear claim."]);
  assert.ok((await saveComment(ana, c.body)).ok);
  assert.equal((await listComments(ana)).length, 2);
  assert.equal(await touchComment(ana, "not-an-id", "delete"), false);
});

test("bank: nothing empty, too long or past the limit", async () => {
  for (const bad of ["", "  \n ", null, 5, {}]) assert.deepEqual(await saveComment(ana, bad), { ok: false, reason: "empty" });
  assert.deepEqual(await saveComment(ana, "x".repeat(BANK_LIMITS.body + 1)), { ok: false, reason: "long" });
  await db.query("INSERT INTO saved_comments (tenant_id, owner_id, body) SELECT $1, $2, 'Comment ' || n FROM generate_series(1, $3::int) n", [ben.tenantId, ben.userId, BANK_LIMITS.perTeacher]);
  assert.deepEqual(await saveComment(ben, "One more"), { ok: false, reason: "full" });
  assert.ok((await saveComment(ben, "comment 7")).ok, "one that is there already still moves to the front");
  assert.equal((await bodies(ben))[0], "Comment 7");
});

test("bank: only the grading screen and its own route know about it", () => {
  const src = path.join(__dirname, "..", "src"), found: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.tsx?$/.test(e.name) && /comment-bank|CommentBank|saved_comments/.test(fs.readFileSync(p, "utf8"))) found.push(path.relative(src, p));
    }
  };
  walk(src);
  assert.deepEqual(found.sort(), ["app/api/courses/[id]/comments/route.ts", "components/CommentBank.tsx", "components/GradeDesk.tsx", "components/WorkNotes.tsx", "lib/comment-bank.ts"]);
});
