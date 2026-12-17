import Link from "next/link";
import { notFound } from "next/navigation";
import { requireMe } from "@/lib/auth";
import { ctx, finalsAccess, lang, studentsOf } from "@/lib/access";
import { listPeriods } from "@/lib/grades";
import { buildGradebook, type Student } from "@/lib/gradebook";
import { settleIfDue } from "@/lib/closing-due";
import { finalHistory, lastExport, markFinalsSeen, timesOpened, type FinalVersion } from "@/lib/closing";
import { changedSince, CLOSING_LIMITS, DEFAULT_REOPEN_DAYS } from "@/lib/closing-rules";
import { gradeFor, wholePercent } from "@/lib/grade-math";
import type { ScaleRow } from "@/lib/grade-scale";
import { dict, type Dict, type Lang } from "@/lib/i18n";
import { TopBar } from "@/components/TopBar";
import { ClassHeader } from "@/components/ClassHeader";
import { closeError, Hidden, percentText, put, schoolDate } from "@/components/Closing";
import { closeItAgain, openAgain, saveFinal } from "@/app/school/periods/closing-actions";

export const dynamic = "force-dynamic";

/**
 * A class's finals for a closed grading period: each student's saved final
 * and every version of it with who, when and why. Its teachers read it; a
 * school admin can also change one final or open the class again. Students
 * and parents get a 404 (finalsAccess).
 */
