import Link from "next/link";
import type { Dict } from "@/lib/i18n";
import type { NowData } from "@/lib/now";
import { spanText } from "@/lib/bell";

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));

/**
 * Home's slim Now strip (the redesign): one live class with its one button
 * (Present for its teacher, Join for a student), or, when nothing is live,
 * "Up next": the first lesson planned for today. Nothing at all when
 * there's neither (there is no bell schedule to say what comes next).
 */
export function NowStrip({ now, d }: { now: NowData; d: Dict }) {
  const live = now.live[0];
  if (live?.live) {
    const l = live.live;
    const teacher = live.role === "teacher";
    return (
      <section className="now-strip is-live" aria-labelledby="now-strip-title">
        <span className="now-strip-tile" aria-hidden="true">{live.name.slice(0, 1)}</span>
        <div className="now-strip-text">
          <p className="now-strip-eyebrow"><span className="now-dot is-live is-white" aria-hidden="true" />{teacher ? d.nowStripLive : d.nowStripPresenting}</p>
          <h2 id="now-strip-title" className="now-strip-title">
            {live.name}{l.lessonTitle && <span className="now-strip-lesson"> · {l.lessonTitle}</span>}
          </h2>
        </div>
        {l.slides > 0 && <span className="now-strip-slide">{fill(d.navNowSlide, { n: l.slide, m: l.slides })}</span>}
        <div className="now-strip-actions">
          <Link className="btn now-strip-go" href={l.href}>
            {teacher && <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5l12 7-12 7z" /></svg>}
            {teacher ? d.navNowPresent : d.nowStripJoin}
          </Link>
          {teacher && !live.club && <Link className="btn now-strip-ghost" href={`/courses/${live.courseId}/attendance`}>{d.nowStripAttendance}</Link>}
        </div>
        {now.live.length > 1 && <p className="now-strip-more">{fill(d.nowStripMore, { n: now.live.length - 1 })}</p>}
      </section>
    );
  }
  const next = now.today[0];
  if (!next) return null;
  return (
    <section className="now-strip" aria-labelledby="now-strip-title">
      <span className="now-strip-tile is-quiet" aria-hidden="true">{next.courseName.slice(0, 1)}</span>
      <div className="now-strip-text">
        <p className="now-strip-eyebrow"><span className="now-ring" aria-hidden="true" />{d.upNextTitle}{next.period && <> · {next.period.name} · {spanText(next.period, d.bellClock === "24" ? "es" : "en")}</>}</p>
        <h2 id="now-strip-title" className="now-strip-title">{next.courseName}<span className="now-strip-lesson"> · {next.title}</span></h2>
      </div>
      <div className="now-strip-actions">
        <Link className="btn" href={next.editHref}>{d.navNowOpenLesson}</Link>
        <Link className="btn btn-primary" href={next.presentHref}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5l12 7-12 7z" /></svg>
          {d.upNextStart}
        </Link>
      </div>
    </section>
  );
}
