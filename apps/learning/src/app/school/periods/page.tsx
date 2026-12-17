import Link from "next/link";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMe, readMe } from "@/lib/auth";
import { isSchoolAdmin, lang } from "@/lib/access";
import { deletePeriod, listPeriods, savePeriod, type Period } from "@/lib/grades";
import { childrenOf } from "@/lib/periods";
import { actorOf, audit } from "@/lib/audit";
import { periodStatus } from "@/lib/school-admin";
import { addDays, todayIn } from "@/lib/planner";
import { SCHOOL_TZ, schoolClosing } from "@/lib/school-grading";
import { datesSetOn, listCloses } from "@/lib/period-lock";
import { settleIfDue } from "@/lib/closing-due";
import { waitingRequests } from "@/lib/closing";
import { autoCloses, CLOSING_LIMITS, lastGraceDay } from "@/lib/closing-rules";
import { closeError, put, RequestToAnswer, schoolDate } from "@/components/Closing";
import { saveClosingSettings } from "./closing-actions";
import { dict, type Dict } from "@/lib/i18n";
import { TopBar } from "@/components/TopBar";
import { SchoolSettingsMain } from "@/components/SchoolSettings";

export const dynamic = "force-dynamic";

const PROBLEMS = ["dates", "parent", "outside", "overlap", "depth", "children", "missing", "closed"] as const;

async function act(formData: FormData) {
  "use server";
  const me = await readMe();
  if (!me || !isSchoolAdmin(me)) return;
  const op = String(formData.get("op") || "");
  const id = String(formData.get("periodId") || "");
  let error = "";
  if (op === "add" || op === "save") {
    const r = await savePeriod(me.tenantId, op === "add" ? null : id, {
      name: formData.get("name"), startsOn: formData.get("startsOn"), endsOn: formData.get("endsOn"),
      parentId: String(formData.get("parentId") || "") || null,
    });
    if (!r.ok) error = r.reason;
    else await audit(actorOf(me), "settings.periods", { type: "grading_period", id: op === "add" ? "" : id },
      { op, name: String(formData.get("name") ?? "").slice(0, 80), from: String(formData.get("startsOn") ?? ""), to: String(formData.get("endsOn") ?? "") });
  }
  if (op === "delete") {
    const name = (await listPeriods(me.tenantId)).find((p) => p.id === id)?.name ?? "";
    if (await deletePeriod(me.tenantId, id)) await audit(actorOf(me), "settings.periods", { type: "grading_period", id }, { op, name });
    else error = "closed";
  }
  revalidatePath("/school/periods");
  redirect(error ? `/school/periods?error=${error}${id ? `&p=${id}` : ""}` : "/school/periods");
}

function problemText(d: Dict, e: string): string {
  return ({
    dates: d.periodErrDates, parent: d.periodErrParent, outside: d.periodErrOutside, overlap: d.periodErrOverlap,
    depth: d.periodErrDepth, children: d.periodErrChildren, missing: d.periodErrMissing, closed: d.clPeriodClosed,
  } as Record<string, string>)[e] ?? "";
}

/** Every period that `p` may sit inside: not itself, nothing it holds. */
function parentChoices(periods: Period[], p: Period | null): Period[] {
  if (!p) return periods;
  const below = new Set<string>([p.id]);
  for (const x of periods) if (x.parentId && below.has(x.parentId)) below.add(x.id); // tree order: parents come first
  return periods.filter((x) => !below.has(x.id));
}

function PeriodFields({ d, periods, p, idp }: { d: Dict; periods: Period[]; p: Period | null; idp: string }) {
  return (
    <>
      <div className="fieldset" style={{ flex: "1 1 160px" }}>
        <label htmlFor={`${idp}-name`}>{d.name}</label>
        <input id={`${idp}-name`} name="name" className="field" placeholder={d.periodNamePlaceholder} maxLength={60} required defaultValue={p?.name} />
      </div>
      <div className="fieldset" style={{ flex: "1 1 150px" }}>
        <label htmlFor={`${idp}-start`}>{d.starts}</label>
        <input id={`${idp}-start`} name="startsOn" type="date" className="field" required defaultValue={p?.startsOn} />
      </div>
      <div className="fieldset" style={{ flex: "1 1 150px" }}>
        <label htmlFor={`${idp}-end`}>{d.ends}</label>
        <input id={`${idp}-end`} name="endsOn" type="date" className="field" required defaultValue={p?.endsOn} />
      </div>
      <div className="fieldset" style={{ flex: "1 1 180px" }}>
        <label htmlFor={`${idp}-parent`}>{d.periodInside}</label>
        <select id={`${idp}-parent`} name="parentId" className="field" defaultValue={p?.parentId ?? ""}>
          <option value="">{d.periodTopLevel}</option>
          {parentChoices(periods, p).map((x) => (
            <option key={x.id} value={x.id}>{"  ".repeat(x.depth)}{x.name}</option>
          ))}
        </select>
      </div>
    </>
  );
}

