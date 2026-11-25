import Link from "next/link";
import { redirect } from "next/navigation";
import { requireMe, myClasses } from "@/lib/auth";
import { myCourses } from "@/lib/courses";
import { lang } from "@/lib/access";
import { dict } from "@/lib/i18n";
import { teacherTasks } from "@/lib/tasks";
import { todayIn } from "@/lib/planner";
import { SCHOOL_TZ } from "@/lib/school-grading";
import { TopBar } from "@/components/TopBar";
import { When } from "@/components/When";
import { gradingGroups } from "@/lib/grading-view";

export const dynamic = "force-dynamic";

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));

/**
 * Grading (the top bar's tab for teachers): every assignment with handed-in
 * work waiting for a grade, across the classes this person teaches now
 * (Signify ID says which, live). The same list home's To do counts; each
 * row opens that assignment's grader.
 */
export default async function GradingPage() {
  const me = await requireMe();
  const L = await lang();
  const d = dict(L);
  const { ok, classes } = await myClasses();
  const teaching = (await myCourses(me.tenantId, classes, me.id)).filter((c) => c.role === "teacher" && c.kind !== "club");
  if (ok && teaching.length === 0) redirect("/");
  const tasks = await teacherTasks(me, teaching.map((c) => c.id), todayIn(SCHOOL_TZ), new Date());
  const rows = tasks.grade;
  const { total, groups } = gradingGroups(rows);
  return (
    <>
      <TopBar />
      <main className="page stack gq-page">
        <div>
          <h1 style={{ fontSize: 34 }}>{d.gradingTitle}</h1>
          <p className="muted" style={{ margin: 0 }}>{d.gradingHint}</p>
        </div>
        {!ok && <div className="notice notice-bad" role="alert">{d.classesFailed} <a href="/grading">{d.tryAgain}</a></div>}
        {rows.length === 0 ? <p className="card empty" style={{ margin: 0 }}>{d.gradingEmpty}</p> : (
          <>
            <p className="gq-total"><b>{fill(total === 1 ? d.gqTotalOne : d.gqTotal, { n: total })}</b></p>
            {groups.map((g) => (
              <section key={g.courseId} className="gq-class" aria-labelledby={`gq-${g.courseId}`}>
                <div className="row gq-class-head">
                  <span className="gr-initial" aria-hidden="true">{g.courseName.slice(0, 1).toUpperCase()}</span>
                  <h2 id={`gq-${g.courseId}`} className="grow"><Link href={`/courses/${g.courseId}`}>{g.courseName}</Link></h2>
                  <span className="pill">{fill(d.gradingCount, { n: g.count })}</span>
                </div>
                <ul className="grading-list">
                  {g.tasks.map((t) => (
                    <li key={t.id} className="card grading-row">
                      <span className="grading-count" aria-hidden="true">{t.count}</span>
                      <span className="grow" style={{ minWidth: 0 }}>
                        <b className="grading-title"><span className="shape s-tri" aria-hidden="true" /> {t.title}</b>
                        <span className="muted grading-sub">
                          {fill(d.gradingCount, { n: t.count })}
                          {t.dueAt ? <> · {d.gradingDue} <When iso={t.dueAt} lang={L} /></> : <> · {d.noDue}</>}
                        </span>
                      </span>
                      <Link className="btn btn-primary" href={`/assignments/${t.id}/grade`}>{d.gradingOpen}<span className="sr-only">: {t.title}</span></Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </main>
    </>
  );
}
