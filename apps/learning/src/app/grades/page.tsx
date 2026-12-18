import Link from "next/link";
import { requireMe, myClasses, myChildren } from "@/lib/auth";
import { ctx, lang } from "@/lib/access";
import { studentWork, type CourseWork, type WorkItem } from "@/lib/family";
import { listPeriods } from "@/lib/grades";
import { periodOn } from "@/lib/periods";
import { todayIn } from "@/lib/planner";
import { gradesSummary, levelFill, pickPerson } from "@/lib/grades-view";
import { studentAttendance } from "@/lib/my-attendance";
import { gpaText } from "@/lib/grade-scale";
import { levelLabel, levelWords, roundLevel, topLevel } from "@/lib/standards-math";
import { dict, type Dict, type Lang } from "@/lib/i18n";
import { TopBar } from "@/components/TopBar";
import { WorkChip } from "@/components/Work";
import { NotesFold } from "@/components/WorkText";
import { When } from "@/components/When";

export const dynamic = "force-dynamic";

const SCHOOL_TZ = "America/New_York";

/**
 * Grades (redesign Phase 4b, canvas NewStudentGrades + NewParentGrades):
 * a student's own grades, or a parent's child's (`?who=`, children from
 * Signify ID on every visit, verified links only). A grading period
 * switcher (the school's periods + Whole year), a missing-work banner or
 * the parent's Missing / Due / Absences tiles, one row per class that opens
 * to its work and standards, and new feedback at the side. Released grades
 * only, as everywhere a student or parent looks (family.ts).
 */
