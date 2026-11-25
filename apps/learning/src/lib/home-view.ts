import type { CourseWork, WorkItem } from "./family";
import type { StudentTask } from "./tasks";
import type { TeacherTask } from "./tasks";
import type { Post } from "./updates";

/**
 * The redesigned home pages' pure parts (canvas boards NewTeacherHome,
 * NewStudentHome, NewParentHome): the greeting, the teacher's To do cards,
 * the student's "Your work" list and each child's card. No database here,
 * so the tests can check every rule.
 */

const DAY = 86_400_000;

/** Morning before 12, afternoon before 17, evening after (the school's own hour). */
export function greeting(hour: number): "homeMorning" | "homeAfternoon" | "homeEvening" {
  return hour < 12 ? "homeMorning" : hour < 17 ? "homeAfternoon" : "homeEvening";
}

/** The hour now in a time zone (0–23). */
export function hourIn(timeZone: string, now = new Date()): number {
  const h = Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now));
  return Number.isFinite(h) ? h % 24 : 12;
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

/** The teacher's "To grade" card: how many hand-ins wait, and how long the oldest has (by due date). */
export function toGrade(grade: TeacherTask[], now = new Date()): { count: number; oldestDays: number | null } {
  let count = 0;
  let oldest: number | null = null;
  for (const t of grade) {
    if (t.kind !== "grade") continue;
    count += t.count;
    if (t.dueAt) {
      const days = Math.floor((now.getTime() - new Date(t.dueAt).getTime()) / DAY);
      if (days >= 0 && (oldest === null || days > oldest)) oldest = days;
    }
  }
  return { count, oldestDays: oldest };
}

/** Unread updates per class (a post sent to several classes counts in each). */
export function newByCourse(posts: Post[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of posts) for (const pl of p.places) {
    if (pl.unread && pl.courseId) out.set(pl.courseId, (out.get(pl.courseId) ?? 0) + 1);
  }
  return out;
}

export type WorkWhen = "late" | "missing" | "today" | "due";
export type WorkAction = "handIn" | "startQuiz" | "keepGoing" | "open";
export type WorkRow = StudentTask & { when: WorkWhen; action: WorkAction; quiz: boolean };

/**
 * The student's "Your work" list: late and missing first, then what's due,
 * each with its one button (Hand in for late work, Start quiz, Keep going
 * for a saved draft, Open otherwise). `today` is the school's YYYY-MM-DD.
 */
export function workRows(tasks: { overdue: StudentTask[]; upcoming: StudentTask[] }, work: CourseWork[], today: string, timeZone: string, limit = 6): WorkRow[] {
  const items = new Map(work.flatMap((w) => w.items).map((i) => [i.id, i]));
  const dayOf = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
  const row = (t: StudentTask, late: boolean): WorkRow => {
    const quiz = items.get(t.id)?.kind === "quiz";
    const when: WorkWhen = t.status === "missing" ? "missing" : late ? "late" : t.dueAt && dayOf(t.dueAt) === today ? "today" : "due";
    const action: WorkAction = late ? (quiz ? "startQuiz" : "handIn") : quiz ? "startQuiz" : t.status === "working" ? "keepGoing" : "open";
    return { ...t, when, action, quiz };
  };
  return [...tasks.overdue.map((t) => row(t, true)), ...tasks.upcoming.map((t) => row(t, false))].slice(0, limit);
}

/** The newest released grade from the last week (the "New feedback" card), or null. */
export function newestFeedback(work: CourseWork[], now = new Date()): WorkItem | null {
  const weekAgo = now.getTime() - 7 * DAY;
  let best: WorkItem | null = null;
  for (const i of work.flatMap((w) => w.items)) {
    if (i.status !== "graded" || i.score === null || !i.gradedAt) continue;
    const at = new Date(i.gradedAt).getTime();
    if (at < weekAgo) continue;
    if (!best || at > new Date(best.gradedAt!).getTime()) best = i;
  }
  return best;
}

export type ChildCard = {
  missing: number;
  dueThisWeek: number;
  latest: WorkItem | null;
  /** The one line under the tiles: the first missing piece of work, or the next thing due, or nothing to do. */
  note: { kind: "missing"; item: WorkItem } | { kind: "next"; item: WorkItem } | { kind: "clear" };
};

/** One child's card on the parent home, from the same work the This week page uses. */
export function childCard(work: CourseWork[], week: { dueThisWeek: WorkItem[] }, now = new Date()): ChildCard {
  const items = work.flatMap((w) => w.items);
  const missing = items.filter((i) => i.status === "missing" || i.status === "overdue")
    .sort((a, b) => (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9"));
  const open = week.dueThisWeek.filter((i) => i.status === "notStarted" || i.status === "working" || i.status === "inClass");
  const graded = items.filter((i) => i.status === "graded" && i.score !== null && i.gradedAt)
    .sort((a, b) => b.gradedAt!.localeCompare(a.gradedAt!));
  const next = items.filter((i) => (i.status === "notStarted" || i.status === "working") && i.dueAt && new Date(i.dueAt).getTime() >= now.getTime())
    .sort((a, b) => a.dueAt!.localeCompare(b.dueAt!))[0];
  return {
    missing: missing.length,
    dueThisWeek: open.length,
    latest: graded[0] ?? null,
    note: missing[0] ? { kind: "missing", item: missing[0] } : next ? { kind: "next", item: next } : { kind: "clear" },
  };
}

/** "18/20" (points) for a released score. */
export const scoreText = (i: WorkItem) => (i.score === null ? "" : `${Math.round(i.score * 10) / 10}/${i.points}`);
