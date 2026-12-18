import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMe } from "@/lib/auth";
import { academicAccess as courseAccess, ctx, lang } from "@/lib/access";
import { classChanges, classGrading, setLate, setMethod, setStandards } from "@/lib/class-grading";
import { canChange, dropMax, planOf } from "@/lib/grading-policy";
import { differenceText, summaryText } from "@/lib/grading-words";
import { courseGrading } from "@/lib/standards";
import { levelLabel, levelWords } from "@/lib/standards-math";
import { letterFor } from "@/lib/grade-math";
import { dict } from "@/lib/i18n";
import StandardsSettingsForm from "@/components/StandardsSettingsForm";
import { courseSetup } from "@/lib/school-grading";
import { CategoriesEditor, PlanPicker, ScalePicker, SetBySchool } from "@/components/ClassGrading";
import { GradingHistory } from "@/components/GradingHistory";
import { gpaText } from "@/lib/grade-scale";
import { LATE_KINDS, ruleText, type LateKind } from "@/lib/late-policy";
import { TopBar } from "@/components/TopBar";
import { ClassHeader } from "@/components/ClassHeader";
import ClassPicture from "@/components/ClassPicture";
import { listBell, periodsOf, setClassPeriod } from "@/lib/bell-store";
import { spanText } from "@/lib/bell";

export const dynamic = "force-dynamic";

/** The class's bell period (Phase 4n): its teacher picks one of the school's periods, or none. */
async function setPeriod(formData: FormData) {
  "use server";
  const access = await courseAccess(String(formData.get("courseId") || ""));
  if (!access || access.course.role !== "teacher") return;
  const pick = String(formData.get("period") || "");
  await setClassPeriod(access.me.tenantId, access.course.id, pick || null);
  revalidatePath(`/courses/${access.course.id}/settings`);
  redirect(`/courses/${access.course.id}/settings#bell`);
}

async function act(formData: FormData) {
  "use server";
  const access = await courseAccess(String(formData.get("courseId") || ""));
  if (!access || access.course.role !== "teacher") return;
  const who = { ...ctx(access.me), name: access.me.name }, courseId = access.course.id;
  const op = String(formData.get("op") || "");
  // Each is checked against the school's policy, and recorded, in class-grading.ts.
  if (op === "method" && formData.get("method")) await setMethod(who, courseId, formData.get("method"));
  if (op === "sbg-settings") {
    let raw: unknown = null;
    try { raw = JSON.parse(String(formData.get("settings") || "null")); } catch { /* cleaned to the defaults */ }
    await setStandards(who, courseId, raw ?? {});
  }
  if (op === "sbg-follow-school") await setStandards(who, courseId, null);
  if (op === "late") {
    const own = formData.get("lateMode") === "own";
    const r = await setLate(who, courseId, own
      ? { kind: formData.get("kind"), percent: formData.get("percent"), max: formData.get("max") }
      : null);
    if (!r.ok) redirect(`/courses/${courseId}/settings?late=${r.reason}#late`);
  }
  revalidatePath(`/courses/${courseId}/settings`);
}