export default async function GradesPage({ searchParams }: { searchParams: Promise<{ who?: string; period?: string }> }) {
  const me = await requireMe();
  const sp = await searchParams;
  const L = await lang();
  const d = dict(L);
  const c = ctx(me);
  const now = new Date();
  const today = todayIn(SCHOOL_TZ);

  const [{ ok: classesOk, classes }, { ok: childrenOk, children }, periods] = await Promise.all([myClasses(), myChildren(), listPeriods(me.tenantId)]);
  const own = classes.filter((k) => k.role === "student");
  const people = [
    ...(own.length ? [{ id: me.id, name: me.name, classes: own, self: true }] : []),
    ...children.map((k) => ({ id: k.id, name: k.display_name, classes: k.classes, self: false })),
  ];
  const person = pickPerson(people, sp.who);
  const period = sp.period === "year" ? null
    : periods.find((p) => p.id === sp.period) ?? periodOn(periods, today);
  const failed = !classesOk || (!own.length && !childrenOk);

  const work = person ? await studentWork(c, person.classes, person.id, now, period) : [];
  const sum = gradesSummary(work, today, now);
  const att = person && !person.self ? await studentAttendance(me.tenantId, work.map((w) => w.course.id), person.id) : null;
  let absences = 0, tardies = 0;
  for (const a of att?.values() ?? []) { absences += a.counts.absent; tardies += a.counts.tardy; }

  const q = (o: { who?: string; period?: string }) => {
    const p = new URLSearchParams();
    const who = o.who ?? (people.length > 1 ? person?.id : undefined);
    if (who) p.set("who", who);
    const per = o.period ?? sp.period;
    if (per) p.set("period", per);
    const s = p.toString();
    return s ? `/grades?${s}` : "/grades";
  };
  const title = !person ? d.grades : person.self ? d.gradesMine : d.gradesOf.replace("{name}", person.name);

  return (
    <>
      <TopBar />
      <main className="page stack gr-page">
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
        <div className="row gr-head">
          <h1 className="grow">{title}</h1>
          {periods.length > 0 && person && (
            <nav className="seg seg-wrap" aria-label={d.period}>
              {periods.map((p) => (
                <Link key={p.id} href={q({ period: p.id })} className="seg-link" aria-current={period?.id === p.id ? "page" : undefined}>{p.name}</Link>
              ))}
              <Link href={q({ period: "year" })} className="seg-link" aria-current={!period ? "page" : undefined}>{d.wholeYear}</Link>
            </nav>
          )}
        </div>

        {failed && (
          <div className="notice notice-bad" role="alert">{own.length || me.role !== "guardian" ? d.classesFailed : d.childrenFailed} <a href="/grades">{d.tryAgain}</a></div>
        )}
        {!failed && !person && <p className="empty">{d.gradesNobody}</p>}

        {person && person.self && sum.missing.length > 0 && (
          <Link className="gr-banner" href={`/assignments/${sum.missing[0].id}`}>
            <span className="shape s-tri" aria-hidden="true" />
            <span className="grow">
              <b>{(sum.missing.length === 1 ? d.gradesMissingOne : d.gradesMissingMany).replace("{n}", String(sum.missing.length))}</b>{" "}
              {d.gradesMissingFirst.replace("{title}", sum.missing[0].title).replace("{course}", sum.missing[0].courseName)}
            </span>
            <span className="btn btn-sm">{d.gradesHandItIn}</span>
          </Link>
        )}

        {person && !person.self && (
          <div className="gr-tiles">
            <a className={`todo-card${sum.missing.length ? " is-bad" : ""}`} href={sum.missing.length ? `#w-${sum.missing[0].id}` : undefined}>
              <span className="todo-card-n">{sum.missing.length}</span>
              <span className="grow">
                <span className="todo-card-title">{d.missing}</span>
                <span className="todo-card-sub">{sum.missing.length ? `${sum.missing[0].title} · ${sum.missing[0].courseName}` : d.homeKidClear}</span>
              </span>
            </a>
            <div className="todo-card">
              <span className="todo-card-n">{sum.dueThisWeek}</span>
              <span className="grow">
                <span className="todo-card-title">{d.dueThisWeek}</span>
                <span className="todo-card-sub">{d.gradesAlreadyIn.replace("{n}", String(sum.dueHandedIn))}</span>
              </span>
            </div>
            <Link className="todo-card" href={`/family/${person.id}`}>
              <span className="todo-card-n">{absences}</span>
              <span className="grow">
                <span className="todo-card-title">{absences === 1 ? d.gradesAbsence : d.gradesAbsences}</span>
                <span className="todo-card-sub">{d.gradesTardies.replace("{n}", String(tardies))}</span>
              </span>
            </Link>
          </div>
        )}

        {person && (
          <div className="gr-cols">
            <section className="gr-classes stack" aria-label={d.gradesClasses} style={{ gap: 10 }}>
              {work.length === 0 && <p className="empty">{person.self ? d.gradesNoClasses : d.noCoursesChild}</p>}
              {work.map((w, i) => (
                <ClassRow key={w.course.id} w={w} d={d} L={L} open={i === 0 || w.items.some((x) => x.status === "missing" || x.status === "overdue")}
                  fresh={sum.newByCourse[w.course.id] || 0} self={person.self} childId={person.self ? null : person.id} />
              ))}
            </section>
            <aside className="gr-side stack" style={{ gap: 12 }}>
              <h2 className="label">{person.self ? d.homeNewFeedback : d.gradesRecentFeedback}</h2>
              {sum.feedback.length === 0 && <p className="muted" style={{ margin: 0 }}>{d.noNewGrades}</p>}
              {sum.feedback.slice(0, 6).map((f) => {
                const inner = (
                  <>
                    <span className="row" style={{ gap: 10, alignItems: "baseline" }}>
                      <b className="grow">{f.title}</b>
                      {f.score !== null && <span className="gr-fb-score">{f.score}/{f.points}</span>}
                    </span>
                    <span className="muted" style={{ fontSize: 13 }}>{f.courseName}{f.gradedAt && <> · <When iso={f.gradedAt} lang={L} withTime={false} /></>}</span>
                    {f.comment && <span className="gr-fb-quote">“{f.comment}”</span>}
                  </>
                );
                return person.self
                  ? <Link key={f.id} className="gr-fb card" href={`/assignments/${f.id}`}>{inner}</Link>
                  : <div key={f.id} className="gr-fb card">{inner}</div>;
              })}
              <p className="muted" style={{ fontSize: 13, margin: 0 }}>{person.self ? d.gradesNoteStudent : d.gradesNoteParent.replace("{name}", person.name)}</p>
            </aside>
          </div>
        )}
      </main>
    </>
  );
}

