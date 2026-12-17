import { test } from "node:test";
import assert from "node:assert/strict";
import { DeskStore, nextToGrade, readScore, type After, type DeskPerson, type SaveAnswer, type SaveJob } from "../src/lib/desk-store";
import type { Grade } from "../src/lib/grades";

/** The grading screen's rules (gradebook plan step 2): nothing typed is lost, and nothing lands on the wrong student. */

const person = (id: string, more: Partial<DeskPerson> = {}): DeskPerson => ({
  id, name: id.toUpperCase(), submittedAt: "2026-10-01T12:00:00Z", score: null, flag: null, comment: "", rubric: null, levels: null, lateOverride: null, ...more,
});
const stored = (job: SaveJob): Grade => ({
  assignmentId: "a", studentId: job.studentId, score: job.score === "" ? null : Number(job.score), flag: job.flag, comment: job.form.comment.trim(),
  rubric: job.form.sel, levels: job.form.levels, lateOverride: job.late, parts: job.form.marks,
} as unknown as Grade);

/** A desk whose server answers only when told to. */
function desk(students: DeskPerson[], o: { after?: After; review?: boolean; closed?: boolean; start?: string } = {}) {
  const sent: SaveJob[] = [];
  const waiting: ((a: SaveAnswer) => void)[] = [];
  const store = new DeskStore<DeskPerson>(students, o.start ?? students[0].id, {
    points: 20, closed: !!o.closed, paper: false, review: !!o.review, after: o.after ?? "next",
    send: (job) => { sent.push(job); return new Promise((r) => waiting.push(r)); },
  });
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const ok = async (more: Partial<Extract<SaveAnswer, { ok: true }>> = {}) => {
    const job = sent[sent.length - waiting.length];
    waiting.shift()!({ ok: true, grades: job.grade ? Object.fromEntries(job.ids.map((id) => [id, { ...stored(job), studentId: id }])) : {}, ...more });
    await tick();
  };
  const no = async (error: "failed" | "closed" | "roster" | "bad-score" = "failed") => { waiting.shift()!({ ok: false, error }); await tick(); };
  const scores = () => Object.fromEntries(store.get().students.map((s) => [s.id, s.score]));
  return { store, sent, ok, no, scores };
}

test("desk: a score typed right after Enter is the next student's, however slow the server is", async () => {
  const { store, sent, ok, scores } = desk([person("ana"), person("ben"), person("cy")]);
  store.edit({ score: "16" });
  assert.equal(store.save({ move: true }), true);
  // The server hasn't answered, and Ben's empty form is already there.
  assert.equal(store.get().id, "ben");
  assert.equal(store.get().form.score, "");
  store.edit({ score: "1" });
  store.edit({ score: "15" });
  store.save({ move: true });
  assert.equal(store.get().id, "cy");
  assert.deepEqual(sent.map((j) => [j.studentId, j.score]), [["ana", "16"]], "one save at a time");
  store.edit({ score: "9" });
  await ok();
  assert.equal(store.get().form.score, "9", "an answer about someone else never touches what is being typed");
  await ok();
  assert.deepEqual(sent.map((j) => [j.studentId, j.score]), [["ana", "16"], ["ben", "15"]]);
  assert.deepEqual(scores(), { ana: 16, ben: 15, cy: null });
  assert.deepEqual(store.get().said, { kind: "saved", name: "BEN", score: 15, flag: null });
});

test("desk: opening another student saves what was changed first", async () => {
  const { store, sent, ok, scores } = desk([person("ana", { score: 12 }), person("ben"), person("cy")]);
  store.edit({ comment: "Good start" });
  assert.equal(store.go("cy"), true);
  assert.equal(store.get().id, "cy");
  assert.equal(store.get().form.comment, "");
  assert.deepEqual(sent.map((j) => [j.studentId, j.score, j.form.comment]), [["ana", "12", "Good start"]]);
  await ok();
  assert.equal(store.get().students[0].comment, "Good start");
  // Nothing changed: nothing sent.
  store.go("ben");
  store.go("ana");
  assert.equal(sent.length, 1);
  assert.equal(store.get().form.comment, "Good start");
  assert.deepEqual(scores(), { ana: 12, ben: null, cy: null });
});

test("desk: a score that can't be read keeps the teacher where they are, with what they typed", () => {
  const { store, sent } = desk([person("ana"), person("ben")]);
  store.edit({ score: "16x" });
  assert.equal(store.go("ben"), false);
  assert.equal(store.save({ move: true }), false);
  assert.equal(store.get().id, "ana");
  assert.equal(store.get().form.score, "16x");
  assert.equal(store.get().error, "bad-score");
  assert.equal(sent.length, 0);
});

