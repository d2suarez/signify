import "server-only";
import { getDb } from "./db";
import type { MyCourse } from "./courses";
import { liveJoinHref, liveProgress } from "./live-ticket";

/**
 * The Now tab and home's Now / Up next strip: which of this person's
 * classes are live (a lesson being presented, from live.js's in-memory
 * state), and for teachers the lessons planned for today. There is no bell
 * schedule yet, so nothing here knows class times: "up next" is the first
 * of today's planned lessons whose class isn't live.
 */
export type NowClass = {
  courseId: string; name: string; role: "teacher" | "student"; club: boolean;
  href: string;
  /** Set while the class is live. */
  live: null | { href: string; lessonId: string; lessonTitle: string; slide: number; slides: number };
};
export type NowLesson = { lessonId: string; title: string; courseId: string; courseName: string; editHref: string; presentHref: string };
export type NowData = { classes: NowClass[]; live: NowClass[]; today: NowLesson[] };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function nowFor(tenantId: string, courses: MyCourse[], today: string): Promise<NowData> {
  const db = await getDb();
  const progress = new Map(courses.map((c) => [c.id, liveProgress(c.id)]));
  const liveLessonIds = [...progress.values()].filter(Boolean).map((p) => p!.lessonId).filter((id) => UUID.test(id));
  const teaching = courses.filter((c) => c.role === "teacher" && UUID.test(c.id)).map((c) => c.id);
  const [titles, planned] = await Promise.all([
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
  ]);
  const title = new Map(titles.map((r) => [String(r.id), String(r.title)]));
  const classes: NowClass[] = courses.map((c) => {
    const p = progress.get(c.id);
    const href = liveJoinHref(c.id, c.role);
    return {
      courseId: c.id, name: c.name, role: c.role, club: c.kind === "club", href: `/courses/${c.id}`,
      live: p && href ? { href, lessonId: p.lessonId, lessonTitle: title.get(p.lessonId) ?? "", slide: p.index + 1, slides: p.count } : null,
    };
  });
  const live = classes.filter((c) => c.live);
  const liveCourse = new Set(live.map((c) => c.courseId));
  const today_: NowLesson[] = planned
    .filter((r) => !liveCourse.has(String(r.course_id)))
    .map((r) => ({
      lessonId: String(r.id), title: String(r.title), courseId: String(r.course_id), courseName: String(r.course_name),
      editHref: `/lessons/${r.id}`, presentHref: `/lessons/${r.id}/present`,
    }));
  // Live first: students' classes before clubs.
  live.sort((a, b) => Number(a.club) - Number(b.club));
  return { classes, live, today: today_ };
}
