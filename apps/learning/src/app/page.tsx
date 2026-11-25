import Link from "next/link";
import { noteTeacherName } from "@/lib/school-plans";
import { requireMe, myClasses, myChildren } from "@/lib/auth";
import { myCourses } from "@/lib/courses";
import { lang, isSchoolAdmin, ctx, updatesViewer } from "@/lib/access";
import { feed } from "@/lib/updates";
import { Feed } from "@/components/Updates";
import PostComposer from "@/components/PostComposer";
import { composerSetup } from "@/lib/composer";
import { myPreviewPeople } from "@/lib/preview";
import { liveJoinHref } from "@/lib/live-ticket";
import { TopBar } from "@/components/TopBar";
import { ShareRequests } from "@/components/ShareRequests";
import { requestsToAnswer } from "@/lib/sections";
import { dict } from "@/lib/i18n";
import { teacherTasks, studentTasks, type StudentTask } from "@/lib/tasks";
import { studentWork } from "@/lib/family";
import { todayIn } from "@/lib/planner";
import { SCHOOL_TZ } from "@/lib/school-grading";
import { TodoPanel } from "@/components/Todo";
import { LiveJoin } from "@/components/LiveJoin";
import { NowStrip } from "@/components/NowStrip";
import { nowFor } from "@/lib/now";

export const dynamic = "force-dynamic";

/**
 * Home: the Now strip, then updates down the middle (write one at the top),
 * what needs doing on the left, classes and clubs on the right. On a narrow
 * screen: to do, updates, then classes. Desk tools are in the drawer.
 */
