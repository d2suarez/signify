import crypto from "node:crypto";
import { getDb } from "./db";
import type { Assignment } from "./assignments";
import { configKey, keyForUrl, sebFile, sebSettings, type SebSettings } from "./seb";
import type { Pass, PassClass, PassUser } from "../../lockdown-pass";

/**
 * Locked browser for assessments (migration 048): an option on every quiz
 * and online assignment, off by default. While it is on, a student's work is
 * refused unless the request carries a lockdown pass for that assignment
 * (lockdown-pass.js) or the teacher let that student in without it.
 * access.ts marks the assignment `lockedOut`, and every student write checks
 * it in the lib (assignments.ts workRefused).
 *
 * The way in: a signed-in student makes a launch (one use, short-lived).
 *   seb    a sebs:// link: SEB fetches its settings file, opens the enter
 *          page and shows the Config Key, which must match that file's.
 *   kiosk  a code typed into the Chromebook's exam app, after Google says
 *          the app runs in a managed Chromebook's kiosk.
 */

type Ctx = { tenantId: string; userId: string };
const UUID = /^[0-9a-f-]{36}$/i;
/** No 0/O or 1/I/L, so a code reads the same on paper. */
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const MINUTES = { seb: 10, kiosk: 30 } as const;
export type LaunchKind = keyof typeof MINUTES;

const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
function code(n: number): string {
  return Array.from({ length: n }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join("");
}
export function cleanCode(v: unknown): string {
  return String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);
}

/** Whether the option means anything here: paper work has nothing to lock. */
export function locksDown(a: Pick<Assignment, "kind" | "lockdown">): boolean {
  return a.lockdown && a.kind !== "offline";
}

/** The teacher turns it on or off. The quit code is made the first time and kept. */
export async function setLockdown(ctx: Ctx, id: string, on: boolean): Promise<{ on: boolean; quitCode: string | null } | null> {
  if (!UUID.test(id)) return null;
  const db = await getDb();
  const rows = await db.query(
    `UPDATE assignments SET lockdown = $3::boolean, lockdown_quit = coalesce(lockdown_quit, $4)
      WHERE tenant_id = $1 AND id = $2 AND archived = false AND (kind <> 'offline' OR NOT $3::boolean) RETURNING lockdown, lockdown_quit`,
    [ctx.tenantId, id, on, code(8)]);
  return rows[0] ? { on: !!rows[0].lockdown, quitCode: rows[0].lockdown_quit ? String(rows[0].lockdown_quit) : null } : null;
}

/** A copy from another class has the option on but no quit code of its own yet. */
async function ensureQuitCode(ctx: Ctx, id: string) {
  const db = await getDb();
  await db.query("UPDATE assignments SET lockdown_quit = $3 WHERE tenant_id = $1 AND id = $2 AND lockdown AND lockdown_quit IS NULL", [ctx.tenantId, id, code(8)]);
}

/** For the teacher's card only: the quit code is never part of an Assignment, which students' pages carry. */
export async function lockdownState(ctx: Ctx, id: string): Promise<{ quitCode: string | null; exceptions: string[] }> {
  await ensureQuitCode(ctx, id);
  const db = await getDb();
  const [a, x] = await Promise.all([
    db.query("SELECT lockdown_quit FROM assignments WHERE tenant_id = $1 AND id = $2", [ctx.tenantId, id]),
    db.query("SELECT student_id FROM lockdown_exceptions WHERE tenant_id = $1 AND assignment_id = $2", [ctx.tenantId, id]),
  ]);
  return { quitCode: a[0]?.lockdown_quit ? String(a[0].lockdown_quit) : null, exceptions: x.map((r) => String(r.student_id)) };
}

/** Lets one student of the class in without the locked browser, or not any more. */
export async function setException(ctx: Ctx, id: string, studentId: string, students: Set<string>, allowed: boolean): Promise<boolean> {
  if (!UUID.test(id) || !students.has(studentId)) return false;
  const db = await getDb();
  if (allowed) {
    await db.query(
      `INSERT INTO lockdown_exceptions (tenant_id, assignment_id, student_id, allowed_by)
       SELECT $1, id, $3, $4 FROM assignments WHERE tenant_id = $1 AND id = $2 ON CONFLICT DO NOTHING`,
      [ctx.tenantId, id, studentId, ctx.userId]);
  } else {
    await db.query("DELETE FROM lockdown_exceptions WHERE tenant_id = $1 AND assignment_id = $2 AND student_id = $3", [ctx.tenantId, id, studentId]);
  }
  return true;
}

/** Whether this student (ctx.userId) must be in the locked browser and isn't. `passFor` = the assignment their pass is for. */
export async function isLockedOut(ctx: Ctx, a: Assignment, passFor: string | null): Promise<boolean> {
  if (!locksDown(a) || passFor === a.id) return false;
  const db = await getDb();
  const x = await db.query(
    "SELECT 1 FROM lockdown_exceptions WHERE tenant_id = $1 AND assignment_id = $2 AND student_id = $3", [ctx.tenantId, a.id, ctx.userId]);
  return !x[0];
}

