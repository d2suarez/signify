import Link from "next/link";
import { notFound } from "next/navigation";
import { requireMe } from "@/lib/auth";
import { academicAccess as courseAccess, ctx, isSchoolAdmin, lang, studentsOf } from "@/lib/access";
import { buildGradebook, periodOn } from "@/lib/gradebook";
import { listPeriods } from "@/lib/grades";
import { childrenOf } from "@/lib/periods";
import { listAssignments } from "@/lib/assignments";
import { syncToolScores } from "@/lib/lti-tool-sync";
import { catchUpClass } from "@/lib/quiz-sync";
import { dict } from "@/lib/i18n";
import { TopBar } from "@/components/TopBar";
import { ClassHeader } from "@/components/ClassHeader";
import GradebookGrid from "@/components/GradebookGrid";
import StandardsGradebook from "@/components/StandardsGradebook";
import { levelLabel, levelWords, topLevel } from "@/lib/standards-math";
import { datesSetOn, lockCheck } from "@/lib/period-lock";
import { lastExport, lastRequest, markFinalsSeen } from "@/lib/closing";
import { autoCloses, changedSince, lastGraceDay } from "@/lib/closing-rules";
import { schoolClosing, SCHOOL_TZ } from "@/lib/school-grading";
import { addDays, todayIn } from "@/lib/planner";
import { classChanges, classGrading } from "@/lib/class-grading";
import { ClosedNote, put, schoolDate } from "@/components/Closing";

export const dynamic = "force-dynamic";

