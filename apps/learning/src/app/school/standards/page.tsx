import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMe, readMe } from "@/lib/auth";
import { ctx, isPolicyManager, isSchoolAdmin, lang, standardsViewer } from "@/lib/access";
import {
  createFramework, ensureLibrary, followAll, followSet, jurisdictionName, jurisdictionsOf, librarySets, listFrameworks, saveSchoolStandards, schoolStandards, setSchoolSet,
} from "@/lib/standards-library";
import { schoolCourseSets } from "@/lib/course-standards";
import { defaultSettings } from "@/lib/standards-math";
import { actorOf, audit } from "@/lib/audit";
import { schoolScales } from "@/lib/school-grading";
import { LEGACY_SCALE } from "@/lib/grade-scale";
import { dict } from "@/lib/i18n";
import { TopBar } from "@/components/TopBar";
import { SchoolSettingsMain } from "@/components/SchoolSettings";
import StandardsSettingsForm from "@/components/StandardsSettingsForm";
import { FrameworkInfo } from "@/components/FrameworkInfo";

export const dynamic = "force-dynamic";

async function act(formData: FormData) {
  "use server";
  const me = await readMe();
  if (!me || !isPolicyManager(me)) return;
  const v = await standardsViewer(me);
  if (!v) return;
  const op = String(formData.get("op") || "");
  if (op === "sbg-settings") {
    let raw: unknown = null;
    try { raw = JSON.parse(String(formData.get("settings") || "null")); } catch { /* cleaned to the defaults */ }
    await saveSchoolStandards(v, { settings: raw ?? defaultSettings() });
  }
  if (op === "sbg-reset") await saveSchoolStandards(v, { settings: null });
  if (op === "allow") {
    await saveSchoolStandards(v, { teacherFrameworks: formData.get("teacherFrameworks") === "on", courseSettings: formData.get("courseSettings") === "on", teacherCourseSets: formData.get("teacherCourseSets") === "on" });
  }
  if (op === "places") await saveSchoolStandards(v, { jurisdictions: formData.getAll("place").map(String) });
  if (op === "follow" || op === "unfollow") {
    const r = await followSet(v, String(formData.get("key") || ""), op === "follow", formData.get("accept") === "on");
    if (r === "terms") redirect("/school/standards?terms=1#follow");
  }
  if (op === "follow-all") {
    const r = await followAll(v, formData.get("place"), formData.get("accept") === "on");
    if (r === "terms") redirect("/school/standards?terms=1#follow");
  }
  if (op === "set-on" && formData.get("accept") === "on") await setSchoolSet(v, String(formData.get("key") || ""), true);
  if (op === "set-off") await setSchoolSet(v, String(formData.get("key") || ""), false);
  if (op === "new") {
    const f = await createFramework(v, "school", { title: formData.get("title"), subject: formData.get("subject") });
    if (f) redirect(`/standards/${f.id}`);
  }
  if (op) await audit(actorOf(me), "settings.standards", { type: "school", id: me.tenantId },
    { op, set: String(formData.get("key") || formData.get("place") || "").slice(0, 120) || null });
  revalidatePath("/school/standards");
}

/**
 * The school's standards: what teachers may do, the default proficiency
 * scale and conversion for standards-based courses, published sets that
 * need the school's agreement to their terms, and the school's own sets.
 */