test("desk: a save that fails after moving on says whose it was and brings back what was typed", async () => {
  const { store, sent, no, ok, scores } = desk([person("ana", { score: 10 }), person("ben")]);
  store.edit({ score: "16", comment: "Clear claim" });
  store.save({ move: true });
  store.edit({ score: "7" });
  await no();
  assert.deepEqual(scores(), { ana: 10, ben: null }, "the list shows what the server really has");
  assert.deepEqual(store.get().failed, [{ id: "ana", name: "ANA", error: "failed" }]);
  assert.equal(store.get().form.score, "7", "Ben's form is untouched");
  assert.equal(store.unsaved(), true);
  store.go("ana");
  assert.equal(store.get().form.score, "16");
  assert.equal(store.get().form.comment, "Clear claim");
  assert.equal(store.get().error, "failed");
  assert.deepEqual(store.get().failed, []);
  await ok(); // Ben's 7
  store.save({ move: false });
  await ok();
  assert.deepEqual(sent.map((j) => [j.studentId, j.score]), [["ana", "16"], ["ben", "7"], ["ana", "16"]]);
  assert.deepEqual(scores(), { ana: 16, ben: 7 });
  assert.equal(store.unsaved(), false);
});

test("desk: a failed save of the open student puts the form back, unless something newer was typed", async () => {
  const { store, no } = desk([person("ana", { score: 10 }), person("ben")]);
  store.edit({ score: "16" });
  store.save({ move: false });
  await no("closed");
  assert.equal(store.get().form.score, "16");
  assert.equal(store.get().error, "closed");
  assert.equal(store.dirty(), true);
  store.save({ move: false });
  store.edit({ score: "17" });
  await no();
  assert.equal(store.get().form.score, "17");
});

test("desk: leaving the page saves first, and says when something is still not saved", async () => {
  const { store, sent, ok, no } = desk([person("ana"), person("ben")]);
  store.edit({ score: "16" });
  const left = store.leave();
  assert.equal(sent.length, 1);
  await ok();
  assert.equal(await left, true);
  store.edit({ score: "15" });
  const again = store.leave();
  await no();
  assert.equal(await again, false);
  store.edit({ score: "nope" });
  assert.equal(await store.leave(), false);
});

test("desk: a group's grade shows on every member and moves past them; one member alone changes only theirs", async () => {
  const group = { name: "Red", ids: ["ana", "ben"] };
  const { store, sent, ok, no, scores } = desk([person("ana", { group }), person("ben", { group }), person("cy")]);
  store.edit({ score: "18" });
  store.save({ move: true });
  assert.equal(store.get().id, "cy");
  assert.deepEqual(scores(), { ana: 18, ben: 18, cy: null });
  assert.equal(sent[0].group, true);
  await ok();
  store.go("ben");
  store.edit({ score: "12", whole: false });
  store.save({ move: false });
  assert.equal(sent[1].group, false);
  await ok();
  assert.deepEqual(scores(), { ana: 18, ben: 12, cy: null });
  // Refused while another member is open: their form goes back too, so leaving them sends nothing.
  store.go("ana");
  store.edit({ score: "5" });
  store.go("ben");
  assert.equal(store.get().form.score, "5");
  await no();
  assert.equal(store.get().form.score, "12");
  assert.equal(store.dirty(), false);
});

test("desk: work whose grade wasn't saved is never marked reviewed; a grade saved without its mark says so", async () => {
  const { store, sent, ok, no } = desk([person("ana"), person("ben")], { review: true });
  store.edit({ score: "16" });
  store.save({ move: false });
  store.save({ move: true, review: true });
  await no();
  assert.equal(sent.length, 1, "the waiting 'reviewed' was dropped");
  assert.equal(store.get().students[0].reviewedAt ?? null, null);
  assert.equal(store.get().failed[0].id, "ana");
  store.go("ana");
  store.save({ move: true, review: true });
  await ok({ reviewError: "roster" });
  assert.equal(store.get().students[0].score, 16);
  assert.equal(store.get().students[0].reviewedAt ?? null, null);
  assert.deepEqual(store.get().failed, [{ id: "ana", name: "ANA", error: "roster" }]);
});

test("desk: in a closed period nothing is ever changed", () => {
  const { store, sent } = desk([person("ana", { score: 10 }), person("ben")], { closed: true });
  store.edit({ score: "16" });
  assert.equal(store.dirty(), false);
  store.go("ben");
  assert.equal(sent.length, 0);
  assert.equal(store.get().students[0].score, 10);
});

test("desk: the score box takes the gradebook's own words", () => {
  assert.deepEqual(readScore({ score: "18 L", flag: "" }, 20), { score: 18, flag: "late" });
  assert.deepEqual(readScore({ score: "ex", flag: "" }, 20), { score: null, flag: "exempt" });
  assert.deepEqual(readScore({ score: "15,5", flag: "late" }, 20), { score: 15.5, flag: "late" });
  assert.deepEqual(readScore({ score: "", flag: "missing" }, 20), { score: null, flag: "missing" });
  assert.equal(readScore({ score: "-1", flag: "" }, 20), null);
  assert.equal(readScore({ score: "9999", flag: "" }, 20), null);
});

test("desk: the next one to grade goes round the list and skips what isn't handed in", () => {
  const list = [person("ana"), person("ben", { submittedAt: null }), person("cy", { score: 3 }), person("di")];
  const o = { paper: false, review: false };
  assert.equal(nextToGrade(list, "ana", new Set(["ana"]), o), "di");
  assert.equal(nextToGrade(list, "di", new Set(["di"]), o), "ana");
  assert.equal(nextToGrade(list, "cy", new Set(["ana", "di"]), o), undefined);
  assert.equal(nextToGrade(list, "ana", new Set(["ana"]), { paper: true, review: false }), "ben");
});