/** "Oct 20" from "2026-10-20" (a calendar day, so no time zone applies). */
function shortDay(day: string, L: string) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(L === "es" ? "es" : "en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export default async function GradebookPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ period?: string; error?: string }>;
}) {
  await requireMe();
  const { id } = await params;
  const sp = await searchParams;
  const L = await lang();
  const d = dict(L);
  const access = await courseAccess(id);
  if (!access || access.course.role !== "teacher") notFound();
  const { me, course } = access;

  const periods = await listPeriods(me.tenantId);
  // The period asked for; else the deepest one today is in (the quarter); else the whole year.
  const period = sp.period === "year" ? null
    : periods.find((p) => p.id === sp.period) ?? periodOn(periods, new Date().toISOString().slice(0, 10));
  const all = await listAssignments(ctx(me), course.id);
  await syncToolScores(access, all);
  const { ok, students } = await studentsOf(access);
  if (ok) await catchUpClass(access, all, new Set(students.map((s) => s.id)));
  const gb = await buildGradebook(ctx(me), course.id, students, period, { live: true });
  // A closed period (closing.ts): its FACTS list is always the saved finals, also while the class is open again.
  const finals = gb.closed ? (gb.closed.saved ? gb : await buildGradebook(ctx(me), course.id, students, period)) : null;
  const [lock, sent, request, closing, setOn, policy, changes] = await Promise.all([
    lockCheck(me.tenantId, course.id),
    period && finals ? lastExport(me.tenantId, course.id, period.id) : Promise.resolve(null),
    period && gb.closed ? lastRequest(me.tenantId, course.id, period.id) : Promise.resolve(null),
    schoolClosing(me.tenantId), datesSetOn(me.tenantId), classGrading(ctx(me), course.id), classChanges(ctx(me), course.id, 5),
  ]);
  // A school setting that moved this class's grades in the last two weeks.
  const bySchool = changes.find((c) => c.what === "school" && Date.parse(c.at) > Date.now() - 14 * 86_400_000);
  const finalOf = new Map((finals?.rows ?? []).map((r) => [r.student.id, {
    percent: r.grade.percent, whole: r.whole, letter: r.letter, gpa: r.gpa, dropped: r.grade.dropped,
    bySchool: r.saved?.kind === "override", sinceExport: !!sent && changedSince(sent.grades, r.student.id, { whole: r.whole, letter: r.letter }),
  }]));
  // This page shows an answered request, and marks finals the school changed while they're the ones on it: home's notice can go.
  if (period && gb.closed && (gb.closed.saved || ![...finalOf.values()].some((f) => f.bySchool))) {
    await markFinalsSeen(me.tenantId, me.id, course.id, period.id);
  }
  // Every cell of a closed period is read-only; elsewhere (a semester still open), the work due in a closed quarter is.
  const locked = gb.assignments.filter((a) => gb.closed?.saved || lock(a.dueOn)).map((a) => a.id);
  const lockNames = gb.closed?.saved ? [] : [...new Set(gb.assignments.flatMap((a) => lock(a.dueOn) ?? []))];
  const ungraded = gb.rows.reduce((n, r) => n + gb.assignments.filter((a) => {
    const c = r.cells[a.id];
    return c.handedIn && c.score === null && !c.flag && !(gb.standards && gb.standards.aligned[a.id]?.length);
  }).length, 0);
  const today = todayIn(SCHOOL_TZ);
  const last = period ? lastGraceDay(period, closing.value) : "";
  const finishBy = period && !gb.closed && closing.version > 0 && today > period.endsOn && today <= last
    ? put(autoCloses(period, setOn.get(period.id) ?? null, closing.value, addDays(last, 1)) ? d.clFinishAuto : d.clFinishBy, { period: period.name, date: schoolDate(last, L) })
    : "";

  return (
    <>
      <TopBar below={<ClassHeader course={course} d={d} tab="gradebook" />} />
      <main className="page page-wide stack">
        <div className="row" style={{ alignItems: "flex-end" }}>
          <div className="grow" style={{ flex: 1 }}>
            <p className="muted" style={{ margin: 0, fontSize: 14 }}>{d.gradebook}</p>
            <h1 style={{ fontSize: 30 }}>{period ? `${period.name} · ${shortDay(period.startsOn, L)} – ${shortDay(period.endsOn, L)}` : d.wholeYear}</h1>
            {period && childrenOf(periods, period.id).length > 0 && (
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>{d.periodCountsAll.replace("{list}", childrenOf(periods, period.id).map((k) => k.name).join(", "))}</p>
            )}
          </div>
          <nav className="seg" aria-label={d.period}>
            {periods.map((p) => (
              <Link key={p.id} href={`?period=${p.id}`} aria-current={period?.id === p.id ? "page" : undefined}
                className={p.depth ? "seg-link seg-sub" : "seg-link"}>{p.name}</Link>
            ))}
            <Link href="?period=year" aria-current={!period ? "page" : undefined} className="seg-link">{d.wholeYear}</Link>
          </nav>
        </div>

        {periods.length === 0 && (
          <p className="notice">
            {d.noPeriods} {isSchoolAdmin(me) && <Link href="/school/periods">{d.setPeriods}</Link>}
          </p>
        )}
        {period && gb.closed && (
          <ClosedNote courseId={course.id} period={period} closed={gb.closed} request={request} ungraded={ungraded} error={sp.error} d={d} L={L} />
        )}
        {finishBy && <p className="notice" style={{ margin: 0 }}>{finishBy}</p>}
        {lockNames.length > 0 && <p className="notice" style={{ margin: 0 }}>{put(d.clGbSomeClosed, { list: lockNames.join(", ") })}</p>}
        {!!policy?.differences.length && <p className="notice" style={{ margin: 0 }}>{d.gcDiff} <Link href={`/courses/${course.id}/settings#how`}>{d.gcSee}</Link></p>}
        {bySchool?.what === "school" && (
          <p className="notice" style={{ margin: 0 }}>{d[`gcSchool_${bySchool.became.setting}`].replace("{n}", String(bySchool.became.students ?? 0))} <Link href={`/courses/${course.id}/settings#history`}>{d.gcHistory}</Link></p>
        )}
        {!ok && <div className="notice notice-bad" role="alert">{d.rosterFailed}</div>}
        {ok && students.length === 0 && <p className="empty">{d.noStudents}</p>}
        {ok && students.length > 0 && gb.standards && (() => {
          const sb = gb.standards, top = topLevel(sb.settings);
          return (
            <StandardsGradebook
              key={`${period?.id || "year"} ${gb.closed?.state ?? ""}`}
              courseId={course.id}
              periodKey={period?.id || "year"}
              summaryText={{ recent: d.summaryRecent, mean: d.summaryMean, highest: d.summaryHighest }[sb.settings.summary].toLowerCase()}
              labels={Array.from({ length: top }, (_, i) => levelLabel(sb.settings, top - i, levelWords(d)))}
              standards={sb.standards.map((s) => ({ id: s.id, code: s.code, description: s.description }))}
              rows={gb.rows.map((r) => ({
                id: r.student.id, name: r.student.name, factsName: r.student.factsName, guessed: !r.student.official,
                summaries: r.standards!.summaries, average: r.standards!.average, whole: r.whole, letter: r.letter, gpa: r.gpa,
                final: finalOf.get(r.student.id),
              }))}
              reopened={gb.closed?.state === "reopened"}
              assignments={gb.assignments.map((a) => ({ id: a.id, title: a.title, aligned: sb.aligned[a.id].length, published: a.published }))}
              conversion={sb.settings.conversion}
              scale={gb.scale}
              bandName={gb.band.id === "own" ? d.gcOwnScale : gb.band.name} bandPicked={gb.band.from === "teacher"}
              checks={{
                missing: gb.checks.missing.map((m) => `${m.student}, ${m.assignment}`),
                noLevels: sb.checks.noLevels, unaligned: sb.checks.unaligned, noEvidence: sb.checks.noEvidence,
                below70: gb.checks.below70, noDueDate: gb.checks.noDueDate,
              }}
              d={d}
            />
          );
        })()}
        {ok && students.length > 0 && !gb.standards && (
          <GradebookGrid
            key={`${period?.id || "year"} ${gb.closed?.state ?? ""}`}
            courseId={course.id}
            periodKey={period?.id || "year"}
            periodLabel={period ? period.name : d.wholeYear}
            weighted={gb.weighted}
            categories={gb.categories}
            assignments={gb.assignments.map((a) => ({ id: a.id, title: a.title, points: a.points, categoryId: a.categoryId, dueOn: a.dueOn, published: a.published, gradesReleased: a.gradesReleased, version: a.version }))}
            rows={gb.rows.map((r) => ({ id: r.student.id, name: r.student.name, factsName: r.student.factsName, guessed: !r.student.official, cells: r.cells, final: finalOf.get(r.student.id) }))}
            closed={gb.closed?.state ?? null}
            locked={locked}
            noDueDate={gb.checks.noDueDate}
            uncategorized={gb.checks.uncategorized}
            scale={gb.scale}
            bandName={gb.band.id === "own" ? d.gcOwnScale : gb.band.name} bandPicked={gb.band.from === "teacher"}
            lateRules={gb.lateRules}
            d={d}
          />
        )}
      </main>
    </>
  );
}
