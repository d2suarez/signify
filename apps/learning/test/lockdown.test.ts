import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import crypto from "node:crypto";
import { openPglite, migrate, useDb, type Db } from "../src/lib/db";
import { myCourses } from "../src/lib/courses";
import { createAssignment, getAssignment, saveAssignment, saveDraft, setHandedIn, workRefused, type Assignment } from "../src/lib/assignments";
import {
  cleanCode, createLaunch, enterKiosk, enterSeb, enterUrl, isLockedOut, kioskCodeOk, launchFile, lockdownState, locksDown, setException, setLockdown,
} from "../src/lib/lockdown";
import { configKey, keyForUrl, sebFile, sebJson, sebSettings } from "../src/lib/seb";
import { _resetForTests, extensionId, isKiosk, kioskChallenge, kioskReady } from "../src/lib/verified-access";
import { attemptsOf, saveAttempt, startAttempt, studentQuiz } from "../src/lib/quiz-store";
import { cookie, passAllows, passFrom, readPass, signPass } from "../lockdown-pass";

// The locked browser (migration 048): the option, the ways in, the pass, and every student write refused outside it.

let db: Db;
const T = { tenantId: "school-a", userId: "t1" };
const S = { tenantId: "school-a", userId: "s1" };
const HERE = "https://learn.example.org";
const person = { user: { id: "s1", email: "ana@example.org", name: "Ana" }, class: { id: "ld-1", name: "AP Micro", role: "student" } };
let course = "";

before(async () => {
  db = await openPglite("memory://");
  await migrate(db, path.join(__dirname, "..", "migrations"));
  useDb(db);
  [course] = (await myCourses("school-a", [{ id: "ld-1", name: "AP Micro", role: "teacher" }], "t1")).map((c) => c.id);
});
after(() => { db.close(); });

async function make(input: Record<string, unknown> = {}): Promise<Assignment> {
  const a = await createAssignment(T, course, { title: "Essay", kind: input.kind as string | undefined });
  const r = await saveAssignment(T, a.id, { baseVersion: a.version, published: true, ...input });
  assert.ok(r.ok);
  return r.ok ? r.assignment : a;
}
const fresh = async (a: Assignment) => (await getAssignment(T, a.id))!;
const QUIZ = {
  items: [{ identifier: "q1", kind: "truefalse", prompt: "2+2 is 4?", points: 1, correct: ["true"] }],
  settings: { attempts: 2, results: "on-hand-in" },
};

test("option: off by default, on for any quiz or online assignment, never paper, never another school's", async () => {
  const a = await make();
  assert.equal(a.lockdown, false);
  const r = await setLockdown(T, a.id, true);
  assert.ok(r?.on);
  assert.match(r!.quitCode!, /^[A-HJKMNP-Z2-9]{8}$/);
  const b = await fresh(a);
  assert.ok(locksDown(b));
  assert.equal(b.version, a.version, "an open editor's version is untouched");
  assert.ok(!JSON.stringify(b).includes(r!.quitCode!), "the quit code is never in an assignment");
  await setLockdown(T, a.id, false);
  assert.equal((await setLockdown(T, a.id, true))!.quitCode, r!.quitCode, "the code stays the same");
  assert.equal(await setLockdown({ tenantId: "school-b", userId: "x" }, a.id, false), null);
  const paper = await make({ kind: "offline" });
  assert.equal(await setLockdown(T, paper.id, true), null);
});

test("locked out: only without a pass for this assignment and without the teacher's OK", async () => {
  const a = await make();
  assert.equal(await isLockedOut(S, a, null), false, "the option is off");
  await setLockdown(T, a.id, true);
  const b = await fresh(a);
  assert.equal(await isLockedOut(S, b, null), true);
  assert.equal(await isLockedOut(S, b, crypto.randomUUID()), true, "a pass for something else");
  assert.equal(await isLockedOut(S, b, b.id), false);
  const inClass = new Set(["s1", "s2"]);
  assert.equal(await setException(T, a.id, "stranger", inClass, true), false);
  assert.ok(await setException(T, a.id, "s1", inClass, true));
  assert.equal(await isLockedOut(S, b, null), false);
  assert.equal(await isLockedOut({ ...S, userId: "s2" }, b, null), true, "only that student");
  assert.deepEqual((await lockdownState(T, a.id)).exceptions, ["s1"]);
  await setException(T, a.id, "s1", inClass, false);
  assert.equal(await isLockedOut(S, b, null), true);
});