function ClassRow({ w, d, L, open, fresh, self, childId }: { w: CourseWork; d: Dict; L: Lang; open: boolean; fresh: number; self: boolean; childId: string | null }) {
  const id = `gr-${w.course.id}`;
  const top = w.standards ? topLevel(w.standards.settings) : 0;
  return (
    <details className="card gr-class" open={open}>
      <summary aria-describedby={`${id}-g`}>
        <span className="gr-chev" aria-hidden="true" />
        <span className="gr-initial" aria-hidden="true">{w.course.name.slice(0, 1).toUpperCase()}</span>
        <span className="grow gr-class-name">
          <b id={id}>{w.course.name}</b>
          {w.course.subject && <span className="muted">{w.course.subject}</span>}
        </span>
        {fresh > 0 && <span className="pill pill-count">{d.gradesNewCount.replace("{n}", String(fresh))}</span>}
        <span className="gr-grade" id={`${id}-g`}>
          {w.whole === null ? <span className="muted" style={{ fontSize: 14 }}>{d.noGradeYet}</span> : (
            <>
              <span className="gr-letter">{w.letter}</span>
              <span className="muted">{w.whole}%{w.gpa == null ? "" : ` · ${d.gpaShort.replace("{n}", gpaText(w.gpa))}`}</span>
            </>
          )}
          {w.final && w.whole !== null && <span className="chip chip-done">{d.clFinal}</span>}
        </span>
      </summary>
      <div className="gr-body stack" style={{ gap: 12 }}>
        {w.items.length === 0 ? <p className="muted" style={{ margin: 0 }}>{d.noAssignmentsStudent}</p> : (
          <div className="table-wrap">
            <table className="gr-table">
              <thead><tr><th scope="col">{d.gradesWork}</th><th scope="col">{d.due}</th><th scope="col" className="num">{d.score}</th></tr></thead>
              <tbody>
                {w.items.map((it) => (
                  <tr key={it.id} id={`w-${it.id}`}>
                    <td>
                      {self ? <Link href={`/assignments/${it.id}`}><b>{it.title}</b></Link> : <b>{it.title}</b>}
                      <Note it={it} d={d} />
                      <NotesFold notes={it.notes} d={d} />
                    </td>
                    <td className="muted nowrap">{it.dueAt ? <When iso={it.dueAt} lang={L} withTime={false} /> : d.noDue}</td>
                    <td className="num"><WorkChip item={it} d={d} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {w.standards && w.standards.list.length > 0 && (
          <section aria-labelledby={`${id}-std`}>
            <div className="row" style={{ gap: 8 }}>
              <h3 id={`${id}-std`} className="label grow" style={{ margin: 0 }}>{d.standards}</h3>
              <span className="muted" style={{ fontSize: 12 }}>{d.convertedNote}</span>
            </div>
            <ul className="gr-std">
              {w.standards.list.map((s) => {
                const fill = levelFill(s.level, top);
                const word = s.level === null ? d.noLevelYet : levelLabel(w.standards!.settings, roundLevel(s.level), levelWords(d));
                return (
                  <li key={s.id}>
                    <span className="grow"><b>{s.code}</b> <span className="muted">{s.description}</span></span>
                    <span className="gr-bar" role="img" aria-label={`${s.code}: ${word}${s.level === null ? "" : ` (${s.level} / ${top})`}`}>
                      {Array.from({ length: top }, (_, k) => <span key={k} className={k < fill ? `on lv-${Math.min(fill, 4)}` : ""} />)}
                    </span>
                    <b className="gr-bar-word">{word}</b>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        <div className="row" style={{ gap: 8 }}>
          <Link className="btn btn-sm" href={childId ? `/family/${childId}` : `/courses/${w.course.id}`}>{d.gradesClassPage}</Link>
        </div>
      </div>
    </details>
  );
}

function Note({ it, d }: { it: WorkItem; d: Dict }) {
  const text = it.status === "graded" && it.comment ? `“${it.comment}”`
    : it.status === "handedIn" ? d.gradesWaiting
      : it.lateTaken ? d.gradesLateTaken.replace("{n}", String(it.lateTaken.percent))
        : "";
  return text ? <span className="gr-note">{text}</span> : null;
}
