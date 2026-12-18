import type { Key } from "./i18n";
import type { BellPeriod } from "./bell";
import type { Day } from "./calendar";
import type { PlanDay } from "./week-plan";

/**
 * The admin pages of the redesign (Phase 4m, canvas NewAdminAttendance,
 * NewAdminPlanner, NewAdminSettings). Pure, so tests can check them.
 */

// ---------- School settings: one page with its sections down the left ----------

export type SettingsId = "periods" | "bell" | "plans" | "scales" | "desk" | "tools" | "lti" | "standards" | "activity";
export type SettingsSection = { id: SettingsId; href: string; word: Key; sub: Key; shape: "s-circle" | "s-square" | "s-tri" | "s-arch" };

const SECTIONS: SettingsSection[] = [
  { id: "periods", href: "/school/periods", word: "periods", sub: "ssPeriodsSub", shape: "s-circle" },
  { id: "bell", href: "/school/bell", word: "bellTitle", sub: "ssBellSub", shape: "s-circle" },
  { id: "plans", href: "/school/grading/plans", word: "gpTitle", sub: "gpSub", shape: "s-tri" },
  { id: "scales", href: "/school/grading", word: "gradingSetupLink", sub: "ssScalesSub", shape: "s-tri" },
  { id: "desk", href: "/school/widgets", word: "wgSchoolLink", sub: "ssDeskSub", shape: "s-arch" },
  { id: "tools", href: "/school/tools", word: "toolsTitle", sub: "ssToolsSub", shape: "s-arch" },
  { id: "lti", href: "/school/lti", word: "ltiTitle", sub: "ssLtiSub", shape: "s-arch" },
  { id: "standards", href: "/school/standards", word: "navSchoolStandards", sub: "ssStandardsSub", shape: "s-tri" },
  // The activity log (migration 047): read only, last.
  { id: "activity", href: "/school/activity", word: "activityTitle", sub: "ssActivitySub", shape: "s-square" },
];

/** The sections, in the board's order; LTI only while Learning's own tool mode is on. */
export function settingsSections(lti: boolean): SettingsSection[] {
  return SECTIONS.filter((s) => s.id !== "lti" || lti);
}

/** Where a grading period stands today: closed (ended), now, or upcoming. */
export function periodStatus(p: { startsOn: string; endsOn: string }, today: Day): "closed" | "now" | "upcoming" {
  if (p.endsOn < today) return "closed";
  if (p.startsOn > today) return "upcoming";
  return "now";
}

// ---------- School attendance, today ----------

type Status = "present" | "absent" | "tardy" | "excused";
export type DayClass = {
  courseId: string; name: string; teacher: string; taken: boolean;
  counts: Record<Status, number>;
  notPresent: { name: string; status: Status; note: string }[];
};
export type Focus = "notTaken" | "absent" | "tardy";
export const asFocus = (v: unknown): Focus => (v === "absent" || v === "tardy" ? v : "notTaken");

export type DayTiles = {
  taken: number; of: number;
  /** Absent counts excused absences too; `excused` says how many of them. */
  absent: number; excused: number; tardy: number;
};

export function dayTiles(classes: DayClass[]): DayTiles {
  let absent = 0, excused = 0, tardy = 0;
  for (const c of classes) {
    absent += c.counts.absent + c.counts.excused;
    excused += c.counts.excused;
    tardy += c.counts.tardy;
  }
  return { taken: classes.filter((c) => c.taken).length, of: classes.length, absent, excused, tardy };
}

export type FocusPerson = { name: string; status: Status; note: string; courseId: string; className: string };

/** The people behind the Absent or Tardy tile, by name then class. */
export function focusPeople(classes: DayClass[], focus: "absent" | "tardy"): FocusPerson[] {
  const want: Status[] = focus === "tardy" ? ["tardy"] : ["absent", "excused"];
  const out: FocusPerson[] = [];
  for (const c of classes) for (const p of c.notPresent) if (want.includes(p.status)) out.push({ ...p, courseId: c.courseId, className: c.name });
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.className.localeCompare(b.className));
}

export type PeriodTaken = { id: string | null; name: string; startsAt: string; taken: number; of: number; state: "now" | "later" | "over" | null };

/**
 * Attendance taken per bell period (the board's period strip). Classes with no
 * period go last under `noPeriod`; periods with no classes are left out.
 * `state` comes from the clock only on today's page (null otherwise).
 */
export function byPeriod(
  classes: DayClass[], periodOf: Map<string, BellPeriod>, bell: BellPeriod[], noPeriod: string,
  stateOf: ((p: BellPeriod) => "now" | "later" | "over") | null,
): PeriodTaken[] {
  const rows = new Map<string | null, PeriodTaken>();
  for (const p of bell) rows.set(p.id, { id: p.id, name: p.name, startsAt: p.startsAt, taken: 0, of: 0, state: stateOf ? stateOf(p) : null });
  for (const c of classes) {
    const p = periodOf.get(c.courseId);
    const key = p && rows.has(p.id) ? p.id : null;
    if (!rows.has(key)) rows.set(key, { id: null, name: noPeriod, startsAt: "99:99", taken: 0, of: 0, state: null });
    const r = rows.get(key)!;
    r.of++;
    if (c.taken) r.taken++;
  }
  return [...rows.values()].filter((r) => r.of > 0).sort((a, b) => a.startsAt.localeCompare(b.startsAt));
}

// ---------- School planner: teachers down, days across ----------

export type GridCell = { day: Day; titles: string[]; more: number; count: number };
export type GridRow = { userId: string; name: string; classes: number; empty: boolean; cells: GridCell[] };

type Week = { userId: string; name: string; empty: boolean; classes: { courseId: string; name: string; empty: boolean; days: PlanDay[] }[] };

/** One row per teacher, one cell per day: what they planned (slides, lessons, materials), at most `show` titles. */
export function plansGrid(weeks: Week[], days: Day[], show = 2): GridRow[] {
  return weeks.map((t) => {
    const cells = days.map((day) => {
      const titles: string[] = [];
      for (const c of t.classes) {
        const p = c.days.find((x) => x.day === day);
        if (!p) continue;
        if (p.presentation) titles.push(p.presentation.title);
        for (const l of p.lessons) titles.push(l.title);
        for (const m of p.materials) titles.push(m.title);
      }
      return { day, titles: titles.slice(0, show), more: Math.max(0, titles.length - show), count: titles.length };
    });
    return { userId: t.userId, name: t.name, classes: t.classes.length, empty: t.empty, cells };
  });
}

/** Classes with nothing planned on any day of the week, by teacher then class (the board's Coverage card). */
export function uncovered(weeks: Week[]): { teacher: string; userId: string; courseId: string; name: string }[] {
  const out: { teacher: string; userId: string; courseId: string; name: string }[] = [];
  for (const t of weeks) for (const c of t.classes) if (c.empty) out.push({ teacher: t.name, userId: t.userId, courseId: c.courseId, name: c.name });
  return out;
}
