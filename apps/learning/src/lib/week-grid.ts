/**
 * The This week grid (redesign Phase 4c, canvas NewStudentWeek +
 * NewParentWeek): classes down, Monday to Friday across. Each cell holds the
 * lessons the teacher shows students that are planned for that day and the
 * work due that day (released grades only, from family.ts). Pure, so tests
 * can check it.
 */
import type { CourseWork, WorkItem } from "./family";
import { addDays } from "./planner";
import { weekday, type Day } from "./calendar";

export type GridLesson = { id: string; courseId: string; title: string; day: Day };
export type GridEvent = { id: string; courseId: string; courseName: string; title: string; day: Day; time: string; place: string };

export type WeekGrid = {
  monday: Day;
  friday: Day;
  days: { day: Day; today: boolean }[];
  rows: { courseId: string; name: string; subject: string | null; cells: { lessons: GridLesson[]; work: WorkItem[] }[] }[];
  events: GridEvent[][];
  /** Late or missing work (any week), oldest first. */
  late: WorkItem[];
  /** Work due Monday to Sunday of the week shown, and how much of it is in. */
  due: number;
  dueIn: number;
};

/** The Monday of the week `day` is in (a Saturday or Sunday belongs to the week before it). */
export function mondayOf(day: Day): Day {
  return addDays(day, -((weekday(day) + 6) % 7));
}

/** `?week=` read safely: a real date's Monday, else this week's. */
export function weekFrom(param: string | undefined, today: Day): Day {
  if (param && /^\d{4}-\d{2}-\d{2}$/.test(param) && !Number.isNaN(Date.parse(`${param}T12:00:00Z`))) return mondayOf(param);
  return mondayOf(today);
}

const IN = new Set(["handedIn", "graded", "exempt"]);
const dueKey = (i: WorkItem) => i.dueAt || i.dueOn || "9999";

export function weekGrid(work: CourseWork[], lessons: GridLesson[], events: GridEvent[], monday: Day, today: Day, opts: { workOnly?: boolean } = {}): WeekGrid {
  const days = [0, 1, 2, 3, 4].map((k) => addDays(monday, k));
  const sunday = addDays(monday, 6);
  const rows = work.map((w) => ({
    courseId: w.course.id,
    name: w.course.name,
    subject: w.course.subject ?? null,
    cells: days.map((day) => ({
      lessons: opts.workOnly ? [] : lessons.filter((l) => l.courseId === w.course.id && l.day === day),
      work: w.items.filter((i) => i.dueOn === day).sort((a, b) => dueKey(a).localeCompare(dueKey(b))),
    })),
  }));
  const all = work.flatMap((w) => w.items);
  // Work due on the weekend shows on Friday's column (the grid has no weekend).
  for (const r of rows) {
    const w = work.find((x) => x.course.id === r.courseId)!;
    r.cells[4].work.push(...w.items.filter((i) => !!i.dueOn && i.dueOn > days[4] && i.dueOn <= sunday));
  }
  const week = all.filter((i) => !!i.dueOn && i.dueOn >= monday && i.dueOn <= sunday);
  return {
    monday, friday: days[4],
    days: days.map((day) => ({ day, today: day === today })),
    rows,
    events: days.map((day) => events.filter((e) => e.day === day)),
    late: all.filter((i) => i.status === "missing" || i.status === "overdue").sort((a, b) => dueKey(a).localeCompare(dueKey(b))),
    due: week.length,
    dueIn: week.filter((i) => IN.has(i.status)).length,
  };
}

export type WeekDay = {
  day: Day;
  today: boolean;
  events: GridEvent[];
  /** Only the classes with something that day, in the grid's class order. */
  classes: { courseId: string; name: string; lessons: GridLesson[]; work: WorkItem[] }[];
};

/**
 * The same week turned on its side for phones (Phase 4o): one block per
 * day, Monday to Friday, listing club dates and then each class that has a
 * lesson or work that day. Empty days stay (the page says "Nothing").
 */
export function weekByDay(g: WeekGrid): WeekDay[] {
  return g.days.map((x, k) => ({
    day: x.day,
    today: x.today,
    events: g.events[k] ?? [],
    classes: g.rows
      .map((r) => ({ courseId: r.courseId, name: r.name, lessons: r.cells[k]?.lessons ?? [], work: r.cells[k]?.work ?? [] }))
      .filter((c) => c.lessons.length > 0 || c.work.length > 0),
  }));
}
