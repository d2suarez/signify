/**
 * How a grade is worked out. No database here: this runs on the server and,
 * as grades are typed, in the gradebook grid in the browser.
 */

export type Flag = "missing" | "late" | "exempt";
export const FLAGS: Flag[] = ["missing", "late", "exempt"];

import type { ScaleRow } from "./grade-scale";

type HasPoints = { id: string; points: number; categoryId: string | null };
type HasDue = { dueOn: string | null };
type PeriodRange = { startsOn: string; endsOn: string };

/**
 * Which assignments count in a period: those due on a day inside it. One
 * with no due date counts in every period (and in the whole year), and the
 * gradebook warns about it.
 */
export function inPeriod(a: HasDue, p: PeriodRange | null): boolean {
  if (!p || !a.dueOn) return true;
  return a.dueOn >= p.startsOn && a.dueOn <= p.endsOn;
}

export type CalcAssignment = HasPoints;
export type CalcGrade = { score: number | null; flag: Flag | null };

export type CourseGrade = {
  /** 0–100 (or more, with extra credit), unrounded; null when nothing counts yet. */
  percent: number | null;
  /** Category id → that category's percent, for the weighted method. */
  byCategory: Record<string, number | null>;
  counted: number;
  /** Assignments left out by a category's "drop lowest". */
  dropped: string[];
};

export type CalcCategory = { id: string; weight: number; dropLowest?: number };

/** Most a category may drop; the setting is refused past this. */
export const MAX_DROP = 10;

type Counted = { id: string; earned: number; possible: number };

/**
 * Which of a category's counted grades its "drop lowest n" leaves out: the
 * n lowest by percent (a missing zero first; on a tie, the one worth more
 * points, which helps the student most). At least one grade always stays,
 * and extra-credit-only work (worth 0) is never dropped.
 */
export function droppedIds(list: Counted[], n: number): Set<string> {
  const can = list.filter((c) => c.possible > 0);
  const k = Math.min(Math.max(0, Math.floor(n)), can.length - 1, list.length - 1);
  if (k <= 0) return new Set();
  const order = [...can].sort((a, b) => a.earned / a.possible - b.earned / b.possible || b.possible - a.possible || a.id.localeCompare(b.id));
  return new Set(order.slice(0, k).map((c) => c.id));
}

/** What one grade adds: [earned, possible], or null when it doesn't count. */
function contribution(a: CalcAssignment, g: CalcGrade | undefined): [number, number] | null {
  if (!g || g.flag === "exempt") return null;
  if (g.score !== null) return [g.score, a.points];
  if (g.flag === "missing") return [0, a.points];
  return null; // not graded yet
}

/**
 * One student's grade over these assignments.
 * Points: everything earned over everything possible.
 * Weighted: each category's earned/possible, averaged by weight over the
 * categories that have anything graded yet (so an empty category doesn't
 * count as zero). Uncategorized assignments are left out of a weighted
 * grade; the gradebook warns about them.
 */
export function computeGrade(
  assignments: CalcAssignment[],
  grades: Map<string, CalcGrade>,
  opts: { weighted: boolean; categories: CalcCategory[] },
): CourseGrade {
  // What counts, per category ("" = uncategorized), with each category's drops taken out.
  const byCat = new Map<string, Counted[]>();
  for (const a of assignments) {
    const c = contribution(a, grades.get(a.id));
    if (!c) continue;
    const key = a.categoryId ?? "";
    if (!byCat.has(key)) byCat.set(key, []);
    byCat.get(key)!.push({ id: a.id, earned: c[0], possible: c[1] });
  }
  const dropped: string[] = [];
  for (const cat of opts.categories) {
    const list = byCat.get(cat.id);
    if (!list || !cat.dropLowest) continue;
    const out = droppedIds(list, cat.dropLowest);
    if (!out.size) continue;
    dropped.push(...out);
    byCat.set(cat.id, list.filter((c) => !out.has(c.id)));
  }
  const sum = (list: Counted[] = []) => list.reduce((t, c) => [t[0] + c.earned, t[1] + c.possible], [0, 0]);

  if (!opts.weighted) {
    let earned = 0, possible = 0, counted = 0;
    for (const list of byCat.values()) {
      const [e, p] = sum(list);
      earned += e; possible += p; counted += list.length;
    }
    return { percent: possible > 0 ? (earned / possible) * 100 : null, byCategory: {}, counted, dropped };
  }

  const byCategory: Record<string, number | null> = {};
  let total = 0, weights = 0, counted = 0;
  for (const cat of opts.categories) {
    const list = byCat.get(cat.id) ?? [];
    const [earned, possible] = sum(list);
    counted += list.length;
    const pct = possible > 0 ? (earned / possible) * 100 : null;
    byCategory[cat.id] = pct;
    if (pct !== null && cat.weight > 0) { total += pct * cat.weight; weights += cat.weight; }
  }
  return { percent: weights > 0 ? total / weights : null, byCategory, counted, dropped };
}

