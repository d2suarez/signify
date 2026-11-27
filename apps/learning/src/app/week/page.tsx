import Link from "next/link";
import { requireMe, myClasses, myChildren } from "@/lib/auth";
import { ctx, lang } from "@/lib/access";
import { studentWork, studentCourses } from "@/lib/family";
import { shownLessonsBetween } from "@/lib/organize";
import { eventsBetween } from "@/lib/clubs";
import { addDays, todayIn } from "@/lib/planner";
import { pickPerson } from "@/lib/grades-view";
import { weekFrom, mondayOf, weekGrid, weekByDay, type GridLesson } from "@/lib/week-grid";
import type { WorkItem } from "@/lib/family";
import { dict, type Dict, type Lang } from "@/lib/i18n";
import { TopBar } from "@/components/TopBar";
import { WorkChip } from "@/components/Work";

export const dynamic = "force-dynamic";

const SCHOOL_TZ = "America/New_York";

const dayName = (day: string, L: Lang, style: "short" | "long" = "short") =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(L === "es" ? "es" : "en-US", { weekday: style, timeZone: "UTC" });
const dateText = (day: string, L: Lang) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString(L === "es" ? "es" : "en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/**
 * This week (redesign Phase 4c, canvas NewStudentWeek + NewParentWeek): a
 * grid of the person's classes down and Monday to Friday across, with the
 * lessons their teachers show students planned for each day and the work
 * due (released grades only). Late / Due this week tiles above; club dates
 * in an events row. Students see their own week, parents each child's
 * (`?who=`, children from Signify ID on every visit); `?week=` any Monday,
 * `?show=work` hides lessons. In the app only: nothing is emailed.
 */
export default async function WeekPage({ searchParams }: { searchParams: Promise<{ who?: string; week?: string; show?: string }> }) {
  const me = await requireMe();
  const sp = await searchParams;
  const L = await lang();
  const d = dict(L);
  const c = ctx(me);
  const today = todayIn(SCHOOL_TZ);
  const now = new Date();

  const [{ ok: classesOk, classes }, { ok: childrenOk, children }] = await Promise.all([myClasses(), myChildren()]);
  const own = classes.filter((k) => k.role === "student");
  const people = [
    ...(own.length ? [{ id: me.id, name: me.name, classes: own, self: true }] : []),
    ...children.map((k) => ({ id: k.id, name: k.display_name, classes: k.classes, self: false })),
  ];
  const person = pickPerson(people, sp.who);
  const monday = weekFrom(sp.week, today);
  const workOnly = sp.show === "work";
  const failed = !classesOk || (!own.length && !childrenOk);

  let grid = null;
  if (person) {
    const [work, courses] = await Promise.all([studentWork(c, person.classes, person.id, now), studentCourses(me.tenantId, person.classes)]);
    const clubs = courses.filter((k) => k.kind === "club");
    const [lessons, events] = await Promise.all([
      shownLessonsBetween(c, work.map((w) => w.course.id), monday, addDays(monday, 4)),
      eventsBetween(c, clubs.map((k) => k.id), monday, addDays(monday, 4)),
    ]);
    grid = weekGrid(work, lessons, events.map((e) => ({
      id: e.id, courseId: e.courseId, courseName: clubs.find((k) => k.id === e.courseId)?.name ?? "", title: e.title, day: e.onDay, time: e.startTime, place: e.place,
    })), monday, today, { workOnly });
  }

  const q = (o: { who?: string; week?: string | null; show?: string | null }) => {
    const p = new URLSearchParams();
    const who = o.who ?? (people.length > 1 ? person?.id : undefined);
    if (who) p.set("who", who);
    const week = o.week === undefined ? (monday !== mondayOf(today) ? monday : null) : o.week;
    if (week) p.set("week", week);
    const show = o.show === undefined ? (workOnly ? "work" : null) : o.show;
    if (show) p.set("show", show);
    const s = p.toString();
    return s ? `/week?${s}` : "/week";
  };
  const thisMonday = mondayOf(today);
  const kicker = monday === thisMonday ? d.wkThis : monday < thisMonday ? d.wkLast : d.wkNext;
  const range = `${dateText(monday, L)} – ${dateText(addDays(monday, 4), L)}`;
  const title = !person ? d.thisWeek : person.self ? d.wkMine : d.wkOf.replace("{name}", person.name);

  return (
    <>
      <TopBar />
      <main className="page page-wide stack wk-page">
        {people.length > 1 && (
          <nav className="gr-people" aria-label={d.gradesWhose}>
            {people.map((p) => (
              <Link key={p.id} href={q({ who: p.id })} className="gr-person" aria-current={p.id === person?.id ? "page" : undefined}>
                <span className="gr-person-dot" aria-hidden="true">{p.name.slice(0, 1).toUpperCase()}</span>
                {p.self ? d.gradesYou : p.name}
              </Link>
            ))}
          </nav>
        )}
        <div className="row wk-head">
          <div className="grow">
            <p className="label" style={{ margin: 0 }}>{kicker} · {range}</p>
            <h1>{title}</h1>
          </div>
          {person && (
            <nav className="seg" aria-label={d.wkShow}>
              <Link className="seg-link" href={q({ show: null })} aria-current={!workOnly ? "page" : undefined}>{d.wkEverything}</Link>
              <Link className="seg-link" href={q({ show: "work" })} aria-current={workOnly ? "page" : undefined}>{d.wkJustWork}</Link>
            </nav>
          )}
          {person && (
            <nav className="row wk-arrows" aria-label={d.wkWeeks} style={{ gap: 6 }}>
              <Link className="btn icon-btn" href={q({ week: addDays(monday, -7) })} aria-label={d.wkPrev} title={d.wkPrev}>‹</Link>
              <Link className="btn" href={q({ week: null })} aria-current={monday === thisMonday ? "page" : undefined}>{d.thisWeek}</Link>
              <Link className="btn icon-btn" href={q({ week: addDays(monday, 7) })} aria-label={d.wkNextWeek} title={d.wkNextWeek}>›</Link>
            </nav>
          )}
        </div>

        {failed && (
          <div className="notice notice-bad" role="alert">{own.length || me.role !== "guardian" ? d.classesFailed : d.childrenFailed} <a href="/week">{d.tryAgain}</a></div>
        )}
        {!failed && !person && (
          <p className="empty">
            {me.role === "guardian" ? d.noChildren : <>{d.weekTeacher} <Link href="/planner">{d.planner}</Link></>}
          </p>
        )}

        {person && grid && (
          <>
            <div className="gr-tiles">
              {grid.late.length > 0 ? (
                person.self
                  ? <Link className="todo-card is-bad" href={`/assignments/${grid.late[0].id}`}><Tile n={grid.late.length} title={d.wkLate} sub={d.wkLateSub.replace("{title}", grid.late[0].title)} /></Link>
                  : <Link className="todo-card is-bad" href={`/grades?who=${person.id}`}><Tile n={grid.late.length} title={d.missing} sub={`${grid.late[0].title} · ${grid.late[0].courseName}`} /></Link>
              ) : (
                <div className="todo-card"><Tile n={0} title={person.self ? d.wkLate : d.missing} sub={d.homeKidClear} /></div>
              )}
              <div className="todo-card"><Tile n={grid.due} title={d.dueThisWeek} sub={d.gradesAlreadyIn.replace("{n}", String(grid.dueIn))} /></div>
            </div>

            <section className="card wk-grid-card" aria-label={d.wkByDay.replace("{who}", title)}>
              <div className="wk-scroll">
                <table className="wk-grid">
                  <thead>
                    <tr>
                      <th scope="col" className="wk-class-col">{d.wkClass}</th>
                      {grid.days.map((x) => (
                        <th key={x.day} scope="col" className={x.today ? "is-today" : undefined} aria-current={x.today ? "date" : undefined}>
                          <span className="wk-dayname">{dayName(x.day, L)}{x.today ? ` · ${d.today}` : ""}</span> <span className="wk-date">{dateText(x.day, L)}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {grid.events.some((e) => e.length) && (
                      <tr className="wk-events">
                        <th scope="row"><span className="shape s-circle" aria-hidden="true" /> {d.wkEvents}</th>
                        {grid.events.map((list, k) => (
                          <td key={k} className={grid.days[k].today ? "is-today" : undefined}>
                            {list.map((e) => (
                              <span key={e.id} className="wk-event"><b>{e.title}</b> <span className="muted">{[e.time, e.courseName].filter(Boolean).join(" · ")}</span></span>
                            ))}
                          </td>
                        ))}
                      </tr>
                    )}
                    {grid.rows.map((r) => (
                      <tr key={r.courseId}>
                        <th scope="row">
                          <Link className="wk-class" href={person.self ? `/courses/${r.courseId}` : `/family/${person.id}`}>
                            <span className="gr-initial" aria-hidden="true">{r.name.slice(0, 1).toUpperCase()}</span>
                            <span className="grow"><b>{r.name}</b>{r.subject && <span className="muted">{r.subject}</span>}</span>
                          </Link>
                        </th>
                        {r.cells.map((cell, k) => (
                          <td key={k} className={grid.days[k].today ? "is-today" : undefined}>
                            <div className="wk-cell"><CellItems lessons={cell.lessons} work={cell.work} self={person.self} d={d} /></div>
                          </td>
                        ))}
                      </tr>
                    ))}
                    {grid.rows.length === 0 && (
                      <tr><td colSpan={6} className="muted">{person.self ? d.gradesNoClasses : d.noCoursesChild}</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
            {/* Phones (Phase 4o): the same week a day at a time; the grid above is hidden under 700px and this list shows instead. */}
            <section className="wk-days" aria-label={d.wkByDay.replace("{who}", title)}>
              {weekByDay(grid).map((x) => (
                <section key={x.day} className={`card wk-day${x.today ? " is-today" : ""}`} aria-labelledby={`wkd-${x.day}`}>
                  <h2 id={`wkd-${x.day}`} className="wk-day-head" aria-current={x.today ? "date" : undefined}>
                    <span className="wk-dayname">{dayName(x.day, L, "long")}</span> <span className="wk-date">{dateText(x.day, L)}</span>
                    {x.today && <span className="wk-day-today">{d.today}</span>}
                  </h2>
                  {x.events.map((e) => (
                    <p key={e.id} className="wk-day-event"><span className="shape s-circle" aria-hidden="true" /> <b>{e.title}</b> <span className="muted">{[e.time, e.courseName].filter(Boolean).join(" · ")}</span></p>
                  ))}
                  {x.classes.map((k) => (
                    <div key={k.courseId} className="wk-day-class">
                      <p className="wk-day-cname"><span className="gr-initial" aria-hidden="true">{k.name.slice(0, 1).toUpperCase()}</span><b>{k.name}</b></p>
                      <div className="wk-cell"><CellItems lessons={k.lessons} work={k.work} self={person.self} d={d} /></div>
                    </div>
                  ))}
                  {x.events.length === 0 && x.classes.length === 0 && <p className="muted wk-day-none">{d.ctNothingPlanned}</p>}
                </section>
              ))}
              {grid.rows.length === 0 && <p className="muted">{person.self ? d.gradesNoClasses : d.noCoursesChild}</p>}
            </section>
            <Legend d={d} self={person.self} name={person.name} />
          </>
        )}
      </main>
    </>
  );
}

/** A day's lessons and work in one class: students open them, parents read only. */
function CellItems({ lessons, work, self, d }: { lessons: GridLesson[]; work: WorkItem[]; self: boolean; d: Dict }) {
  return (
    <>
      {lessons.map((l) => (
        <span key={l.id} className="wk-lesson">
          <span className="shape s-arch" aria-hidden="true" />
          {self ? <Link href={`/lessons/${l.id}`}>{l.title}</Link> : l.title}
        </span>
      ))}
      {work.map((w) => {
        const inner = <><span className="wk-work-title"><span className="shape s-tri" aria-hidden="true" />{w.title}</span><WorkChip item={w} d={d} /></>;
        return self
          ? <Link key={w.id} className="wk-work" href={`/assignments/${w.id}`}>{inner}</Link>
          : <span key={w.id} className="wk-work">{inner}</span>;
      })}
    </>
  );
}

function Tile({ n, title, sub }: { n: number; title: string; sub: string }) {
  return (
    <>
      <span className="todo-card-n">{n}</span>
      <span className="grow"><span className="todo-card-title">{title}</span><span className="todo-card-sub">{sub}</span></span>
    </>
  );
}

function Legend({ d, self, name }: { d: Dict; self: boolean; name: string }) {
  return (
    <div className="wk-legend">
      <span><span className="shape s-arch" aria-hidden="true" /> {d.wkLesson}</span>
      <span><span className="shape s-tri" aria-hidden="true" /> {d.wkWorkDue}</span>
      <span><span className="shape s-circle" aria-hidden="true" /> {d.wkClubDate}</span>
      <span className="grow" />
      <span>{self ? d.wkNoteStudent : d.wkNoteParent.replace("{name}", name)} {d.weekNoEmail}</span>
    </div>
  );
}