/** Now / Ended / Upcoming, or Closed once the school closed it: a word, never colour alone. */
function PeriodChip({ status, locked, d }: { status: "closed" | "now" | "upcoming"; locked: boolean; d: Dict }) {
  if (locked) return <span className="chip chip-done">{d.clClosed}</span>;
  const word = status === "now" ? d.ssNow : status === "closed" ? d.ssEnded : d.ssUpcoming;
  return <span className={`chip${status === "now" ? " chip-now" : ""}`}>{word}</span>;
}

/**
 * The school's grading periods, nested (a year > semesters > quarters).
 * Everyone signed in sees them; only school admins change them.
 */
export default async function PeriodsPage({ searchParams }: { searchParams: Promise<{ error?: string; p?: string; closing?: string; saved?: string }> }) {
  const me = await requireMe();
  const L = await lang();
  const d = dict(L);
  const sp = await searchParams;
  const admin = isSchoolAdmin(me);
  await settleIfDue(me.tenantId);
  const [periods, closes, setting, requests, setOn] = await Promise.all([
    listPeriods(me.tenantId), listCloses(me.tenantId), schoolClosing(me.tenantId),
    admin ? waitingRequests(me.tenantId) : Promise.resolve([]), datesSetOn(me.tenantId),
  ]);
  const today = todayIn(SCHOOL_TZ);
  const closing = setting.value;
  // Will this one close by itself? Asked as of the day after its last grace day.
  const willClose = (p: Period) => autoCloses(p, setOn.get(p.id) ?? null, closing, addDays(lastGraceDay(p, closing), 1));
  const error = PROBLEMS.includes(sp.error as (typeof PROBLEMS)[number]) ? sp.error! : "";

  return (
    <>
      <TopBar />
      <SchoolSettingsMain current="periods" admin={admin} school={me.tenantName} d={d} maxWidth={760}>
        <h1 style={{ fontSize: 34 }}>{d.periods}</h1>
        <p className="muted" style={{ margin: 0 }}>{d.periodsHint}</p>
        <p style={{ margin: 0 }}><Link href="/school/grading">{d.gradingSetupLink}</Link></p>
        {!admin && <p className="notice">{d.onlyAdmins}</p>}
        {admin && error && <p className="notice notice-bad" role="alert">{problemText(d, error)}</p>}
        {admin && requests.length > 0 && (
          <section className="card" id="requests" aria-labelledby="cl-requests">
            <h2 id="cl-requests" style={{ fontSize: 18 }}>{d.clRequests}</h2>
            {sp.closing && sp.closing !== "stale" && <p className="notice notice-bad" role="alert">{closeError(d, sp.closing)}</p>}
            <ul className="list">{requests.map((r) => <RequestToAnswer key={r.id} r={r} d={d} L={L} />)}</ul>
          </section>
        )}
        <section className="card">
          {periods.length === 0 && <p className="empty">{d.noPeriods}</p>}
          <ul className="list period-tree">
            {periods.map((p) => {
              const kids = childrenOf(periods, p.id);
              return (
                <li key={p.id} style={{ paddingInlineStart: `${p.depth * 22}px`, flexWrap: "wrap" }}>
                  <span className="grow" style={{ minWidth: 0 }}>
                    <b>{p.name}</b> <span className="muted">{p.startsOn} – {p.endsOn}</span>{" "}
                    <PeriodChip status={periodStatus(p, today)} locked={closes.has(p.id)} d={d} />
                    {kids.length > 0 && <><br /><span className="muted" style={{ fontSize: 13 }}>{d.periodHolds.replace("{list}", kids.map((k) => k.name).join(", "))}</span></>}
                    {!closes.has(p.id) && willClose(p) && <><br /><span className="muted" style={{ fontSize: 13 }}>{put(d.clAutoOn, { date: schoolDate(lastGraceDay(p, closing), L) })}</span></>}
                  </span>
                  {admin && (closes.has(p.id) || today >= p.endsOn) && (
                    <Link className="btn btn-sm" href={`/school/periods/${p.id}`}>{closes.has(p.id) ? d.clGoFinals : d.clGoClose}<span className="sr-only">: {p.name}</span></Link>
                  )}
                  {admin && (
                    <details style={{ flex: "1 1 100%" }} open={sp.p === p.id && !!error}>
                      <summary className="btn btn-sm" style={{ display: "inline-flex" }}>{d.periodChange}<span className="sr-only"> {p.name}</span></summary>
                      <form action={act} className="row" style={{ marginTop: 10, alignItems: "flex-end", flexWrap: "wrap" }}>
                        <input type="hidden" name="periodId" value={p.id} />
                        <PeriodFields d={d} periods={periods} p={p} idp={`p-${p.id}`} />
                        <button className="btn btn-primary" name="op" value="save">{d.save}</button>
                      </form>
                      <form action={act} className="row" style={{ marginTop: 8, alignItems: "center", flexWrap: "wrap" }}>
                        <input type="hidden" name="periodId" value={p.id} />
                        <button className="btn btn-sm" name="op" value="delete">{d.delete}<span className="sr-only"> {p.name}</span></button>
                        {kids.length > 0 && <span className="muted" style={{ fontSize: 13 }}>{d.periodDeleteHint}</span>}
                      </form>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
          {admin && (
            <form action={act} className="row" style={{ marginTop: 12, alignItems: "flex-end", flexWrap: "wrap" }}>
              <h2 className="label" style={{ flex: "1 1 100%", margin: 0 }}>{d.periodAdd}</h2>
              <PeriodFields d={d} periods={periods} p={null} idp="new" />
              <button className="btn btn-primary" name="op" value="add">{d.add}</button>
            </form>
          )}
        </section>
        {admin && (
          <section className="card stack" id="closing" aria-labelledby="cl-settings" style={{ gap: 10 }}>
            <h2 id="cl-settings" style={{ fontSize: 18 }}>{d.clSettings}</h2>
            <p className="muted" style={{ margin: 0 }}>{d.clSettingsHint}</p>
            {sp.closing === "stale" && <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{d.staleSetting}</p>}
            {sp.saved === "closing" && <p className="notice" role="status" style={{ margin: 0 }}>{d.saved}</p>}
            <form action={saveClosingSettings} className="stack" style={{ gap: 10 }} key={setting.version}>
              <input type="hidden" name="baseVersion" value={setting.version} />
              <div className="fieldset" style={{ marginTop: 0 }}>
                <label htmlFor="cl-grace">{d.clGraceDays}</label>
                <input id="cl-grace" name="graceDays" type="number" min={0} max={CLOSING_LIMITS.graceDays} required defaultValue={closing.graceDays} className="field" style={{ maxWidth: 140 }} />
              </div>
              <div>
                <label className="check" style={{ whiteSpace: "normal" }}><input type="checkbox" name="auto" defaultChecked={closing.auto} aria-describedby="cl-auto-hint" /> {d.clAuto}</label>
                <p id="cl-auto-hint" className="muted" style={{ margin: "2px 0 0", fontSize: 13 }}>{d.clAutoHint}</p>
              </div>
              <button className="btn btn-primary" style={{ alignSelf: "flex-start" }}>{d.save}</button>
            </form>
          </section>
        )}
        <section className="card stack ss-explain" aria-labelledby="ss-who-sees">
          <h2 id="ss-who-sees" style={{ fontSize: 18 }}>{d.ssWhoSees}</h2>
          <p style={{ margin: 0 }}><b>{d.ssTeachersSee}</b> {d.ssTeachersSeeText}</p>
          <p style={{ margin: 0 }}><b>{d.ssFamiliesSee}</b> {d.ssFamiliesSeeText}</p>
        </section>
      </SchoolSettingsMain>
    </>
  );
}
