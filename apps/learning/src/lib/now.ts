import "server-only";
import { getDb } from "./db";
import type { MyCourse } from "./courses";
import { liveJoinHref, liveProgress } from "./live-ticket";
import { periodsOf } from "./bell-store";
import { toMinutes } from "./bell";

/**
 * The Now tab and home's Now / Up next strip: which of this person's
 * classes are live (a lesson being presented, from live.js's in-memory
 * state), and for teachers the lessons planned for today. There is no bell
 * schedule (migration 045, Phase 4n) gives classes their period, so each
 * class and lesson carries it; "up next" is today's planned lessons in bell
 * order (classes with no period after, as before), whose class isn't live.
 */
export type NowClass = {
  courseId: string; name: string; role: "teacher" | "student"; club: boolean;
  href: string;
  /** The class's bell period, when its teacher chose one. */
  period: NowPeriod | null;
  /** Set while the class is live. */
  live: null | { href: string; lessonId: string; lessonTitle: string; slide: number; slides: number };
};
export type NowPeriod = { name: string; startsAt: string; endsAt: string };
export type NowLesson = { lessonId: string; title: string; courseId: string; courseName: string; editHref: string; presentHref: string; period: NowPeriod | null };
export type NowData = { classes: NowClass[]; live: NowClass[]; today: NowLesson[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function nowFor(tenantId: string, courses: MyCourse[], today: string): Promise<NowData> {
  const db = await getDb();
  const progress = new Map(courses.map((c) => [c.id, liveProgress(c.id)]));
  const liveLessonIds = [...progress.values()].filter(Boolean).map((p) => p!.lessonId).filter((id) => UUID.test(id));
  const teaching = courses.filter((c) => c.role === "teacher" && UUID.test(c.id)).map((c) => c.id);
  const [titles, planned, bell] = await Promise.all([
    liveLessonIds.length
      ? db.query("SELECT id, title FROM lessons WHERE tenant_id = $1 AND id = ANY($2::uuid[])", [tenantId, liveLessonIds])
      : Promise.resolve([] as Record<string, unknown>[]),
    teaching.length
      ? db.query(
        `SELECT l.id, l.title, l.course_id, c.name AS course_name
           FROM lessons l JOIN courses c ON c.id = l.course_id
          WHERE l.tenant_id = $1 AND l.course_id = ANY($2::uuid[]) AND l.archived = false AND l.planned_for = $3::date
          ORDER BY c.name, l.created_at LIMIT 30`,
        [tenantId, teaching, today])
      : Promise.resolve([] as Record<string, unknown>[]),
    periodsOf(tenantId, courses.map((c) => c.id)),
  ]);
  const periodOf = (id: string): NowPeriod | null => { const p = bell.get(id); return p ? { name: p.name, startsAt: p.startsAt, endsAt: p.endsAt } : null; };
  const title = new Map(titles.map((r) => [String(r.id), String(r.title)]));
  const classes: NowClass[] = courses.map((c) => {
    const p = progress.get(c.id);
    const href = liveJoinHref(c.id, c.role);
    return {
      courseId: c.id, name: c.name, role: c.role, club: c.kind === "club", href: `/courses/${c.id}`, period: periodOf(c.id),
      live: p && href ? { href, lessonId: p.lessonId, lessonTitle: title.get(p.lessonId) ?? "", slide: p.index + 1, slides: p.count } : null,
    };
  });
  const live = classes.filter((c) => c.live);
  const liveCourse = new Set(live.map((c) => c.courseId));
  const today_: NowLesson[] = planned
    .filter((r) => !liveCourse.has(String(r.course_id)))
    .map((r) => ({
      lessonId: String(r.id), title: String(r.title), courseId: String(r.course_id), courseName: String(r.course_name),
      editHref: `/lessons/${r.id}`, presentHref: `/lessons/${r.id}/present`, period: periodOf(String(r.course_id)),
    }));
  // In bell order; lessons of classes with no period keep their place after them.
  today_.sort((a, b) => (a.period ? toMinutes(a.period.startsAt) : 9999) - (b.period ? toMinutes(b.period.startsAt) : 9999));
  // Live first: students' classes before clubs.
  live.sort((a, b) => Number(a.club) - Number(b.club));
  return { classes, live, today: today_ };
}
