import Link from "next/link";
import { noteTeacherName } from "@/lib/school-plans";
import { requireMe, myClasses, myChildren } from "@/lib/auth";
import { myCourses, type MyCourse } from "@/lib/courses";
import { lang, isSchoolAdmin, ctx, updatesViewer } from "@/lib/access";
import { feed, type Post } from "@/lib/updates";
import { Feed, MarkAllRead } from "@/components/Updates";
import PostComposer from "@/components/PostComposer";
import { composerSetup } from "@/lib/composer";
import { myPreviewPeople } from "@/lib/preview";
import { liveJoinHref } from "@/lib/live-ticket";
import { TopBar } from "@/components/TopBar";
import { ShareRequests } from "@/components/ShareRequests";
import { requestsToAnswer } from "@/lib/sections";
import { schoolDay } from "@/lib/attendance";
import { schoolWeekPlans } from "@/lib/school-plans";
import { schoolWeek } from "@/lib/planner";
import { liveProgress } from "@/lib/live-ticket";
import { adminGlance } from "@/lib/admin-glance";
import { teacherNotices, waitingRequests } from "@/lib/closing";
import { dict, type Dict, type Lang } from "@/lib/i18n";
import { teacherTasks, studentTasks, type StudentTask, type TeacherTasks } from "@/lib/tasks";
import { studentWork, weekSummary, type CourseWork } from "@/lib/family";
import { todayIn, nextSchoolDay, isSchoolDay, addDays } from "@/lib/planner";
import { SCHOOL_TZ } from "@/lib/school-grading";
import { TodoPanel } from "@/components/Todo";
import { LiveJoin } from "@/components/LiveJoin";
import { NowStrip } from "@/components/NowStrip";
import { When } from "@/components/When";
import { nowFor } from "@/lib/now";
import { greeting, hourIn, firstName, toGrade, newByCourse, workRows, newestFeedback, childCard, scoreText, type WorkRow, type ChildCard } from "@/lib/home-view";
import { attendanceNotTaken, unplannedOn, attendanceToday, type DayMark } from "@/lib/home-data";

export const dynamic = "force-dynamic";

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));

