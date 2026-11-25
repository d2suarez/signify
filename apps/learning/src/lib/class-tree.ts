/**
 * The class page's Work tab (redesign Phase 3, canvas NewClassPage +
 * NewStudentClass): one indented folder tree, collapsed by default, with a
 * short count on each folder; a "This week" list beside it; and what is
 * due soon for a student. Pure, so it is tested directly
 * (test/class-tree.test.ts).
 */

import { schoolWeek } from "./planner";
import type { Day } from "./calendar";
import type { Dict } from "./i18n";

type Folder = { id: string; parentId: string | null };

/** What sits directly in a folder: its own items and the folders inside it. */
export function folderCounts(folderId: string, folders: Folder[], itemsIn: (id: string) => number): { items: number; folders: number } {
  return { items: itemsIn(folderId), folders: folders.filter((f) => f.parentId === folderId).length };
}

/** "3 items · 2 folders", "1 item", "Empty". */
export function countText(n: { items: number; folders: number }, w: { item: string; items: string; folder: string; folders: string; empty: string }): string {
  const parts: string[] = [];
  if (n.items) parts.push(`${n.items} ${n.items === 1 ? w.item : w.items}`);
  if (n.folders) parts.push(`${n.folders} ${n.folders === 1 ? w.folder : w.folders}`);
  return parts.length ? parts.join(" · ") : w.empty;
}

/** A student's "2 of 4 done" / "All done" for a folder (work in it and the folders inside it); null with no work. */
export function doneText(done: boolean[], w: { of: string; allDone: string }): string | null {
  if (!done.length) return null;
  const n = done.filter(Boolean).length;
  return n === done.length ? w.allDone : w.of.replace("{n}", String(n)).replace("{m}", String(done.length));
}

/** The folders to open so `id` shows: itself and every folder above it. */
export function openPath(id: string, folders: Folder[]): string[] {
  const out: string[] = [];
  const by = new Map(folders.map((f) => [f.id, f]));
  for (let f = by.get(id); f && !out.includes(f.id); f = f.parentId ? by.get(f.parentId) : undefined) out.push(f.id);
  return out;
}

export type WeekLesson = { id: string; title: string; plannedFor: Day | null };
export type WeekWork = { id: string; title: string; dueOn: Day | null };
export type WeekDay = { day: Day; today: boolean; lessons: WeekLesson[]; due: WeekWork[] };

/** Monday to Friday of this school week (a weekend shows the next week): lessons planned and work due each day. */
export function classWeek(today: Day, lessons: WeekLesson[], work: WeekWork[]): WeekDay[] {
  return schoolWeek(today).map((day) => ({
    day, today: day === today,
    lessons: lessons.filter((l) => l.plannedFor === day),
    due: work.filter((a) => a.dueOn === day),
  }));
}

/**
 * The class header's one Present button: the live lesson if one is live,
 * else the first lesson planned for today; null otherwise (no button).
 */
export function presentToday<T extends { id: string; plannedFor: Day | null }>(lessons: T[], today: Day, liveId: string | null): { lesson: T; live: boolean } | null {
  const live = liveId ? lessons.find((l) => l.id === liveId) : undefined;
  if (live) return { lesson: live, live: true };
  const planned = lessons.find((l) => l.plannedFor === today);
  return planned ? { lesson: planned, live: false } : null;
}

export type DueItem = { id: string; dueAt: string | null; done: boolean };

/** A student's "Due in this class": not done, late first, then due within `days`; at most `max`. */
export function dueSoon<T extends DueItem>(work: T[], now: Date, days = 7, max = 4): T[] {
  const until = now.getTime() + days * 86_400_000;
  return work
    .filter((a) => !a.done && a.dueAt && new Date(a.dueAt).getTime() < until)
    .sort((a, b) => a.dueAt!.localeCompare(b.dueAt!))
    .slice(0, max);
}

export type CourseTab = "plan" | "planner" | "calendar" | "standards" | "attendance" | "gradebook" | "settings";

export type TabWords = Pick<Dict, "classWork" | "planner" | "calendar" | "standards" | "attTitle" | "attMine" | "gradebook" | "settings" | "courseSections" | "clubHome">;

/** The tabs one person sees in a class, in order (pure: tested in test/class-tree.test.ts). */
export function courseTabs(courseId: string, d: TabWords, who: { student: boolean; club: boolean }): { key: CourseTab; href: string; label: string }[] {
  const base = `/courses/${courseId}`;
  // A student's class (canvas NewStudentClass): Work · Attendance · Calendar. No "My grades" tab until that page exists.
  if (who.student) return [
    { key: "plan", href: base, label: d.classWork },
    { key: "attendance", href: `${base}/my-attendance`, label: d.attMine },
    { key: "calendar", href: `${base}/calendar`, label: d.calendar },
  ];
  // Teacher (canvas NewClassPage): Work · Planner · Gradebook · Attendance · Standards · Settings.
  // Calendar stays last until Desmond decides whether to drop it (an open question on the canvas).
  const all = [
    { key: "plan", href: base, label: who.club ? d.clubHome : d.classWork },
    // The Planner for this class alone (Desmond, 2026-11-23); /planner has every class taught.
    { key: "planner", href: `${base}/planner`, label: d.planner },
    { key: "gradebook", href: `${base}/gradebook`, label: d.gradebook },
    { key: "attendance", href: `${base}/attendance`, label: d.attTitle },
    { key: "standards", href: `${base}/standards`, label: d.standards },
    { key: "settings", href: `${base}/settings`, label: d.settings },
    { key: "calendar", href: `${base}/calendar`, label: d.calendar },
  ] as const;
  // A club has no gradebook, grading settings or standards.
  return all.filter((t) => !who.club || (t.key !== "gradebook" && t.key !== "settings" && t.key !== "standards"));
}