/** The whole-number percent that is shown and exported (half rounds up). */
export function wholePercent(p: number): number {
  return Math.floor(p + 0.5 + 1e-9);
}

/**
 * The letter (and GPA points) for a percent on a scale (grade-scale.ts):
 * the first row, top down, whose minimum the rounded percent reaches.
 */
export function gradeFor(p: number | null, scale: ScaleRow[]): { letter: string; gpa: number | null } {
  if (p === null) return { letter: "", gpa: null };
  const w = wholePercent(p);
  for (const r of scale) if (w >= r.min) return { letter: r.letter, gpa: r.gpa };
  const last = scale[scale.length - 1];
  return last ? { letter: last.letter, gpa: last.gpa } : { letter: "", gpa: null };
}

export function letterFor(p: number | null, scale: ScaleRow[]): string {
  return gradeFor(p, scale).letter;
}

// ---------- typing grades into the grid ----------

/** How a grade reads in a gradebook cell: "18", "M", "EX", "18 L", "L". */
export function cellText(g: CalcGrade): string {
  if (g.flag === "missing" && g.score === null) return "M";
  if (g.flag === "exempt") return "EX";
  const score = g.score === null ? "" : String(g.score);
  if (g.flag === "late") return score ? `${score} L` : "L";
  return score;
}

/**
 * What a teacher typed in a cell. A number is a score; M is missing, EX (or
 * X) exempt; a trailing L marks it late ("18 L"). Empty clears it. Anything
 * else is null (refused).
 */
export function parseCell(text: string): { score: string; flag: Flag | null } | null {
  const t = text.trim().toLowerCase().replace(",", ".");
  if (t === "") return { score: "", flag: null };
  if (t === "m" || t === "missing") return { score: "", flag: "missing" };
  if (t === "ex" || t === "x" || t === "e" || t === "exempt") return { score: "", flag: "exempt" };
  if (t === "l" || t === "late") return { score: "", flag: "late" };
  const m = /^(\d+(?:\.\d+)?)\s*(l|late)?$/.exec(t);
  if (!m) return null;
  return { score: m[1], flag: m[2] ? "late" : null };
}

/**
 * Where ← or → goes from a gradebook cell: the column to move to, or null to
 * leave the key to the text box. The caret moves inside what is typed first;
 * the cell is left only from its edge, or when all of it is selected (as it
 * is on arriving).
 */
export function sideStep(key: string, at: { start: number; end: number; length: number }, col: number, cols: number): number | null {
  const by = key === "ArrowLeft" ? -1 : key === "ArrowRight" ? 1 : 0;
  if (!by) return null;
  const all = at.start === 0 && at.end === at.length;
  const edge = at.start === at.end && at.start === (by < 0 ? 0 : at.length);
  const to = col + by;
  return (all || edge) && to >= 0 && to < cols ? to : null;
}

/** A score may go above the points (extra credit), up to this many times them. */
export const MAX_SCORE_FACTOR = 10;

/** "" / null / undefined = no score; anything else must be a number in range. */
export function parseScore(v: unknown, points: number): number | null | "bad" {
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return null;
  const n = typeof v === "number" ? v : Number(String(v).trim().replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return "bad";
  if (n > Math.max(points, 1) * MAX_SCORE_FACTOR) return "bad";
  return Math.round(n * 100) / 100;
}
