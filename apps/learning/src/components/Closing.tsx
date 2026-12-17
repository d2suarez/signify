import Link from "next/link";
import type { Dict, Lang } from "@/lib/i18n";
import { CLOSING_LIMITS, DEFAULT_REOPEN_DAYS } from "@/lib/closing-rules";
import type { ReopenRequest } from "@/lib/closing";
import type { BookClosed } from "@/lib/gradebook";
import type { Period } from "@/lib/periods";
import { SCHOOL_TZ } from "@/lib/school-grading";
import { answer, askToOpen, closeItAgain, takeBack } from "@/app/school/periods/closing-actions";

/** Small pieces shared by the pages about closed grading periods. Server components: plain forms, no script. */

export const put = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));

/** A calendar day ("2026-10-20") or a moment, as the school's own date. */
export function schoolDate(v: string, L: Lang): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(v);
  return new Intl.DateTimeFormat(L === "es" ? "es" : "en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: day ? "UTC" : SCHOOL_TZ })
    .format(new Date(day ? `${v}T12:00:00Z` : v));
}

export function closeError(d: Dict, e: string | undefined): string {
  if (!e) return "";
  return ({
    reason: d.clErrReason, days: put(d.clErrDays, { max: CLOSING_LIMITS.reopenDays }), percent: put(d.clErrPercent, { max: CLOSING_LIMITS.percent }),
    open: d.clErrOpen, waiting: d.clErrWaiting, stale: d.staleSetting,
  } as Record<string, string>)[e] ?? d.clErrMissing;
}

const percentText = (whole: number | null, letter: string, d: Dict) => (whole === null ? d.clNoGrade : `${whole}% · ${letter}`);
export { percentText };

export function Hidden({ v }: { v: Record<string, string> }) {
  return <>{Object.entries(v).map(([k, x]) => <input key={k} type="hidden" name={k} value={x} />)}</>;
}

/** One teacher's request, with the two answers (school admins). */
export function RequestToAnswer({ r, d, L }: { r: ReopenRequest; d: Dict; L: Lang }) {
  const id = `rq-${r.id}`;
  return (
    <li className="stack cl-request" style={{ gap: 8 }}>
      <div>
        <h3 style={{ fontSize: 16, margin: 0 }}><Link href={`/courses/${r.courseId}/finals?period=${r.periodId}`}>{r.courseName}</Link> · {r.periodName}</h3>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>{put(d.clAskedBy, { who: r.askedByName, date: schoolDate(r.askedAt, L) })}</p>
        <p style={{ margin: "4px 0 0", overflowWrap: "anywhere" }}>“{r.reason}”</p>
      </div>
      <div className="row cl-answers">
        <form action={answer} className="row" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
          <Hidden v={{ requestId: r.id, op: "yes" }} />
          <div className="fieldset" style={{ marginTop: 0 }}>
            <label htmlFor={`${id}-days`}>{d.clOpenDays}</label>
            <input id={`${id}-days`} name="days" type="number" min={1} max={CLOSING_LIMITS.reopenDays} required defaultValue={DEFAULT_REOPEN_DAYS} className="field" style={{ width: 110 }} />
          </div>
          <button className="btn btn-primary">{d.clApprove}<span className="sr-only">: {r.courseName}</span></button>
        </form>
        <details>
          <summary className="btn" style={{ display: "inline-flex" }}>{d.clRefuse}<span className="sr-only">: {r.courseName}</span></summary>
          <form action={answer} className="stack" style={{ gap: 8, marginTop: 8 }}>
            <Hidden v={{ requestId: r.id, op: "no" }} />
            <div className="fieldset" style={{ marginTop: 0 }}>
              <label htmlFor={`${id}-note`}>{d.clRefuseNote}</label>
              <textarea id={`${id}-note`} name="note" className="field" rows={2} maxLength={CLOSING_LIMITS.reason} />
            </div>
            <button className="btn" style={{ alignSelf: "flex-start" }}>{d.clRefuse}</button>
          </form>
        </details>
      </div>
    </li>
  );
}

/** Above a closed (or opened again) period's gradebook: what it means, and the teacher's one way forward. */
export function ClosedNote({ courseId, period, closed, request, ungraded, error, d, L }: {
  courseId: string; period: Period; closed: BookClosed; request: ReopenRequest | null; ungraded: number; error?: string; d: Dict; L: Lang;
}) {
  const ids = { courseId, periodId: period.id };
  const waiting = request?.status === "waiting" ? request : null;
  // A "no" matters only while it is the newest word on this class.
  const refused = request?.status === "refused" ? request : null;
  return (
    <section className="card stack cl-note" aria-label={d.clClosed} style={{ gap: 10 }}>
      {error && <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{closeError(d, error)}</p>}
      <p style={{ margin: 0 }}>
        <span className="chip">{closed.state === "closed" ? d.clClosed : d.clOpenAgain}</span>{" "}
        {closed.state === "closed" ? put(d.clGbClosed, { period: period.name }) : put(d.clGbOpen, { date: schoolDate(closed.until!, L) })}
        {closed.state === "closed" && ungraded > 0 && <> {put(d.clGbNotGraded, { n: ungraded })}</>}
      </p>
      {waiting && <p style={{ margin: 0 }}>{put(d.clAskWaiting, { who: waiting.askedByName, date: schoolDate(waiting.askedAt, L) })}</p>}
      {closed.state === "closed" && refused && <p style={{ margin: 0 }}>{d.clAskRefused}{refused.answer && <> “{refused.answer}”</>}</p>}
      <div className="row" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
        <Link className="btn" href={`/courses/${courseId}/finals?period=${period.id}`}>{d.clSeeHistory}</Link>
        {closed.state === "reopened" && (
          <form action={closeItAgain}><Hidden v={{ ...ids, from: "gradebook" }} /><button className="btn">{d.clCloseNow}</button></form>
        )}
        {waiting && <form action={takeBack}><Hidden v={{ ...ids, requestId: waiting.id }} /><button className="btn">{d.clWithdraw}</button></form>}
        {closed.state === "closed" && !waiting && (
          <details open={!!error}>
            <summary className="btn" style={{ display: "inline-flex" }}>{d.clAsk}</summary>
            <form action={askToOpen} className="stack" style={{ gap: 8, marginTop: 8, maxWidth: 520 }}>
              <Hidden v={ids} />
              <div className="fieldset" style={{ marginTop: 0 }}>
                <label htmlFor="cl-why">{d.clAskWhy}</label>
                <textarea id="cl-why" name="reason" className="field" rows={2} required maxLength={CLOSING_LIMITS.reason} />
              </div>
              <button className="btn btn-primary" style={{ alignSelf: "flex-start" }}>{d.clAskSend}</button>
            </form>
          </details>
        )}
      </div>
    </section>
  );
}