export default async function SchoolStandardsPage({ searchParams }: { searchParams: Promise<{ terms?: string }> }) {
  const me = await requireMe();
  const ln = await lang();
  const d = dict(ln);
  const sp = await searchParams;
  const admin = isSchoolAdmin(me);
  if (!isPolicyManager(me)) {
    return (
      <>
        <TopBar />
        <main className="page stack" style={{ maxWidth: 760 }}><h1 style={{ fontSize: 34 }}>{d.schoolStandards}</h1><p className="notice">{d.onlyAdminsGrading}</p></main>
      </>
    );
  }
  await ensureLibrary();
  const v = (await standardsViewer(me))!;
  const [school, library, frameworks, scales, courseSets] = await Promise.all([
    schoolStandards(me.tenantId), librarySets(ctx(me)), listFrameworks(v), schoolScales(me.tenantId), schoolCourseSets(me.tenantId),
  ]);
  const sets = library.filter((f) => f.distribution === "school");
  const places = jurisdictionsOf(library);
  // Sets to choose from: multi-state ones, the picked states' and any already followed.
  const choices = library.filter((f) => !f.jurisdiction || school.jurisdictions.includes(f.jurisdiction) || f.followed);
  const placeName = (j: string | null) => (j ? jurisdictionName(j, ln) : d.stdMultiState);
  // Letters in the conversion table follow the school's first grade band.
  const letters = scales.value.bands[0]?.rows ?? LEGACY_SCALE;
  const own = frameworks.filter((f) => f.ownerKind === "school");

  return (
    <>
      <TopBar />
      <SchoolSettingsMain current="standards" admin={admin} school={me.tenantName} d={d} maxWidth={900}>
        <div className="row">
          <h1 style={{ fontSize: 34 }} className="grow">{d.schoolStandards}</h1>
          <Link className="btn" href="/standards">{d.standardsLibrary}</Link>
        </div>
        <p className="muted" style={{ margin: 0 }}>{d.schoolStandardsHint}</p>

        <section className="card stack" style={{ gap: 8 }} aria-labelledby="follow">
          <h2 id="follow" className="label">{d.stdFollowTitle}</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.stdFollowHint}</p>
          <form action={act} className="stack" style={{ gap: 6 }}>
            <input type="hidden" name="op" value="places" />
            <fieldset className="row" style={{ border: 0, padding: 0, margin: 0, gap: 12, flexWrap: "wrap" }}>
              <legend className="muted" style={{ fontSize: 13, padding: 0 }}>{d.stdPlaces}</legend>
              {places.map((j) => (
                <label key={j} className="check"><input type="checkbox" name="place" value={j} defaultChecked={school.jurisdictions.includes(j)} /> {jurisdictionName(j, ln)}</label>
              ))}
            </fieldset>
            <button className="btn btn-sm" style={{ alignSelf: "flex-start" }}>{d.save}</button>
          </form>
          {school.jurisdictions.length === 0 && <p className="empty" style={{ margin: 0 }}>{d.stdPlacesNone}</p>}
          {sp.terms && <p className="notice" role="alert" style={{ margin: 0 }}>{d.stdFollowNeedsTerms}</p>}
          <ul className="list" style={{ gap: 6 }}>
            {choices.map((f, k) => {
              const needsTerms = f.distribution === "school" && !(f.key && school.enabledSets.includes(f.key));
              const firstOfPlace = k === 0 || choices[k - 1].jurisdiction !== f.jurisdiction;
              // One click for every set from a state (or the NAD) not followed yet.
              const rest = firstOfPlace && f.jurisdiction ? choices.filter((c) => c.jurisdiction === f.jurisdiction && !c.followed) : [];
              const restNeedsTerms = rest.some((c) => c.distribution === "school" && !(c.key && school.enabledSets.includes(c.key)));
              return (
                <li key={f.id} className="stack" style={{ display: "block" }}>
                  {firstOfPlace && <p className="label" style={{ margin: "8px 0 4px" }}>{placeName(f.jurisdiction)}</p>}
                  {rest.length > 1 && (
                    <form action={act} className="row" style={{ alignItems: "center", gap: 8, flexWrap: "wrap", margin: "0 0 6px" }}>
                      <input type="hidden" name="op" value="follow-all" />
                      <input type="hidden" name="place" value={f.jurisdiction ?? ""} />
                      {restNeedsTerms && (
                        <label className="check" style={{ whiteSpace: "normal", fontSize: 14 }}><input type="checkbox" name="accept" required /> {d.stdAcceptAllTerms}</label>
                      )}
                      <button className="btn btn-sm">{d.stdFollowAll.replace("{n}", String(rest.length)).replace("{place}", placeName(f.jurisdiction))}</button>
                    </form>
                  )}
                  <form action={act} className="row" style={{ alignItems: "flex-start", gap: 8, flexWrap: "wrap" }}>
                    <input type="hidden" name="key" value={f.key ?? ""} />
                    <div className="grow" style={{ minWidth: "min(220px, 100%)" }}>
                      <b lang={f.language}>{f.title}</b>{f.version ? ` (${f.version})` : ""} {f.followed && <span className="chip">{d.stdFollowing}</span>}
                      <details>
                        <summary className="muted" style={{ fontSize: 13 }}>{d.stdLicense}: <span lang="en">{f.licenseTitle}</span></summary>
                        <FrameworkInfo f={f} d={d} />
                      </details>
                      {!f.followed && needsTerms && (
                        <label className="check" style={{ whiteSpace: "normal", fontSize: 14 }}><input type="checkbox" name="accept" required /> {d.stdAcceptTerms}</label>
                      )}
                    </div>
                    {f.followed
                      ? <button className="btn btn-sm" name="op" value="unfollow">{d.stdUnfollow}</button>
                      : <button className="btn btn-primary btn-sm" name="op" value="follow">{needsTerms ? d.stdFollowTurnOn : d.stdFollow}</button>}
                  </form>
                </li>
              );
            })}
          </ul>
          {/* NAD sets exist only for schools Signify ID marks as NAD schools (librarySets leaves them out for others). */}
          {places.includes("NAD") && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.stdNadNote} {d.stdNadOnly}</p>}
        </section>

        <section className="card stack" style={{ gap: 8 }} aria-labelledby="by-course">
          <h2 id="by-course" className="label">{d.csByCourse}</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.csByCourseHint}</p>
          {courseSets.length === 0 ? <p className="empty" style={{ margin: 0 }}>{d.csNoCourses}</p> : (
            <ul className="list">
              {courseSets.map((k) => (
                <li key={k.id}>
                  <span className="grow">
                    <b>{k.name}</b> <span className="muted">· {(k.sections === 1 ? d.csOneClass : d.csClasses).replace("{n}", String(k.sections))}</span>
                    <span className="muted" style={{ display: "block", fontSize: 13 }}>{k.sets.length ? k.sets.join(" · ") : d.csNoCourseSets}</span>
                  </span>
                  <Link className="btn btn-sm" href={`/catalog/${k.id}/standards`}>{d.csChooseCourseSets}</Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <form action={act} className="card stack" style={{ gap: 8 }}>
          <input type="hidden" name="op" value="allow" />
          <h2 className="label">{d.stdWhatTeachersMay}</h2>
          <label className="check" style={{ whiteSpace: "normal" }}><input type="checkbox" name="teacherFrameworks" defaultChecked={school.teacherFrameworks} /> {d.stdAllowTeacherSets}</label>
          <label className="check" style={{ whiteSpace: "normal" }}><input type="checkbox" name="courseSettings" defaultChecked={school.courseSettings} /> {d.stdAllowCourseSettings}</label>
          <label className="check" style={{ whiteSpace: "normal" }}><input type="checkbox" name="teacherCourseSets" defaultChecked={school.teacherCourseSets} /> {d.csAllowTeacherCourseSets}</label>
          <button className="btn btn-primary" style={{ alignSelf: "flex-start" }}>{d.save}</button>
        </form>

        <section className="stack" style={{ gap: 8 }} aria-labelledby="sbg-default">
          <h2 id="sbg-default" className="label">{d.stdSchoolScale}</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{school.settings ? d.stdSchoolScaleOwn : d.stdSchoolScaleBuiltIn}</p>
          <StandardsSettingsForm courseId="" initial={school.settings ?? defaultSettings()} scale={letters} action={act} d={d} />
          {school.settings && (
            <form action={act}><input type="hidden" name="op" value="sbg-reset" /><button className="btn btn-sm">{d.stdBackToBuiltIn}</button></form>
          )}
        </section>

        <section className="stack" style={{ gap: 8 }} aria-labelledby="sets">
          <h2 id="sets" className="label">{d.stdSetsNeedingTerms}</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.stdSetsNeedingTermsHint}</p>
          {sets.length === 0 && <p className="empty">{d.stdNoneSchool}</p>}
          {sets.map((f) => {
            const on = !!f.key && school.enabledSets.includes(f.key);
            return (
              <div key={f.id} className="card stack" style={{ gap: 6 }}>
                <h3 lang={f.language} style={{ margin: 0 }}>{f.title} {on && <span className="chip">{d.stdOn}</span>}</h3>
                <FrameworkInfo f={f} d={d} />
                <form action={act} className="stack" style={{ gap: 6 }}>
                  <input type="hidden" name="key" value={f.key ?? ""} />
                  {on ? (
                    <button className="btn btn-sm" name="op" value="set-off" style={{ alignSelf: "flex-start" }}>{d.stdTurnOff}</button>
                  ) : (
                    <>
                      <label className="check" style={{ whiteSpace: "normal" }}><input type="checkbox" name="accept" required /> {d.stdAcceptTerms}</label>
                      <button className="btn btn-primary btn-sm" name="op" value="set-on" style={{ alignSelf: "flex-start" }}>{d.stdTurnOn}</button>
                    </>
                  )}
                </form>
              </div>
            );
          })}
        </section>

        <section className="card stack" style={{ gap: 8 }} aria-labelledby="own">
          <h2 id="own" className="label">{d.stdSchoolSets}</h2>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.stdSchoolSetsHint}</p>
          {own.length === 0 && <p className="empty">{d.stdNoneSchool}</p>}
          <ul className="list">
            {own.map((f) => (
              <li key={f.id}><Link className="grow" href={`/standards/${f.id}`}>{f.title}</Link> <span className="muted">{f.itemCount} {d.stdItemsWord}</span></li>
            ))}
          </ul>
          <form action={act} className="row" style={{ alignItems: "flex-end" }}>
            <input type="hidden" name="op" value="new" />
            <div className="fieldset" style={{ flex: "2 1 240px" }}>
              <label htmlFor="nt">{d.stdNewTitle}</label>
              <input id="nt" name="title" className="field" maxLength={200} required />
            </div>
            <div className="fieldset" style={{ flex: "1 1 160px" }}>
              <label htmlFor="ns">{d.stdSubject}</label>
              <input id="ns" name="subject" className="field" maxLength={60} />
            </div>
            <button className="btn btn-primary">{d.stdNewSchoolSet}</button>
          </form>
        </section>
      </SchoolSettingsMain>
    </>
  );
}
