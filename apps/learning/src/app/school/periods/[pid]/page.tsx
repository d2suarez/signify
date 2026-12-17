import Link from "next/link";
import { notFound } from "next/navigation";
import { requireMe } from "@/lib/auth";
import { isSchoolAdmin, lang } from "@/lib/access";
import { listPeriods } from "@/lib/grades";
import { listCloses } from "@/lib/period-lock";
import { settleIfDue } from "@/lib/closing-due";
import { inside } from "@/lib/closing-rules";
import { periodClasses } from "@/lib/closing";
import { todayIn } from "@/lib/planner";
import { SCHOOL_TZ } from "@/lib/school-grading";
import { dict } from "@/lib/i18n";
import { TopBar } from "@/components/TopBar";
import { SchoolSettingsMain } from "@/components/SchoolSettings";
import { closeError, Hidden, put, schoolDate } from "@/components/Closing";
import { closeNow } from "../closing-actions";

export const dynamic = "force-dynamic";

/**
 * One grading period for a school admin: before closing, what closing does,
 * which classes still have work waiting for a grade, and the button; after,
 * each class's finals, which are open again and which changed since export.
 */
export default async function PeriodPage({ params, searchParams }: { params: Promise<{ pid: string }>; searchParams: Promise<{ error?: string }> }) {
  const me = await requireMe();
  if (!isSchoolAdmin(me)) notFound();
  const [{ pid }, sp, L] = await Promise.all([params, searchParams, lang()]);
  const d = dict(L);
  await settleIfDue(me.tenantId);
  const [periods, closes] = await Promise.all([listPeriods(me.tenantId), listCloses(me.tenantId)]);
  const p = periods.find((x) => x.id === pid);
  if (!p) notFound();
  const close = closes.get(p.id) ?? null;
  const classes = await periodClasses(me.tenantId, p);
  const today = todayIn(SCHOOL_TZ);
  const also = inside(periods, p).filter((x) => !closes.has(x.id));
  const toGrade = classes.reduce((n, c) => n + c.toGrade, 0);

  return (
    <>
      <TopBar />
      <SchoolSettingsMain current="periods" admin school={me.tenantName} d={d} maxWidth={760}>
        <p style={{ margin: 0 }}><Link href="/school/periods">{d.clBackPeriods}</Link></p>
        <div>
          <h1 style={{ fontSize: 34 }}>{p.name}</h1>
          <p className="muted" style={{ margin: 0 }}>{schoolDate(p.startsOn, L)} – {schoolDate(p.endsOn, L)}</p>
        </div>
        {sp.error && <p className="notice notice-bad" role="alert">{closeError(d, sp.error)}</p>}
        {close ? (
          <p style={{ margin: 0 }}>
            <span className="chip">{d.clClosed}</span>{" "}
            {close.by === "auto" ?put(d.clClosedSelf, { date: schoolDate(close.at, L) }) : put(d.clClosedOn, { date: schoolDate(close.at, L), who: close.byName })}
          </p>
        ) : (
          <section className="card stack" aria-labelledby="cl-what" style={{ gap: 10 }}>
            <h2 id="cl-what" style={{ fontSize: 20 }}>{put(d.clWhat, { period: p.name })}</h2>
            <ul style={{ margin: 0, paddingInlineStart: 20 }}>
              <li>{d.clWhat1}</li><li>{d.clWhat2}</li><li>{d.clWhat3}</li><li>{d.clWhat4}</li>
            </ul>
            {also.length > 0 && <p style={{ margin: 0 }}>{put(d.clInsideToo, { list: also.map((x) => x.name).join(", ") })}</p>}
            {toGrade > 0 && <p className="notice" style={{ margin: 0 }}>{put(d.clNotGraded, { n: toGrade })}</p>}
            {today < p.endsOn
              ? <p className="notice" style={{ margin: 0 }}>{put(d.clTooEarly, { period: p.name, date: schoolDate(p.endsOn, L) })}</p>
              : <form action={closeNow}><Hidden v={{ periodId: p.id }} /><button className="btn btn-primary">{put(d.clCloseBtn, { period: p.name })}</button></form>}
          </section>
        )}
        <section className="card" aria-labelledby="cl-classes">
          <h2 id="cl-classes" style={{ fontSize: 18 }}>{d.clClasses}</h2>
          {classes.length === 0 && <p className="empty">{d.clNoClasses}</p>}
          <ul className="list">
            {classes.map((c) => (
              <li key={c.id} style={{ flexWrap: "wrap" }}>
                <span className="grow" style={{ minWidth: 0 }}>
                  <b style={{ overflowWrap: "anywhere" }}>{c.name}</b><br />
                  <span className="muted" style={{ fontSize: 13 }}>
                    {close && <>{put(d.clFinalsCount, { n: c.finals })} · </>}
                    {c.toGrade ? put(d.clToGrade, { n: c.toGrade }) : d.clNoneToGrade}
                  </span>
                </span>
                {c.openUntil && <span className="chip chip-wrap">{put(d.clOpenUntil, { date: schoolDate(c.openUntil, L) })}</span>}
                {c.changedSinceExport > 0 && <span className="chip chip-late chip-wrap">{put(d.clChangedSinceN, { n: c.changedSinceExport })}</span>}
                {close && <Link className="btn btn-sm" href={`/courses/${c.id}/finals?period=${p.id}`}>{d.clFinals}<span className="sr-only">: {c.name}</span></Link>}
              </li>
            ))}
          </ul>
        </section>
      </SchoolSettingsMain>
    </>
  );
}