// ---------- launches ----------

const LIVE = "secret_hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now()";

/** ctx.userId is the student. The secret is given back once and kept only as a hash. */
export async function createLaunch(ctx: Ctx, a: Assignment, kind: LaunchKind, person: { user: PassUser; class: PassClass }): Promise<{ secret: string; minutes: number }> {
  await ensureQuitCode(ctx, a.id);
  const db = await getDb();
  const secret = kind === "seb" ? crypto.randomBytes(24).toString("base64url") : code(8);
  await db.query("DELETE FROM lockdown_launches WHERE created_at < now() - interval '1 day'");
  // A new one replaces the student's earlier unused ones.
  await db.query("DELETE FROM lockdown_launches WHERE tenant_id = $1 AND assignment_id = $2 AND student_id = $3 AND used_at IS NULL", [ctx.tenantId, a.id, ctx.userId]);
  await db.query(
    `INSERT INTO lockdown_launches (tenant_id, assignment_id, student_id, kind, secret_hash, person, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, now() + make_interval(mins => $7::int))`,
    [ctx.tenantId, a.id, ctx.userId, kind, hash(secret), JSON.stringify(person), MINUTES[kind]]);
  return { secret, minutes: MINUTES[kind] };
}

export const enterUrl = (origin: string, secret: string) => `${origin}/lockdown/enter?t=${secret}`;

/** The settings file SEB fetches for a launch; remembers its key. Null: no such launch, used, or run out. */
export async function launchFile(secret: string, origin: string): Promise<{ file: string; settings: SebSettings } | null> {
  const db = await getDb();
  const rows = await db.query(
    `SELECT a.lockdown_quit, a.hand_in, a.kind FROM assignments a JOIN lockdown_launches l ON l.assignment_id = a.id
      WHERE l.secret_hash = $1 AND l.kind = 'seb' AND l.used_at IS NULL AND l.expires_at > now() AND a.lockdown AND a.archived = false`,
    [hash(secret)]);
  const a = rows[0];
  if (!a?.lockdown_quit) return null;
  const settings = sebSettings({
    startUrl: enterUrl(origin, secret), quitUrl: `${origin}/lockdown/done`, quitCode: String(a.lockdown_quit),
    files: a.kind === "online" && (a.hand_in === "files" || a.hand_in === "both"),
  });
  await db.query("UPDATE lockdown_launches SET config_key = $2 WHERE secret_hash = $1", [hash(secret), configKey(settings)]);
  return { file: sebFile(settings), settings };
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Uses a launch up (once, even with two requests at the same moment). */
async function use(secret: string, kind: LaunchKind): Promise<Pass | null> {
  const db = await getDb();
  const rows = await db.query(`UPDATE lockdown_launches SET used_at = now() WHERE ${LIVE} RETURNING assignment_id, person`, [hash(secret), kind]);
  if (!rows[0]) return null;
  const p = (typeof rows[0].person === "string" ? JSON.parse(rows[0].person) : rows[0].person) as { user: PassUser; class: PassClass };
  return { assignment: String(rows[0].assignment_id), user: p.user, class: p.class };
}

/**
 * SEB's enter page. `shown` = the keys seen: from SEB's JavaScript API
 * (hashed with the enter page's address) and from its request header
 * (hashed with that request's address). The addresses are the server's own,
 * never the browser's word. One key must be right.
 */
export async function enterSeb(secret: string, shown: { url: string; key: unknown }[]): Promise<{ ok: true; pass: Pass } | { ok: false; reason: "gone" | "not-seb" }> {
  const db = await getDb();
  const rows = await db.query(`SELECT config_key FROM lockdown_launches WHERE ${LIVE}`, [hash(secret), "seb"]);
  if (!rows[0]) return { ok: false, reason: "gone" };
  const want = rows[0].config_key ? String(rows[0].config_key) : "";
  const right = !!want && shown.some((s) => typeof s.key === "string" && same(s.key.toLowerCase(), keyForUrl(s.url, want)));
  if (!right) return { ok: false, reason: "not-seb" };
  const pass = await use(secret, "seb");
  return pass ? { ok: true, pass } : { ok: false, reason: "gone" };
}

/** Whether a Chromebook code is good, without using it up. */
export async function kioskCodeOk(secret: string): Promise<boolean> {
  const db = await getDb();
  return !!(await db.query(`SELECT 1 FROM lockdown_launches WHERE ${LIVE}`, [hash(secret), "kiosk"]))[0];
}

/** Call only after isKiosk (verified-access.ts) said yes. */
export const enterKiosk = (secret: string): Promise<Pass | null> => use(secret, "kiosk");
