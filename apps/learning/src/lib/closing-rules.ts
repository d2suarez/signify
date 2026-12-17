/**
 * Closing a grading period: the rules, with no database (tests and the
 * browser may use them). Desmond, 2026-12-17: quarter grades are locked, a
 * school admin may override, the earlier state is kept with who and why.
 *
 * - A period may close once its last day has come.
 * - Work belongs to a closed period by its due date. Work with no due date
 *   counts in every period: the final holds it as it stood at closing, it
 *   stays editable, and changing it later never moves a saved final.
 * - Closing a period closes the open ones inside it first (a semester, its
 *   quarters). Opening a class again for one opens the closed periods that
 *   share those days too, or the work would still be locked by the semester.
 * - Automatic closing is off until the school turns it on, and then only
 *   ever closes a period whose grace window ends that day or later.
 */

import { addDays } from "./planner";
import type { Period } from "./periods";

type Range = Pick<Period, "id" | "startsOn" | "endsOn">;

export const CLOSING_LIMITS = { graceDays: 60, reopenDays: 60, reason: 500, percent: 200 };
export const DEFAULT_REOPEN_DAYS = 3;

/** The school's choices. `changedOn` = the school day they last changed (null = never). */
export type ClosingSettings = { graceDays: number; auto: boolean; changedOn: string | null };
export const DEFAULT_CLOSING: ClosingSettings = { graceDays: 7, auto: false, changedOn: null };

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeClosing(input: unknown): ClosingSettings {
  const v = (typeof input === "string" ? JSON.parse(input) : input ?? {}) as Record<string, unknown>;
  const n = Math.floor(Number(v.graceDays));
  const given = Number.isFinite(n) && String(v.graceDays ?? "").trim() !== "";
  return {
    graceDays: given ? Math.min(CLOSING_LIMITS.graceDays, Math.max(0, n)) : DEFAULT_CLOSING.graceDays,
    auto: v.auto === true,
    changedOn: typeof v.changedOn === "string" && DAY.test(v.changedOn) ? v.changedOn : null,
  };
}

/** The last day teachers have to finish a period's grades. */
export const lastGraceDay = (p: Pick<Period, "endsOn">, s: Pick<ClosingSettings, "graceDays">) => addDays(p.endsOn, s.graceDays);

/**
 * Whether automatic closing should close a period today: the whole last
 * grace day has passed, and it was not already past when the school turned
 * this on (or changed it), or when the period's dates were set.
 */
export function autoCloses(p: Pick<Period, "endsOn">, datesSetOn: string | null, s: ClosingSettings, today: string): boolean {
  if (!s.auto || !s.changedOn) return false;
  const last = lastGraceDay(p, s);
  return today > last && last >= s.changedOn && (!datesSetOn || last >= datesSetOn);
}

const days = (p: Range) => Date.parse(`${p.endsOn}T12:00:00Z`) - Date.parse(`${p.startsOn}T12:00:00Z`);
const holds = (a: Range, b: Range) => a.startsOn <= b.startsOn && b.endsOn <= a.endsOn;

function under(all: Period[], id: string, top: string): boolean {
  const by = new Map(all.map((p) => [p.id, p]));
  for (let p = by.get(id), n = 0; p?.parentId && n < 10; p = by.get(p.parentId), n++) if (p.parentId === top) return true;
  return false;
}

/** Shortest first, so a quarter always comes before its semester. */
export const shortestFirst = <T extends Range>(list: T[]): T[] =>
  [...list].sort((a, b) => days(a) - days(b) || a.startsOn.localeCompare(b.startsOn));

/** The periods inside a period's days (nested in it, or shorter and within), shortest first; not itself. */
export function inside(all: Period[], p: Range): Period[] {
  return shortestFirst(all.filter((x) => x.id !== p.id && holds(p, x) && (days(x) < days(p) || under(all, x.id, p.id))));
}

/** The periods that share a period's days: itself, what it holds and what holds it. */
export function around(all: Period[], p: Range): Period[] {
  return all.filter((x) => holds(x, p) || holds(p, x));
}

/** The shortest of these periods a day falls in (a quarter before its semester). */
export function shortestOn<T extends Range>(list: T[], day: string | null): T | null {
  return day ? shortestFirst(list.filter((p) => day >= p.startsOn && day <= p.endsOn))[0] ?? null : null;
}

/** A required reason: trimmed, or null when there is nothing in it. */
export function cleanReason(v: unknown): string | null {
  const s = String(v ?? "").replace(/\s+/g, " ").trim().slice(0, CLOSING_LIMITS.reason);
  return s || null;
}

/** An admin's percent for a final: a number, null for "no grade", or "bad". */
export function parsePercent(v: unknown): number | null | "bad" {
  const t = String(v ?? "").trim().replace(/%$/, "").trim().replace(",", ".");
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= CLOSING_LIMITS.percent ? Math.round(n * 100) / 100 : "bad";
}

export type Exported = Record<string, { whole: number | null; letter: string }>;

/** Whether what the FACTS file said about a student is no longer their final. */
export function changedSince(exported: Exported | null, studentId: string, now: { whole: number | null; letter: string }): boolean {
  if (!exported) return false;
  const was = exported[studentId] ?? { whole: null, letter: "" };
  return was.whole !== now.whole || was.letter !== now.letter;
}