export default async function SettingsPage({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ late?: string }>;
}) {
  await requireMe();
  const { id } = await params;
  const { late: lateError } = await searchParams;
  const L = await lang();
  const d = dict(L);
  const access = await courseAccess(id);
  if (!access || access.course.role !== "teacher") notFound();
  const { me, course } = access;
  const [g, grading, setup, bell, mine, changes] = await Promise.all([
    classGrading(ctx(me), course.id), courseGrading(ctx(me), course.id), courseSetup(ctx(me), course.id),
    listBell(me.tenantId), periodsOf(me.tenantId, [course.id]), classChanges(ctx(me), course.id),
  ]);
  if (!g) notFound();
  const can = canChange(g.policy, g), plan = planOf(g.policy, g.planId), plans = g.policy.plans;
  const myPeriod = mine.get(course.id) ?? null;
  const own = setup.coursePolicy;
  const limits = setup.late.limits;
  // Kept, but not used, once the school's rules no longer allow it.
  const ownCounts = !!own && setup.ruleFor({ category: null, kind: "offline" })?.from === "course";
  // The school's policies that can apply in this band, in words.
  const schoolRules = setup.late.rules.filter((r) => !r.bands.length || r.bands.includes(setup.lateBand));
  const sbg = grading.mode === "standards";
  const gradesBand = setup.scales.bands.find((b) => b.id === setup.lateBand) ?? setup.scales.bands[0];
  const ownScale = setup.bandFrom === "teacher" && !!setup.scaleChoice && "rows" in setup.scaleChoice;
  const scaleName = ownScale ? d.gcOwnScale : setup.band.name;
  const summary = summaryText({ method: g.method, categories: g.categories.filter((c) => !c.closedOnly), scaleName: setup.band.name, ownScale, late: { own: ownCounts ? own : null, school: schoolRules } }, d);

  return (
    <>
      <TopBar below={<ClassHeader course={course} d={d} tab="settings" heading />} />
      <main className="page stack set-page">
        <h2 className="set-h">{d.setThisClass}</h2>
        <section className="card stack" aria-labelledby="cp-title" style={{ gap: 10 }} id="picture">
          <h3 id="cp-title" className="label">{d.cpTitle}</h3>
          <div className="row" style={{ gap: 14, alignItems: "center", flexWrap: "wrap" }}>
            <div className="class-pic" style={{ width: 72, height: 72 }}>
              {course.pictureFileId
                // eslint-disable-next-line @next/next/no-img-element -- our own checked file
                ? <img src={`/files/${course.pictureFileId}`} alt={d.cpTitle} />
                : <span className="class-pic-none" aria-hidden="true">{(course.name.trim()[0] || "?").toUpperCase()}</span>}
            </div>
            <ClassPicture courseId={course.id} has={!!course.pictureFileId}
              w={{ cpChange: d.cpChange, cpAdd: d.cpAdd, cpRemove: d.cpRemove, cpBusy: d.cpBusy, cpFailed: d.cpFailed, cpRefused: d.cpRefused, cpOff: d.cpOff, cpHint: d.cpHint }} />
          </div>
        </section>

        <section className="card stack" aria-labelledby="bell-title" style={{ gap: 8 }} id="bell">
          <h3 id="bell-title" className="label">{d.bellClassPeriod}</h3>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.bellClassPeriodHint}</p>
          {bell.length === 0 ? <p className="muted" style={{ margin: 0 }}>{d.bellNoSchedule}</p> : (
            <form action={setPeriod} className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <input type="hidden" name="courseId" value={course.id} />
              <select name="period" className="field" defaultValue={myPeriod?.id ?? ""} aria-labelledby="bell-title" style={{ flex: "1 1 220px", minWidth: 0 }}>
                <option value="">{d.bellNone}</option>
                {bell.map((p) => <option key={p.id} value={p.id}>{p.name} · {spanText(p, d.bellClock === "24" ? "es" : "en")}</option>)}
              </select>
              <button className="btn btn-primary">{d.save}</button>
            </form>
          )}
        </section>

        <h2 className="set-h">{d.setGrading}</h2>
        <section className="card stack" style={{ gap: 14 }} aria-labelledby="how-title" id="how">
          <h3 id="how-title" className="label">{d.gradingMethod}</h3>
          <p className="gc-sum">{summary}</p>
          {g.differences.length > 0 && (
            <div className="notice">
              <p style={{ margin: 0 }}>{d.gcDiff}</p>
              <ul className="gp-plain">{g.differences.map((x, i) => <li key={i}>{differenceText(x, d)}</li>)}</ul>
            </div>
          )}
          {plans.length > 0 && (
            <div className="stack" style={{ gap: 8 }}>
              <div className="row"><h4 style={{ margin: 0, fontSize: 16 }}>{d.gcYourPlan}</h4>{!can.plan && <SetBySchool d={d} />}</div>
              {can.plan ? <PlanPicker key={g.planId ?? ""} courseId={course.id} plans={plans} planId={g.planId} fits={g.differences.length === 0} d={d} /> : (
                <p style={{ margin: 0 }}><b>{plan?.name ?? d.gcNone}</b> <span className="muted">· {d.gcSchoolPicks}</span></p>
              )}
            </div>
          )}
          {can.method && (
            <form action={act} className="stack" style={{ gap: 10 }} key={`${g.planId}-${g.method}`}>
              <input type="hidden" name="courseId" value={course.id} />
              <input type="hidden" name="op" value="method" />
              <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className={plans.length ? "" : "sr-only"} style={{ fontWeight: 700, fontSize: 16, marginBottom: 6 }}>{plans.length ? d.gcWithout : d.gradingMethod}</legend>
                {(["points", "weighted", "standards"] as const).map((m) => (
                  <label key={m} className="check-row">
                    <input type="radio" name="method" value={m} required defaultChecked={!g.planId && g.method === m} aria-describedby={m === "standards" ? "sbg-hint" : undefined} />
                    {{ points: d.byPoints, weighted: d.byWeight, standards: d.byStandards }[m]}
                  </label>
                ))}
                <p id="sbg-hint" className="muted" style={{ fontSize: 13, margin: "6px 0 0" }}>{d.byStandardsHint}</p>
              </fieldset>
              <button className={plans.length ? "btn" : "btn btn-primary"} style={{ alignSelf: "flex-start" }}>{d.save}</button>
            </form>
          )}
        </section>

        <section className="card" aria-labelledby="stds">
          <div className="row">
            <h3 className="label grow" id="stds">{d.standards}</h3>
            <Link className="btn btn-sm" href={`/courses/${course.id}/standards`}>{d.csOpenTab}</Link>
          </div>
          <p className="muted" style={{ fontSize: 13, margin: "6px 0 0" }}>{sbg ? d.standardsHint : d.standardsHintPoints} {d.csMovedHint}</p>
        </section>
        {sbg && (
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>
            {grading.source === "course" ? d.stdSourceCourse : grading.source === "school" ? d.stdSourceSchool : d.stdSourceDefault}
            {grading.source === "course" && (
              <form action={act} style={{ display: "inline", marginLeft: 8 }}>
                <input type="hidden" name="courseId" value={course.id} />
                <button className="btn btn-sm" name="op" value="sbg-follow-school">{d.stdFollowSchool}</button>
              </form>
            )}
          </p>
        )}
        {sbg && grading.courseSettingsAllowed && <StandardsSettingsForm courseId={course.id} initial={grading.settings} scale={setup.band.rows} action={act} d={d} />}
        {sbg && !grading.courseSettingsAllowed && (
          <section className="card stack" style={{ gap: 6 }} aria-labelledby="school-scale">
            <h3 id="school-scale" className="label">{d.proficiencyScale}</h3>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.stdSchoolSetsScale}</p>
            <ul className="list">
              {grading.settings.labels.map((_, k) => {
                const level = grading.settings.labels.length - k;
                return <li key={level}>{level} · {levelLabel(grading.settings, level, levelWords(d))}</li>;
              })}
            </ul>
            <table className="conv-table">
              <thead><tr><th scope="col">{d.averageAtLeast}</th><th scope="col">{d.percentWord}</th><th scope="col">{d.grade}</th></tr></thead>
              <tbody>{grading.settings.conversion.map((r) => <tr key={r.min}><td>{r.min}</td><td>{r.percent}</td><td>{letterFor(r.percent, setup.band.rows)}</td></tr>)}</tbody>
            </table>
          </section>
        )}

        {!sbg && <section className="card stack" style={{ gap: 10 }} aria-labelledby="cats">
          <div className="row">
            <h3 className="label" id="cats">{d.categories}</h3>
            {(can.weights === "no" || can.drop === "no") && <SetBySchool d={d} />}
          </div>
          {g.policy.set && !plan && !can.method && can.plan && <p className="muted gp-small">{d.gcPickFirst}</p>}
          <CategoriesEditor key={JSON.stringify(g.categories)} courseId={course.id} categories={g.categories} plan={plan} method={g.method} can={can} maxDrop={dropMax(g.policy, plan)} d={d} />
          <p className="muted" style={{ fontSize: 13, margin: 0 }}>{d.dropLowestHint}</p>
        </section>}

        <section className="card stack" style={{ gap: 8 }} aria-labelledby="scale-title">
          <div className="row"><h3 className="label" id="scale-title">{d.gradeScaleTitle}</h3>{can.scale === "no" && <SetBySchool d={d} />}</div>
          {can.scale !== "no" && <ScalePicker key={JSON.stringify(setup.scaleChoice)} courseId={course.id} bands={setup.scales.bands} gradesBand={gradesBand} choice={setup.scaleChoice} own={can.scale === "yes"} d={d} />}
          {/* The scale that counts for this class. The school's own are changed only at /school/grading. */}
          <p style={{ margin: 0, fontSize: 14 }}>{d.usingScale}: <b>{scaleName}</b></p>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            {setup.bandFrom === "teacher" ? null : setup.bandFrom === "grades" ? <>{d.idGradeLevels} {setup.gradeLevels.join(", ")}. {d.scaleFromGrades}</> : d.noIdGradeLevels}
          </p>
          <div className="gb-scroll" style={{ position: "relative" }}>
            <table className="gb-table scale-table" style={{ width: "auto" }}>
              <caption className="sr-only">{d.scaleTableCaption.replace("{band}", scaleName)}</caption>
              <thead><tr><th scope="col" style={{ textAlign: "left" }}>{d.scaleLetter}</th><th scope="col">{d.scaleFrom}</th><th scope="col">{d.scaleGpa}</th></tr></thead>
              <tbody>
                {setup.band.rows.map((r, i) => (
                  <tr key={r.letter}>
                    <th scope="row" style={{ textAlign: "left", color: "var(--ink)", fontSize: 15 }}>{r.letter}</th>
                    <td style={{ textAlign: "right" }}>{i === setup.band.rows.length - 1 ? `${r.min}%` : `${r.min}% +`}</td>
                    <td style={{ textAlign: "right" }}>{r.gpa === null ? "—" : gpaText(r.gpa)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            {can.scale === "no" ? d.scaleSchoolSets : null} <Link href="/school/grading">{d.gradingSetupLink}</Link> · <Link href="/school/periods">{d.periods}</Link>
          </p>
        </section>

        {!sbg && <section className="card stack" style={{ gap: 8 }} aria-labelledby="late-title" id="late">
          <div className="row"><h3 className="label" id="late-title">{d.lateCourseTitle}</h3>{setup.late.teachers === "no" && <SetBySchool d={d} />}</div>
          {own && !ownCounts && <p className="notice" style={{ margin: 0 }}>{d.gcLateOff}</p>}
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>{d.schoolLateHere}:</p>
          {schoolRules.length === 0 ? <p style={{ margin: 0, fontSize: 14 }}>{d.noLateRules}</p> : (
            <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14 }}>
              {schoolRules.map((r) => (
                <li key={r.id}>
                  {r.name ? <b>{r.name}: </b> : null}{ruleText(r, d)}
                  {(r.categories.length > 0 || r.kinds.length > 0) && (
                    <span className="muted"> · {[...r.categories, ...r.kinds.map((k) => d[`workKind_${k}`])].join(", ")}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {setup.late.teachers === "no" ? <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.lateNotAllowed}</p> : (
            <form action={act} className="stack" style={{ gap: 8 }}>
              <input type="hidden" name="courseId" value={course.id} />
              {lateError && <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{lateError === "notAllowed" ? d.lateNotAllowed : d.lateOutsideLimits}</p>}
              {setup.late.teachers === "within" && (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  {d.lateLimitsAre.replace("{min}", String(limits.minPercent)).replace("{max}", String(limits.maxPercent)).replace("{cap}", String(limits.maxCap))}
                </p>
              )}
              <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="sr-only">{d.lateCourseTitle}</legend>
                <label className="row" style={{ gap: 8, minHeight: 44 }}><input type="radio" name="lateMode" value="school" defaultChecked={!own} /> {d.useSchoolLate}</label>
                <label className="row" style={{ gap: 8, minHeight: 44 }}><input type="radio" name="lateMode" value="own" defaultChecked={!!own} /> {d.ownLate}</label>
              </fieldset>
              <div className="row" style={{ alignItems: "flex-end" }}>
                <div className="fieldset" style={{ margin: 0 }}>
                  <label htmlFor="late-kind">{d.latePenalty}</label>
                  <select id="late-kind" name="kind" className="field" defaultValue={own?.kind ?? "perDay"}>
                    {LATE_KINDS.map((k: LateKind) => <option key={k} value={k}>{d[`lateKind_${k}`]}</option>)}
                  </select>
                </div>
                <div className="fieldset" style={{ margin: 0 }}>
                  <label htmlFor="late-pct">{d.percentOff}</label>
                  <input id="late-pct" name="percent" type="number" min={0} max={100} step="any" className="field" style={{ width: 110 }} defaultValue={own?.percent ?? 10} />
                </div>
                <div className="fieldset" style={{ margin: 0 }}>
                  <label htmlFor="late-max">{d.atMostPercent}</label>
                  <input id="late-max" name="max" type="number" min={0} max={100} step="any" className="field" style={{ width: 110 }} defaultValue={own?.max || 50} />
                </div>
                <button className="btn" name="op" value="late">{d.save}</button>
              </div>
              {ownCounts && own && <p style={{ margin: 0, fontSize: 14 }}>{d.usingScale}: <b>{ruleText(own, d)}</b></p>}
            </form>
          )}
        </section>}

        <details className="card" id="history">
          <summary>{d.gcHistory}</summary>
          <GradingHistory changes={changes} bands={setup.scales.bands} lang={L} d={d} />
        </details>

        <h2 className="set-h">{d.setCourse}</h2>
        <section className="card stack" style={{ gap: 6 }} aria-labelledby="import-title">
          <h3 className="label" id="import-title">{d.importCourse}</h3>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>{d.importCourseHint}</p>
          <Link className="btn" style={{ alignSelf: "flex-start" }} href={`/courses/${course.id}/import`}>{d.importChoose}</Link>
        </section>
      </main>
    </>
  );
}
