/**
 * The Grades page (redesign Phase 4b, canvas NewStudentGrades +
 * NewParentGrades): what it shows above and beside the class rows, worked
 * out from the student's work (family.ts, released grades only). Pure, so
 * tests can check it.
 */
import type { CourseWork, WorkItem } from "./family";
import { addDays } from "./planner";
import { weekday, type Day } from "./calendar";

export type GradesSummary = {
  /** Missing or overdue work, oldest due first. */
  missing: WorkItem[];
  /** Work due Monday to Sunday of this week, and how much of it is already in. */
  dueThisWeek: number;
  dueHandedIn: number;
  /** Grades released in the last seven days, newest first. */
  feedback: WorkItem[];
  /** Course id → how many of its grades are in `feedback`. */
  newByCourse: Record<string, number>;
};

const FEEDBACK_DAYS = 7;
const dueKey = (i: WorkItem) => i.dueAt || i.dueOn || "9999";

export function gradesSummary(work: CourseWork[], today: Day, now = new Date()): GradesSummary {
  const items = work.flatMap((w) => w.items);
  const from = addDays(today, -((weekday(today) + 6) % 7));
  const to = addDays(from, 6);
  const week = items.filter((i) => !!i.dueOn && i.dueOn >= from && i.dueOn <= to);
  const since = now.getTime() - FEEDBACK_DAYS * 86_400_000;
  const feedback = items
    .filter((i) => i.status === "graded" && i.gradedAt && Date.parse(i.gradedAt) >= since)
    .sort((a, b) => (b.gradedAt || "").localeCompare(a.gradedAt || ""));
  const newByCourse: Record<string, number> = {};
  for (const f of feedback) newByCourse[f.courseId] = (newByCourse[f.courseId] || 0) + 1;
  return {
    missing: items.filter((i) => i.status === "missing" || i.status === "overdue").sort((a, b) => dueKey(a).localeCompare(dueKey(b))),
    dueThisWeek: week.length,
    dueHandedIn: week.filter((i) => i.status === "handedIn" || i.status === "graded" || i.status === "exempt").length,
    feedback,
    newByCourse,
  };
}

/**
 * How many of a level bar's segments are filled: the level rounded to the
 * nearest whole level, between 0 and the scale's top. No level = none.
 */
export function levelFill(level: number | null, top: number): number {
  if (level === null || !Number.isFinite(level) || top < 1) return 0;
  return Math.max(0, Math.min(top, Math.round(level)));
}

/** The person a parent (or a student who is also a parent) is looking at: `?who=` if it's theirs, else the first. */
export function pickPerson<T extends { id: string }>(people: T[], who: string | undefined): T | null {
  return people.find((p) => p.id === who) ?? people[0] ?? null;
}
