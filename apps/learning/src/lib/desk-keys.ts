/**
 * The grading screen's keys (GradeDesk), no browser and no React. Letters and
 * digits work only outside text boxes, and a teacher can turn them off
 * (WCAG 2.1.4); the keys inside the score box and Ctrl/Cmd+Enter always work.
 */

export type DeskKey =
  | { do: "next" | "previous" | "todo" | "save" | "score" | "comment" | "bank" | "work" | "rubric" | "help" }
  | { do: "flag"; flag: "missing" | "late" | "exempt" }
  | { do: "level"; key: string };

const LETTERS: Record<string, DeskKey> = {
  n: { do: "next" }, p: { do: "previous" }, u: { do: "todo" }, s: { do: "save" },
  g: { do: "score" }, c: { do: "comment" }, b: { do: "bank" }, w: { do: "work" }, r: { do: "rubric" }, "?": { do: "help" },
  m: { do: "flag", flag: "missing" }, l: { do: "flag", flag: "late" }, x: { do: "flag", flag: "exempt" },
};

/** What a key pressed outside a text box does, or null. Caps Lock makes no difference. */
export function deskKey(key: string): DeskKey | null {
  if (/^[0-9]$/.test(key)) return { do: "level", key };
  const k = key.toLowerCase();
  return Object.hasOwn(LETTERS, k) ? LETTERS[k] : null;
}

/**
 * The digit that picks each level of a rubric row: its points, when every
 * level in the row is worth a different whole number from 0 to 9; otherwise
 * its place in the row (1 = the first).
 */
export function levelKeys(levels: { points: number }[]): string[] {
  const points = levels.map((l) => l.points);
  const byPoints = points.every((p) => Number.isInteger(p) && p >= 0 && p <= 9) && new Set(points).size === points.length;
  return points.map((p, i) => String(byPoints ? p : i + 1));
}