/**
 * Home, redesigned (canvas boards NewTeacherHome, NewStudentHome,
 * NewParentHome): the date and a greeting, the Now strip, then
 *  - teacher: To do cards (To grade, Take attendance, Plan tomorrow, then
 *    today's lessons, drafts and work due) | Updates | My classes
 *  - student: Your work (new feedback, late and due work, each with its one
 *    button) | Updates | My classes
 *  - parent: a card per child (Missing, Due this week, Latest grade), then
 *    Updates | Coming up + Attendance today.
 * Updates are the main stream: new ones whole with a New marker, then
 * "Earlier" ones short. To do counts live here only.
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
  const mode: "teacher" | "student" | "parent" = teaching.length > 0 || isSchoolAdmin(me) ? "teacher" : learning.length > 0 ? "student" : onlyParent ? "parent" : "student";
  // Whom this teacher or admin may preview (Signify ID decides). Only the
  // practice people get a button here; real students are on /preview, where
  // there may be a whole school of them.
  const previews = teaching.length > 0 || isSchoolAdmin(me) ? (await myPreviewPeople()).people : [];
  const practice = previews.filter((p) => p.mock);
  const viewer = await updatesViewer();
  const now = new Date();
  const today = todayIn(SCHOOL_TZ, now);
  const tomorrow = nextSchoolDay(addDays(today, 1));
  const ownClasses = classes.filter((k) => k.role === "student");
  const teachIds = teaching.map((c) => c.id);
  const [notices, asking, updates, setup, toAnswer, tTasks, people, now_, notTaken, unplanned] = await Promise.all([
    // Closed grading periods (closing.ts): what the school did with this teacher's finals, and what teachers ask an admin.
    teacherNotices(me.tenantId, me.id, teachIds),
    isSchoolAdmin(me) ? waitingRequests(me.tenantId) : Promise.resolve([]),
    viewer ? feed(viewer, {}, 20) : Promise.resolve([] as Post[]),
    viewer ? composerSetup(viewer, courses, d.updWholeSchool) : Promise.resolve(null),
    teaching.length > 0 || isSchoolAdmin(me) ? requestsToAnswer({ ...ctx(me), admin: isSchoolAdmin(me) }) : Promise.resolve([]),
    teaching.length > 0 ? teacherTasks(me, teachIds, today, now) : Promise.resolve(null),
    // A student's own work, and each child's for a parent.
    Promise.all([
      ...(ownClasses.length ? [{ id: me.id, name: "", classes: ownClasses }] : []),
      ...children.map((k) => ({ id: k.id, name: k.display_name, classes: k.classes })),
    ].map(async (p) => {
      const work = await studentWork(ctx(me), p.classes, p.id, now);
      return { ...p, work, tasks: studentTasks(work, now, 14, p.name ? { id: p.id, name: p.name } : undefined), week: weekSummary(work, today, now) };
    })),
    nowFor(me.tenantId, courses, today),
    isSchoolDay(today) ? attendanceNotTaken(me.tenantId, teachIds, today) : Promise.resolve([] as string[]),
    unplannedOn(me.tenantId, teachIds, tomorrow),
  ]);
  const sTasks = { overdue: people.flatMap((p) => p.tasks.overdue) as StudentTask[], upcoming: people.flatMap((p) => p.tasks.upcoming) as StudentTask[] };
  const kids = people.filter((p) => p.name);
  const self = people.find((p) => !p.name);
  const marks = mode === "parent" ? await attendanceToday(me.tenantId, kids.map((k) => ({ id: k.id, courseIds: k.work.map((w) => w.course.id) })), today) : new Map<string, DayMark>();
  const news = newByCourse(updates);
  // School admins: the at-a-glance strip (Phase 4l, canvas NewAdminHome).
  const glance = isSchoolAdmin(me) ? await (async () => {
    const [day, weeks] = await Promise.all([schoolDay(me.tenantId, today, now), schoolWeekPlans(me.tenantId, schoolWeek(today), { now })]);
    return adminGlance(day, day.map((c) => c.courseId).filter((id) => liveProgress(id)), weeks);
  })() : null;

  // Planner, This week, the school's weekly plans, attendance (admins) and
  // every school setting are in the top bar now (one entry point each).
  const buttons = [
    (teaching.length > 0 || isSchoolAdmin(me)) && <Link key="s" className="btn btn-sm" href="/standards">{d.standardsLibrary}</Link>,
  ].filter(Boolean);

  const dateLine = new Intl.DateTimeFormat(L === "es" ? "es" : "en-US", { timeZone: SCHOOL_TZ, weekday: "long", month: "long", day: "numeric" }).format(now);
  const hello = mode === "teacher" ? `${d[greeting(hourIn(SCHOOL_TZ, now))]}, ${firstName(me.name)}` : fill(d.homeHi, { name: firstName(me.name) });

  const updatesCol = (
    <section className="home-feed stack" aria-labelledby="home-updates" style={{ gap: 14 }}>
      {/* This IS every update: there is no separate Updates page (Desmond, 2026-11-23). */}
      <div className="row home-feed-head">
        <h2 id="home-updates" className="home-h2">{d.updTitle}</h2>
        <MarkAllRead posts={updates} back="/" d={d} />
      </div>
      {setup && setup.places.length > 0 && (
        <div className="card composer-card">
          <PostComposer places={setup.places} materials={setup.materials} canUpload={setup.canUpload} uploadFallback={setup.uploadFallback}
            d={d} placeholder={teaching.length ? d.pcPlaceholderTeacher : d.pcPlaceholder} back="/" />
        </div>
      )}
      <Feed posts={updates} back="/" L={L} d={d} cards split />
    </section>
  );

  return (
    <>
      <TopBar right={<span className="muted top-name">{me.name}</span>} />
      <main className="page page-wide home">
        <div className="row home-top">
          <div className="grow">
            <p className="label home-date">{dateLine}</p>
            <h1 className="home-hello">{hello}</h1>
          </div>
          {buttons.length > 0 && <nav className="row" aria-label={d.homeTools} style={{ gap: 6 }}>{buttons}</nav>}
        </div>
        {/* The slim Now strip (a class is live) or Up next (today's next planned lesson). */}
        {mode !== "parent" && <NowStrip now={now_} d={d} />}
        {glance && (
          <nav className="gr-tiles admin-glance" aria-label={d.agTitle}>
            <Link className={`todo-card${glance.attendance.of && glance.attendance.taken < glance.attendance.of ? " is-grade" : ""}`} href="/school/attendance">
              <span className="todo-card-n">{glance.attendance.taken}<span className="ag-of">/{glance.attendance.of}</span></span>
              <span className="grow"><span className="todo-card-title">{d.agAttendance}</span><span className="todo-card-sub">{fill(d.agAttendanceSub, { n: glance.attendance.of - glance.attendance.taken })}</span></span>
            </Link>
            <div className="todo-card">
              <span className="todo-card-n">{glance.live}</span>
              <span className="grow"><span className="todo-card-title">{d.agLive}</span><span className="todo-card-sub">{d.agLiveSub}</span></span>
            </div>
            <Link className="todo-card" href="/school/plans">
              <span className="todo-card-n">{glance.plans.done}<span className="ag-of">/{glance.plans.of}</span></span>
              <span className="grow"><span className="todo-card-title">{d.agPlans}</span><span className="todo-card-sub">{d.agPlansSub}</span></span>
            </Link>
            {asking.length > 0 && (
              <Link className="todo-card is-grade" href="/school/periods#requests">
                <span className="todo-card-n">{asking.length}</span>
                <span className="grow"><span className="todo-card-title">{d.clHomeAsk}</span><span className="todo-card-sub">{asking[0].courseName} · {asking[0].periodName}</span></span>
              </Link>
            )}
          </nav>
        )}
        {!ok && (
          <div className="notice notice-bad" role="alert">
            {d.classesFailed} <a href="/">{d.tryAgain}</a>
          </div>
        )}

        {mode === "parent" && (
          <>
            {!family.ok && <div className="notice notice-bad" role="alert">{d.childrenFailed} <a href="/">{d.tryAgain}</a></div>}
            {family.ok && kids.length === 0 && <p className="card empty" style={{ margin: 0 }}>{d.noChildren}</p>}
            {kids.length > 0 && (
              <section className="kid-cards" aria-label={d.yourChildren}>
                {kids.map((k) => <KidCard key={k.id} id={k.id} name={k.name} card={childCard(k.work, k.week, now)} d={d} L={L} />)}
              </section>
            )}
          </>
        )}

        <div className={`home-grid${mode === "parent" ? " home-grid-parent" : ""}`}>
          {mode === "teacher" && teaching.length > 0 && (
            <aside className="home-todo stack" aria-labelledby="todo-title">
              <h2 id="todo-title" className="label">{d.todoTitle}</h2>
              {notices.map((n) => (
                <Link key={`${n.kind}${n.courseId}${n.periodId}`} className="todo-card is-feedback"
                  href={n.kind === "changed" ? `/courses/${n.courseId}/finals?period=${n.periodId}` : `/courses/${n.courseId}/gradebook?period=${n.periodId}`}>
                  <span className="todo-card-icon" aria-hidden="true"><span className="shape s-square" /></span>
                  <span className="grow">
                    <b className="todo-card-title">{n.kind === "changed" ? (n.count === 1 ? d.clNoticeOne : fill(d.clNoticeMany, { n: n.count })) : n.kind === "approved" ? d.clNoticeYes : d.clNoticeNo}</b>
                    <span className="todo-card-sub">{n.courseName} · {n.periodName}{n.kind === "refused" && n.answer ? `: ${n.answer}` : ""}</span>
                  </span>
                </Link>
              ))}
              <TeacherCards tasks={tTasks} notTaken={notTaken.length} unplanned={unplanned.length} schoolDay={isSchoolDay(today)} now={now} d={d}
                planDay={addDays(today, 1) === tomorrow ? d.homeTomorrow : new Intl.DateTimeFormat(L === "es" ? "es" : "en-US", { timeZone: "UTC", weekday: "long" }).format(new Date(`${tomorrow}T12:00:00Z`))} />
              {/* The rest of To do: today's lessons, drafts, work due (and their own work, for a teacher who is also a student). */}
              <TodoPanel teacher={tTasks ? { ...tTasks, grade: [] } : null} student={sTasks} d={d} L={L} headingId="todo-more" quiet={d.homeAlsoToDo} />
            </aside>
          )}
          {mode === "student" && (
            <aside className="home-todo stack" aria-labelledby="work-title">
              <YourWork rows={workRows(self?.tasks ?? sTasks, self?.work ?? [], today, SCHOOL_TZ)} feedback={newestFeedback(self?.work ?? [], now)} d={d} L={L} />
            </aside>
          )}

          {updatesCol}

          <aside className="home-classes stack" aria-label={mode === "parent" ? d.homeComingUp : d.homeClasses}>
            {toAnswer.length > 0 && (
              <section className="card stack" aria-labelledby="share-title" style={{ gap: 8 }}>
                <h2 id="share-title" className="label">{d.secToAnswerHome}</h2>
                <ShareRequests list={toAnswer} back="/" d={d} />
              </section>
            )}
            {mode === "parent" && (
              <>
                <ComingUp kids={kids} d={d} L={L} />
                <AttendanceToday kids={kids} marks={marks} d={d} />
              </>
            )}
            {(teaching.length > 0 || learning.length > 0 || clubs.length > 0) && (
              <section className="stack" aria-labelledby="h-classes" style={{ gap: 8 }}>
                <h2 id="h-classes" className="label">{d.homeMyClasses}</h2>
                <ul className="class-tiles">
                  {[...teaching, ...learning, ...clubs].map((c) => <ClassTile key={c.id} c={c} n={news.get(c.id) ?? 0} d={d} />)}
                </ul>
              </section>
            )}
            {isParent && mode !== "parent" && (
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

/** A class on the right: its tile and name, live or club line, and how many updates are new there. "Live now" is a join button. */
function ClassTile({ c, n, d }: { c: MyCourse; n: number; d: Dict }) {
  const join = liveJoinHref(c.id, c.role);
  const tone = c.kind === "club" ? "t-yellow" : c.role === "teacher" ? "t-blue" : "t-teal";
  const sub = c.kind === "club" ? (c.role === "teacher" ? d.clubSponsors : d.clubLabel) : [c.subject, c.schoolYear].filter(Boolean).join(" · ");
  return (
    <li className="class-tile-row">
      <Link href={`/courses/${c.id}`} className="card class-tile">
        <span className={`class-tile-mark ${tone}`} aria-hidden="true">{c.name.slice(0, 1)}</span>
        <span className="grow" style={{ minWidth: 0 }}>
          <span className="class-name">{c.name}</span>
          {sub && <span className="muted class-sub">{sub}</span>}
        </span>
        {c.covering && <span className="pill">{d.covering}</span>}
        {n > 0 && <span className="pill pill-count">{n} {d.homeNewShort}<span className="sr-only"> {d.updTitle}</span></span>}
      </Link>
      {join && <LiveJoin href={join} label={`${d.joinLive}: ${c.name}`} text={d.liveNowJoin} />}
    </li>
  );
}

/** The teacher's three To do cards: each a count you act on. */
function TeacherCards({ tasks, notTaken, unplanned, schoolDay, now, d, planDay }: { tasks: TeacherTasks | null; notTaken: number; unplanned: number; schoolDay: boolean; now: Date; d: Dict; planDay: string }) {
  const g = toGrade(tasks?.grade ?? [], now);
  return (
    <div className="stack" style={{ gap: 10 }}>
      <Link href="/grading" className={`todo-card${g.count ? " is-grade" : ""}`}>
        <span className="todo-card-n">{g.count}</span>
        <span className="grow">
          <b className="todo-card-title">{d.todoToGrade}</b>
          <span className="todo-card-sub">{g.count === 0 ? d.homeGradeNone : g.oldestDays === null ? d.homeGradeOpen : g.oldestDays === 0 ? d.homeGradeToday : g.oldestDays === 1 ? d.homeGradeOldestOne : fill(d.homeGradeOldest, { n: g.oldestDays })}</span>
        </span>
      </Link>
      {schoolDay && (
        <Link href="/attendance" className="todo-card">
          <span className="todo-card-icon" aria-hidden="true"><span className="shape s-circle" /></span>
          <span className="grow">
            <b className="todo-card-title">{d.homeTakeAttendance}</b>
            <span className="todo-card-sub">{notTaken === 0 ? d.homeAttendanceDone : notTaken === 1 ? d.homeAttendanceOne : fill(d.homeAttendanceMany, { n: notTaken })}</span>
          </span>
        </Link>
      )}
      <Link href="/planner" className="todo-card">
        <span className="todo-card-icon" aria-hidden="true"><span className="shape s-arch" /></span>
        <span className="grow">
          <b className="todo-card-title">{fill(d.homePlanDay, { day: planDay })}</b>
          <span className="todo-card-sub">{unplanned === 0 ? d.homePlanDone : unplanned === 1 ? d.homePlanOne : fill(d.homePlanMany, { n: unplanned })}</span>
        </span>
      </Link>
    </div>
  );
}

/** The student's own work: new feedback, then late and due work, each with its one button. */
function YourWork({ rows, feedback, d, L }: { rows: WorkRow[]; feedback: ReturnType<typeof newestFeedback>; d: Dict; L: Lang }) {
  const when = (r: WorkRow) => {
    if (r.when === "missing") return <strong className="work-late">{d.todoMissing}</strong>;
    if (r.when === "late") return <strong className="work-late">{d.todoLate}{r.dueAt && <> · {d.homeWasDue} <When iso={r.dueAt} withTime={false} lang={L} /></>}</strong>;
    if (r.when === "today") return <strong>{d.homeDueToday}{r.dueAt && <> · <When iso={r.dueAt} lang={L} /></>}</strong>;
    return <>{d.due} <When iso={r.dueAt} withTime={false} lang={L} /></>;
  };
  const action = { handIn: d.homeHandIn, startQuiz: d.homeStartQuiz, keepGoing: d.homeKeepGoing, open: d.pcOpen } as const;
  return (
    <section className="stack" aria-labelledby="work-title" style={{ gap: 10 }}>
      <h2 id="work-title" className="label">{d.homeYourWork}</h2>
      {feedback && (
        <Link href={`/assignments/${feedback.id}`} className="todo-card is-feedback">
          <span className="todo-card-n todo-card-score">{scoreText(feedback)}</span>
          <span className="grow" style={{ minWidth: 0 }}>
            <b className="todo-card-title">{d.homeNewFeedback}</b>
            <span className="todo-card-sub">{feedback.title} · {feedback.courseName}</span>
          </span>
        </Link>
      )}
      {rows.length === 0 && <p className="card empty" style={{ margin: 0 }}>{d.todoNothing}</p>}
      {rows.map((r) => (
        <Link key={r.id} href={`/assignments/${r.id}`} className="card work-card">
          <span className="work-when"><span className="shape s-tri" aria-hidden="true" /> {when(r)}</span>
          <b className="work-title">{r.title}</b>
          <span className="work-foot">
            <span className="muted grow">{r.courseName}{r.status === "working" && <> · {d.homeDraftSaved}</>}</span>
            <span className={`btn btn-sm${r.when === "late" || r.when === "missing" || r.when === "today" ? " btn-primary" : ""}`} aria-hidden="true">{action[r.action]}</span>
          </span>
        </Link>
      ))}
      <Link href="/week" className="btn">{d.homeEverythingWeek}</Link>
    </section>
  );
}

/** One child's card: Missing, Due this week, Latest grade, one line, and where to go. */
function KidCard({ id, name, card, d, L }: { id: string; name: string; card: ChildCard; d: Dict; L: Lang }) {
  const first = firstName(name);
  return (
    <article className="card kid-card" aria-labelledby={`kid-${id}`}>
      <div className="row" style={{ gap: 14 }}>
        <span className="kid-avatar" aria-hidden="true">{first.slice(0, 1)}</span>
        <h2 id={`kid-${id}`} className="kid-name grow">{name}</h2>
      </div>
      <div className="kid-tiles">
        <Link href={`/family/${id}`} className={`kid-tile${card.missing ? " is-bad" : ""}`}><span className="kid-tile-n">{card.missing}</span><span className="kid-tile-w">{d.homeMissing}</span></Link>
        <Link href="/week" className="kid-tile"><span className="kid-tile-n">{card.dueThisWeek}</span><span className="kid-tile-w">{d.homeDueThisWeek}</span></Link>
        <Link href={`/family/${id}`} className="kid-tile"><span className="kid-tile-n is-good">{card.latest ? scoreText(card.latest) : "–"}</span><span className="kid-tile-w">{d.homeLatestGrade}</span></Link>
      </div>
      <p className="muted kid-note">
        {card.note.kind === "missing" && fill(d.homeKidMissing, { title: card.note.item.title, course: card.note.item.courseName })}
        {card.note.kind === "next" && <>{fill(d.homeKidNext, { title: card.note.item.title })} <When iso={card.note.item.dueAt} withTime={false} lang={L} />.</>}
        {card.note.kind === "clear" && d.homeKidClear}
      </p>
      <div className="row" style={{ gap: 8 }}>
        <Link href={`/grades?who=${id}`} className="btn btn-primary">{fill(d.homeKidGrades, { name: first })}</Link>
        <Link href="/week" className="btn">{d.thisWeek}</Link>
      </div>
    </article>
  );
}

type Kid = { id: string; name: string; work: CourseWork[]; tasks: { overdue: StudentTask[]; upcoming: StudentTask[] } };

/** Parents: what's due next across their children (two weeks). */
function ComingUp({ kids, d, L }: { kids: Kid[]; d: Dict; L: Lang }) {
  const list = kids.flatMap((k) => k.tasks.upcoming.map((t) => ({ ...t, kid: k.name })))
    .sort((a, b) => (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9")).slice(0, 6);
  return (
    <section className="card side-card" aria-labelledby="coming-title">
      <h2 id="coming-title" className="label">{d.homeComingUp}</h2>
      {list.length === 0 ? <p className="muted todo-empty">{d.todoNothing}</p> : (
        <ol className="coming-list">
          {list.map((t) => (
            <li key={`${t.kid}${t.id}`} className="coming-row">
              <span className="coming-day"><When iso={t.dueAt} withTime={false} lang={L} /></span>
              <span className="grow" style={{ minWidth: 0 }}>
                <b className="coming-what"><span className="shape s-tri" aria-hidden="true" /> {fill(d.homeDueWhat, { title: t.title })}</b>
                <span className="muted coming-who">{firstName(t.kid)} · {t.courseName}</span>
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Parents: each child's attendance today, in words (the worst mark of the day). */
function AttendanceToday({ kids, marks, d }: { kids: Kid[]; marks: Map<string, DayMark>; d: Dict }) {
  if (!kids.length) return null;
  const word = (m?: DayMark) => {
    if (!m || m.status === "notTaken") return d.homeAttNotTaken;
    const w = { present: d.attPresent, absent: d.attAbsent, tardy: d.attTardy, excused: d.attExcused }[m.status];
    return m.status === "present" ? w : `${w} · ${m.courseName}`;
  };
  return (
    <section className="card side-card" aria-labelledby="att-title">
      <h2 id="att-title" className="label">{d.homeAttToday}</h2>
      <ul className="class-list">
        {kids.map((k) => {
          const m = marks.get(k.id);
          return (
            <li key={k.id} className="att-today-row">
              <span className={`att-dot att-${m?.status ?? "notTaken"}`} aria-hidden="true" />
              <b className="grow">{firstName(k.name)}</b>
              <span className="att-today-word">{word(m)}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