export default async function Home() {
  const me = await requireMe();
  const L = await lang();
  const d = dict(L);
  const [{ ok, classes }, family] = await Promise.all([myClasses(), myChildren()]);
  const children = family.children;
  const isParent = me.role === "guardian" || children.length > 0;
  const courses = await myCourses(me.tenantId, classes, me.id);
  // The principal's weekly plans name teachers by their own display name (story 01, B4).
  if (courses.some((c) => c.role === "teacher")) await noteTeacherName(me.tenantId, me.id, me.name).catch(() => {});
  const onlyParent = isParent && courses.length === 0;
  const clubs = courses.filter((c) => c.kind === "club");
  const teaching = courses.filter((c) => c.role === "teacher" && c.kind !== "club");
  const learning = courses.filter((c) => c.role === "student" && c.kind !== "club");
  // Whom this teacher or admin may preview (Signify ID decides). Only the
  // practice people get a button here; real students are on /preview, where
  // there may be a whole school of them.
  const previews = teaching.length > 0 || isSchoolAdmin(me) ? (await myPreviewPeople()).people : [];
  const practice = previews.filter((p) => p.mock);
  const viewer = await updatesViewer();
  const now = new Date();
  const ownClasses = classes.filter((k) => k.role === "student");
  const [updates, setup, toAnswer, tTasks, sTasks, now_] = await Promise.all([
    viewer ? feed(viewer, {}, 20) : Promise.resolve([]),
    viewer ? composerSetup(viewer, courses, d.updWholeSchool) : Promise.resolve(null),
    teaching.length > 0 || isSchoolAdmin(me) ? requestsToAnswer({ ...ctx(me), admin: isSchoolAdmin(me) }) : Promise.resolve([]),
    teaching.length > 0 ? teacherTasks(me, teaching.map((c) => c.id), todayIn(SCHOOL_TZ), now) : Promise.resolve(null),
    // A student's own work, and each child's for a parent: overdue and due soon.
    (async () => {
      const people = [
        ...(ownClasses.length ? [{ id: me.id, name: "", classes: ownClasses }] : []),
        ...children.map((k) => ({ id: k.id, name: k.display_name, classes: k.classes })),
      ];
      const each = await Promise.all(people.map(async (p) =>
        studentTasks(await studentWork(ctx(me), p.classes, p.id, now), now, 14, p.name ? { id: p.id, name: p.name } : undefined)));
      return { overdue: each.flatMap((t) => t.overdue) as StudentTask[], upcoming: each.flatMap((t) => t.upcoming) as StudentTask[] };
    })(),
    nowFor(me.tenantId, courses, todayIn(SCHOOL_TZ)),
  ]);

  // Planner, This week, the school's weekly plans, attendance (admins) and
  // every school setting are in the top bar now (one entry point each).
  const buttons = [
    (teaching.length > 0 || isSchoolAdmin(me)) && <Link key="s" className="btn btn-sm" href="/standards">{d.standardsLibrary}</Link>,
    // Attendance: a teacher picks a class and is on today's attendance (Desmond, 2026-11-23).
    courses.some((c) => c.role === "teacher") && <Link key="att" className="btn btn-sm" href="/attendance">{d.attSchoolTitle}</Link>,
  ].filter(Boolean);

  const ClassLink = ({ c, sub }: { c: (typeof courses)[number]; sub?: string }) => {
    // "Live now" is a button that joins the live lesson (Desmond, 2026-11-23).
    const join = liveJoinHref(c.id, c.role);
    return (
      <li className="class-row">
        <Link href={`/courses/${c.id}`} className="class-link">
          <span className={`shape ${c.kind === "club" ? "s-arch" : c.role === "teacher" ? "s-square" : "s-arch"}`} aria-hidden="true" />
          <span className="grow" style={{ minWidth: 0 }}>
            <span className="class-name">{c.name}</span>
            {(sub || c.subject || c.schoolYear) && <span className="muted class-sub">{sub || [c.subject, c.schoolYear].filter(Boolean).join(" · ")}</span>}
          </span>
          {c.covering && <span className="pill">{d.covering}</span>}
        </Link>
        {join && <LiveJoin href={join} label={`${d.joinLive}: ${c.name}`} text={d.liveNowJoin} />}
      </li>
    );
  };

  return (
    <>
      <TopBar right={<span className="muted top-name">{me.name}</span>} />
      <main className="page page-wide home">
        <div className="row home-top">
          {/* The word "Home" isn't shown (Desmond, 2026-11-23); screen readers still get the page's heading. */}
          <h1 className={onlyParent ? "grow" : "sr-only"}>{onlyParent ? d.yourChildren : d.homeTitle}</h1>
          {!onlyParent && <span className="grow" />}
          {buttons.length > 0 && <nav className="row" aria-label={d.homeTools} style={{ gap: 6 }}>{buttons}</nav>}
        </div>
        {/* The slim Now strip (a class is live) or Up next (today's next planned lesson). */}
        {!onlyParent && <NowStrip now={now_} d={d} />}
        {!ok && (
          <div className="notice notice-bad" role="alert">
            {d.classesFailed} <a href="/">{d.tryAgain}</a>
          </div>
        )}

        <div className="home-grid">
          {/* To do lives on home only (the redesign): counts here, not in the top bar. */}
          <aside className="home-todo stack" aria-label={d.todoTitle}>
            <TodoPanel teacher={tTasks} student={sTasks} d={d} L={L} />
          </aside>

          <section className="home-feed stack" aria-labelledby="home-updates" style={{ gap: 14 }}>
            {/* This IS every update: there is no separate Updates page (Desmond, 2026-11-23). */}
            <h2 id="home-updates" className="label">{d.updTitle}</h2>
            {setup && setup.places.length > 0 && (
              <div className="card composer-card">
                <PostComposer places={setup.places} materials={setup.materials} canUpload={setup.canUpload} uploadFallback={setup.uploadFallback}
                  d={d} placeholder={teaching.length ? d.pcPlaceholderTeacher : d.pcPlaceholder} back="/" />
              </div>
            )}
            <Feed posts={updates} back="/" L={L} d={d} cards />
          </section>

          <aside className="home-classes stack" aria-label={d.homeClasses}>
            {toAnswer.length > 0 && (
              <section className="card stack" aria-labelledby="share-title" style={{ gap: 8 }}>
                <h2 id="share-title" className="label">{d.secToAnswerHome}</h2>
                <ShareRequests list={toAnswer} back="/" d={d} />
              </section>
            )}
            {teaching.length > 0 && (
              <section className="card side-card" aria-labelledby="h-teaching">
                <h2 id="h-teaching" className="label">{d.teaching}</h2>
                <ul className="class-list">{teaching.map((c) => <ClassLink key={c.id} c={c} />)}</ul>
              </section>
            )}
            {learning.length > 0 && (
              <section className="card side-card" aria-labelledby="h-learning">
                <h2 id="h-learning" className="label">{d.learning}</h2>
                <ul className="class-list">{learning.map((c) => <ClassLink key={c.id} c={c} />)}</ul>
              </section>
            )}
            {clubs.length > 0 && (
              <section className="card side-card" aria-labelledby="h-clubs">
                <h2 id="h-clubs" className="label">{d.clubsTitle}</h2>
                <ul className="class-list">{clubs.map((c) => <ClassLink key={c.id} c={c} sub={c.role === "teacher" ? d.clubSponsors : d.clubLabel} />)}</ul>
              </section>
            )}
            {isParent && (
              <section className="card side-card" aria-labelledby="h-children">
                <h2 id="h-children" className="label">{d.yourChildren}</h2>
                {!family.ok && <div className="notice notice-bad" role="alert">{d.childrenFailed} <a href="/">{d.tryAgain}</a></div>}
                {family.ok && children.length === 0 && <p className="empty" style={{ margin: 0 }}>{d.noChildren}</p>}
                <ul className="class-list">
                  {children.map((c) => (
                    <li key={c.id}>
                      <Link href={`/family/${c.id}`} className="class-link">
                        <span className="shape s-circle" aria-hidden="true" />
                        <span className="grow"><span className="class-name">{c.display_name}</span><span className="muted class-sub">{d.seeAllWork}</span></span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {ok && courses.length === 0 && !isParent && <p className="card empty" style={{ margin: 0 }}>{d.noCourses}</p>}
            {previews.length > 0 && (
              <section className="card side-card stack" aria-labelledby="preview-title" style={{ gap: 8 }}>
                <h2 id="preview-title" className="label">{d.previewTitle}</h2>
                <div className="row" style={{ gap: 6 }}>
                  {practice.map((p) => (
                    <Link key={p.id} className="btn btn-sm" href={`/preview/${p.id}`}>
                      {p.display_name} <span className="muted">· {p.kind === "parent" ? d.previewPracticeParent : d.previewPracticeStudent}</span>
                    </Link>
                  ))}
                  {previews.length > practice.length && <Link className="btn btn-sm" href="/preview">{d.previewEveryone} ({previews.length}) →</Link>}
                </div>
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.previewHint}</p>
              </section>
            )}
          </aside>
        </div>
      </main>
    </>
  );
}