test("writing: refused outside, taken inside", async () => {
  const a = await make();
  await setLockdown(T, a.id, true);
  const inside = await fresh(a);
  const outside = { ...inside, lockedOut: true };
  assert.equal(workRefused(outside), "lockdown");
  assert.deepEqual(await saveDraft(S, outside, { baseVersion: 0, body: "hi" }), { ok: false, reason: "lockdown" });
  const r = await saveDraft(S, inside, { baseVersion: 0, body: "hi" });
  assert.ok(r.ok);
  assert.deepEqual(await setHandedIn(S, outside, true, 1), { ok: false, reason: "lockdown" });
  assert.ok((await setHandedIn(S, inside, true, 1)).ok);
});

test("quiz: no question leaves the locked browser, and an open attempt waits", async () => {
  const a = await make({ kind: "quiz", quiz: QUIZ });
  await setLockdown(T, a.id, true);
  const inside = await fresh(a);
  const outside = { ...inside, lockedOut: true };
  assert.deepEqual(await startAttempt(S, outside), { ok: false, reason: "lockdown" });
  const s = await startAttempt(S, inside);
  assert.ok(s.ok);
  if (!s.ok) return;
  const save = { baseVersion: s.attempt.version, responses: { q1: "true" }, handIn: true };
  assert.deepEqual(await saveAttempt(S, outside, s.attempt.id, save), { ok: false, reason: "lockdown" });
  assert.equal((await attemptsOf(S, a.id, "s1"))[0].submittedAt, null, "still open");
  assert.ok(!JSON.stringify(await studentQuiz(S, outside)).includes("2+2"));
  assert.ok(JSON.stringify(await studentQuiz(S, inside)).includes("2+2"));
  assert.ok((await saveAttempt(S, inside, s.attempt.id, save)).ok);
  const view = await studentQuiz(S, outside);
  assert.equal(view!.attempts.length, 1);
  assert.equal(view!.attempts[0].results, null, "an attempt is left, so its questions stay inside");
  assert.ok(JSON.stringify(await studentQuiz(S, { ...outside, gradesReleased: true })).includes("2+2"), "once released they show");
});

test("SEB: the settings file, its key, one use, and nothing without the key", async () => {
  const a = await make();
  const on = await setLockdown(T, a.id, true);
  const { secret } = await createLaunch(S, await fresh(a), "seb", person);
  const url = enterUrl(HERE, secret);
  assert.deepEqual(await enterSeb(secret, [{ url, key: "" }]), { ok: false, reason: "not-seb" }, "before the file was fetched there is no key");
  const made = await launchFile(secret, HERE);
  assert.ok(made);
  assert.ok(made!.file.includes(`<key>startURL</key><string>${url}</string>`));
  assert.ok(!made!.file.includes(on!.quitCode!), "the quit code is only there hashed");
  assert.equal(made!.settings.hashedQuitPassword, crypto.createHash("sha256").update(on!.quitCode!).digest("hex"));
  const good = keyForUrl(url, configKey(made!.settings));
  assert.equal(await launchFile("nonsense", HERE), null);
  assert.deepEqual(await enterSeb(secret, [{ url, key: "0".repeat(64) }, { url, key: undefined }]), { ok: false, reason: "not-seb" });
  assert.deepEqual(await enterSeb(secret, [{ url: `${HERE}/other`, key: good }]), { ok: false, reason: "not-seb" }, "a key for another address");
  assert.equal(await kioskCodeOk(secret), false, "never a Chromebook code");
  const r = await enterSeb(secret, [{ url, key: good }]);
  assert.ok(r.ok && r.pass.assignment === a.id && r.pass.user.id === "s1" && r.pass.class.id === "ld-1");
  assert.deepEqual(await enterSeb(secret, [{ url, key: good }]), { ok: false, reason: "gone" }, "once only");
});

test("launches: a new one ends the old, they run out, and codes forgive typing", async () => {
  const a = await make();
  await setLockdown(T, a.id, true);
  const b = await fresh(a);
  const one = await createLaunch(S, b, "kiosk", person);
  const two = await createLaunch(S, b, "kiosk", person);
  assert.equal(await kioskCodeOk(one.secret), false);
  assert.equal(cleanCode(` ${two.secret.slice(0, 4).toLowerCase()} ${two.secret.slice(4)} `), two.secret);
  assert.ok(await kioskCodeOk(two.secret));
  assert.equal((await enterKiosk(two.secret))!.assignment, a.id);
  assert.equal(await enterKiosk(two.secret), null);
  const late = await createLaunch(S, b, "kiosk", person);
  await db.query("UPDATE lockdown_launches SET expires_at = now() - interval '1 second'");
  assert.equal(await enterKiosk(late.secret), null);
  assert.ok(!JSON.stringify(await db.query("SELECT secret_hash FROM lockdown_launches")).includes(late.secret), "kept only as a hash");
});