export default async function FinalsPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ period?: string; error?: string; at?: string }>;
}) {
  await requireMe();
  const [{ id }, sp, L] = await Promise.all([params, searchParams, lang()]);
  const d = dict(L);
  const access = await finalsAccess(id);
  if (!access) notFound();
  const { me, course, teacher, admin } = access;
  const period = (await listPeriods(me.tenantId)).find((p) => p.id === sp.period);
  if (!period) notFound();

  const { ok, students } = await studentsOf(access);
  await settleIfDue(me.tenantId);
  const history = await finalHistory(me.tenantId, course.id, period.id);
  // Someone with a final who has left the class since is still listed; Signify ID no longer gives their name.
  const here = new Set(students.map((s) => s.id));
  const gone: Student[] = [...history.keys()].filter((k) => !here.has(k)).map((k) => ({ id: k, name: d.quizFormerStudent, sortKey: "", factsName: "" }));
  const gb = await buildGradebook(ctx(me), course.id, [...students, ...gone], period);
  const [opened, sent] = await Promise.all([timesOpened(me.tenantId, course.id, period.id), lastExport(me.tenantId, course.id, period.id)]);
  if (teacher) await markFinalsSeen(me.tenantId, me.id, course.id, period.id);
  const ids = { courseId: course.id, periodId: period.id };
  const closed = gb.closed;
  const topError = sp.error && (!sp.at || sp.at === "open") ? closeError(d, sp.error) : "";

  return (
    <>
      <TopBar crumbs={admin ? <Link href={`/school/periods/${period.id}`}>{period.name}</Link> : <Link href={`/courses/${course.id}/gradebook?period=${period.id}`}>{d.gradebook}</Link>}
        below={teacher ? <ClassHeader course={course} d={d} tab="gradebook" /> : undefined} />
      <main className="page stack" style={{ maxWidth: 860 }}>
        <div>
          {!teacher && <p className="label" style={{ margin: 0 }}>{course.name}</p>}
          <h1 style={{ fontSize: 30 }}>{put(d.clFinalsOf, { period: period.name })}</h1>
          <p className="muted" style={{ margin: 0 }}>{closed ? put(d.clFinalsHint, { period: period.name }) : put(d.clNotClosed, { period: period.name })}</p>
        </div>
        {!ok && <p className="notice notice-bad" role="alert">{d.rosterFailed}</p>}

        {closed?.state === "reopened" && (
          <div className="notice row" style={{ flexWrap: "wrap" }}>
            <span className="grow">{put(d.clGbOpen, { date: schoolDate(closed.until!, L) })}</span>
            <form action={closeItAgain}><Hidden v={ids} /><button className="btn btn-sm">{d.clCloseNow}</button></form>
          </div>
        )}

        {closed && ok && (
          <section className="card" aria-labelledby="fin-list">
            <h2 id="fin-list" style={{ fontSize: 18 }}>{d.msgStudents}</h2>
            {gb.rows.length === 0 && <p className="empty">{d.clNoFinals}</p>}
            <ul className="list">
              {gb.rows.map((r) => (
                <FinalRow key={r.student.id} d={d} L={L} ids={ids} admin={admin} scale={gb.scale}
                  student={r.student} left={!here.has(r.student.id)} whole={r.whole} letter={r.letter} worked={r.saved?.worked ?? null}
                  versions={history.get(r.student.id) ?? []}
                  changed={!!sent && changedSince(sent.grades, r.student.id, { whole: r.whole, letter: r.letter })}
                  error={sp.at === r.student.id ? closeError(d, sp.error) : ""} />
              ))}
            </ul>
          </section>
        )}

        {admin && closed?.state === "closed" && (
          <section className="card stack" id="open" aria-labelledby="open-t" style={{ gap: 10 }}>
            <h2 id="open-t" style={{ fontSize: 18 }}>{d.clReopenTitle}</h2>
            <p className="muted" style={{ margin: 0 }}>{d.clReopenHint}</p>
            {topError && <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{topError}</p>}
            <form action={openAgain} className="stack" style={{ gap: 10 }}>
              <Hidden v={ids} />
              <div className="fieldset" style={{ marginTop: 0 }}>
                <label htmlFor="open-days">{put(d.clDaysRange, { max: CLOSING_LIMITS.reopenDays })}</label>
                <input id="open-days" name="days" type="number" min={1} max={CLOSING_LIMITS.reopenDays} required defaultValue={DEFAULT_REOPEN_DAYS} className="field" style={{ maxWidth: 140 }} />
              </div>
              <div className="fieldset" style={{ marginTop: 0 }}>
                <label htmlFor="open-why">{d.clWhy}</label>
                <textarea id="open-why" name="reason" className="field" rows={2} required maxLength={CLOSING_LIMITS.reason} />
              </div>
              <div>
                <label className="check" style={{ whiteSpace: "normal" }}><input type="checkbox" name="useCurrent" aria-describedby="open-cur" /> {d.clUseCurrent}</label>
                <p id="open-cur" className="muted" style={{ margin: "2px 0 0", fontSize: 13 }}>{d.clUseCurrentHint}</p>
              </div>
              <button className="btn btn-primary" style={{ alignSelf: "flex-start" }}>{d.clApprove}</button>
            </form>
          </section>
        )}

        {opened.length > 0 && (
          <section className="card" aria-labelledby="opened-t">
            <h2 id="opened-t" style={{ fontSize: 18 }}>{d.clTimesOpened}</h2>
            <ul className="list">
              {opened.map((o) => (
                <li key={o.id}>
                  <span className="grow" style={{ minWidth: 0 }}>
                    {put(d.clOpenedLine, { from: schoolDate(o.openedAt, L), to: schoolDate(o.closedAt ?? o.until, L), who: o.byName })}<br />
                    <span className="muted" style={{ overflowWrap: "anywhere" }}>{d.clReason}: {o.reason}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </>
  );
}

function FinalRow({ d, L, ids, admin, scale, student, left, whole, letter, worked, versions, changed, error }: {
  d: Dict; L: Lang; ids: { courseId: string; periodId: string }; admin: boolean; scale: ScaleRow[]; student: Student; left: boolean;
  whole: number | null; letter: string; worked: number | null; versions: FinalVersion[]; changed: boolean; error: string;
}) {
  const id = student.id, bySchool = versions[0]?.kind === "override";
  const word = (v: FinalVersion) => (v.kind === "override" ? put(d.clVerOverride, { who: v.byName }) : v.kind === "reclose" ? d.clVerReclose : d.clVerClose);
  return (
    <li id={`s-${id}`} className="cl-final">
      <div className="row" style={{ flexWrap: "wrap" }}>
        <span className="grow" style={{ minWidth: 0 }}>
          <b style={{ overflowWrap: "anywhere" }}>{student.name}</b>
          {left && <> <span className="muted" style={{ fontSize: 13 }}>· {d.clLeftClass}</span></>}
          {bySchool && <> <span className="chip chip-wrap">{d.clBySchool}</span></>}
          {changed && <> <span className="chip chip-late chip-wrap" title={d.clChangedSinceHint}>{d.clChangedSince}</span></>}
        </span>
        <b className="cl-grade">{percentText(whole, letter, d)}</b>
      </div>
      <div className="row cl-more">
        {versions.length > 0 && (
          <details>
            <summary>{d.clHistory} ({versions.length})<span className="sr-only">: {student.name}</span></summary>
            <ol className="cl-versions">
              {versions.map((v) => (
                <li key={v.version}>
                  <b>{percentText(v.whole, v.letter, d)}</b> · {word(v)} · <span className="muted">{schoolDate(v.at, L)}</span>
                  {v.reason && <><br /><span style={{ overflowWrap: "anywhere" }}>{d.clReason}: {v.reason}</span></>}
                </li>
              ))}
            </ol>
          </details>
        )}
        {admin && (
          <details open={!!error}>
            <summary>{d.clChange}<span className="sr-only">: {student.name}</span></summary>
            <form action={saveFinal} className="stack" style={{ gap: 8, marginTop: 8 }} aria-label={put(d.clChangeFor, { name: student.name })}>
              <Hidden v={{ ...ids, studentId: id }} />
              {error && <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{error}</p>}
              {worked !== null && <p className="muted" style={{ margin: 0 }}>{put(d.clScoresGive, { grade: percentText(worked, gradeFor(worked, scale).letter, d) })}</p>}
              <div className="fieldset" style={{ marginTop: 0 }}>
                <label htmlFor={`p-${id}`}>{d.clNewPercent}</label>
                <input id={`p-${id}`} name="percent" inputMode="decimal" autoComplete="off" className="field" style={{ maxWidth: 140 }}
                  defaultValue={versions[0]?.percent == null ? "" : wholePercent(versions[0].percent)} />
              </div>
              <div className="fieldset" style={{ marginTop: 0 }}>
                <label htmlFor={`w-${id}`}>{d.clWhy}</label>
                <textarea id={`w-${id}`} name="reason" className="field" rows={2} required maxLength={CLOSING_LIMITS.reason} />
              </div>
              <button className="btn btn-primary" style={{ alignSelf: "flex-start" }}>{d.clSaveFinal}</button>
            </form>
          </details>
        )}
      </div>
    </li>
  );
}