test("config key: SEB's own rules", () => {
  assert.equal(sebJson({ b: 1, A: "x y", a: { }, c: [true, { z: "", d: 2 }] }), '{"A":"x y","b":1,"c":[true,{"d":2,"z":""}]}');
  assert.equal(configKey({ a: 1, originatorVersion: "SEB_1" }), configKey({ a: 1 }));
  assert.equal(keyForUrl("https://x/y?t=1#top", "k"), keyForUrl("https://x/y?t=1", "k"));
  const s = sebSettings({ startUrl: `${HERE}/a?x=1&y=2`, quitUrl: `${HERE}/q`, quitCode: "C", files: false });
  assert.ok(sebFile(s).includes("x=1&amp;y=2"));
  assert.equal(sebSettings({ startUrl: HERE, quitUrl: HERE, quitCode: "C", files: true }).allowDownUploads, true);
});

test("pass: signed, tied to the browser, six hours, one assignment's pages only", () => {
  const id = crypto.randomUUID(), other = crypto.randomUUID();
  const pass = { assignment: id, ...person };
  const v = signPass(pass, "SEB/3", "secret");
  assert.equal(readPass(v, "SEB/3", "secret")!.user.id, "s1");
  assert.equal(readPass(v, "Chrome", "secret"), null);
  assert.equal(readPass(v, "SEB/3", "another"), null);
  const [body, sig] = v.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), assignment: other })).toString("base64url");
  assert.equal(readPass(`${forged}.${sig}`, "SEB/3", "secret"), null);
  const now = Date.now;
  Date.now = () => now() + 6 * 3600_000 + 1000;
  try { assert.equal(readPass(v, "SEB/3", "secret"), null); } finally { Date.now = now; }
  process.env.LEARNING_LOCKDOWN_SECRET = "secret";
  assert.equal(passFrom(`a=1; sl_lockdown=${v}`, "SEB/3")!.assignment, id);
  assert.equal(passFrom("a=1", "SEB/3"), null);
  delete process.env.LEARNING_LOCKDOWN_SECRET;
  assert.ok(cookie(v, true).includes("HttpOnly") && cookie(v, true).includes("Secure") && cookie("", false).includes("Max-Age=0"));
  assert.ok(v.length < 3000, "fits in a cookie");

  for (const p of [`/assignments/${id}`, `/api/assignments/${id}/quiz`, "/api/prefs", "/_next/static/x.js"]) assert.ok(passAllows(pass, p, "GET"), p);
  assert.ok(passAllows(pass, `/api/assignments/${id}/submission`, "PUT"));
  for (const p of ["/", `/assignments/${other}`, `/assignments/${id}/results`, `/api/assignments/${id}`, `/api/assignments/${other}/quiz`, "/auth/login", "/messages", "/grades", "/api/lockdown/enter"]) {
    assert.ok(!passAllows(pass, p, "GET"), p);
  }
  assert.ok(!passAllows(pass, "/files/x", "POST"));
});

test("Chromebook: off until set up, and only Google's clear yes counts", async () => {
  assert.equal(kioskReady(), false);
  assert.equal(await isKiosk("x"), "failed", "not set up is never a yes");
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  process.env.LOCKDOWN_EXTENSION_ID = "a".repeat(32);
  process.env.LOCKDOWN_GOOGLE_KEY = JSON.stringify({ client_email: "exam@example.org", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
  const real = globalThis.fetch;
  let verify = 200;
  const asked: string[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    asked.push(`${url} ${init.body ?? ""}`);
    if (url.includes("oauth2")) return Response.json({ access_token: "tok", expires_in: 3600 });
    if (url.endsWith(":generate")) return Response.json({ challenge: "Y2g=" });
    return new Response("{}", { status: verify });
  }) as typeof fetch;
  try {
    assert.ok(kioskReady() && extensionId());
    assert.equal(await kioskChallenge(), "Y2g=");
    assert.equal(await isKiosk("signed"), "yes");
    assert.ok(asked.at(-1)!.includes('"expectedIdentity":"KIOSK_MODE"'));
    assert.equal(asked.filter((x) => x.includes("oauth2")).length, 1, "the token is kept");
    verify = 404; assert.equal(await isKiosk("signed"), "no");
    verify = 403; assert.equal(await isKiosk("signed"), "no");
    verify = 503; assert.equal(await isKiosk("signed"), "failed");
    assert.equal(await isKiosk(undefined), "no");
  } finally {
    globalThis.fetch = real; _resetForTests();
    delete process.env.LOCKDOWN_EXTENSION_ID; delete process.env.LOCKDOWN_GOOGLE_KEY;
  }
});
