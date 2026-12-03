import Link from "next/link";
import { redirect } from "next/navigation";
import { requireMe } from "@/lib/auth";
import { isSchoolAdmin, lang } from "@/lib/access";
import { ACTION_WORD, AUDIT_ACTIONS, AUDIT_PAGE, auditPeople, detailLine, isAuditAction, listAudit, type AuditEntry } from "@/lib/audit";
import { SCHOOL_TZ } from "@/lib/school-grading";
import { dict, type Dict } from "@/lib/i18n";
import { TopBar } from "@/components/TopBar";
import { SchoolSettingsMain } from "@/components/SchoolSettings";

export const dynamic = "force-dynamic";

const whenText = (iso: string, L: string) =>
  new Intl.DateTimeFormat(L === "es" ? "es-US" : "en-US", { timeZone: SCHOOL_TZ, dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

const actionWord = (d: Dict, a: string) => (isAuditAction(a) ? d[ACTION_WORD[a]] : a);

/** What the entry was about: its title or name when the log kept one. */
function onWhat(e: AuditEntry): string {
  const t = e.detail.title ?? e.detail.name ?? e.detail.course;
  return typeof t === "string" ? t : "";
}

/**
 * The school's activity log (migration 047, src/lib/audit.ts): newest
 * first, filtered by person and action, 100 at a time. School admins only;
 * read only. One entry point: the School settings section list.
 */
export default async function ActivityPage({ searchParams }: { searchParams: Promise<{ who?: string; what?: string; before?: string }> }) {
  const me = await requireMe();
  const L = await lang();
  const d = dict(L);
  if (!isSchoolAdmin(me)) redirect("/");
  const sp = await searchParams;
  const who = typeof sp.who === "string" ? sp.who.slice(0, 200) : "";
  const what = isAuditAction(sp.what) ? sp.what : "";
  const [entries, people] = await Promise.all([
    listAudit(me.tenantId, { actor: who || undefined, action: what || undefined, before: sp.before, limit: AUDIT_PAGE }),
    auditPeople(me.tenantId),
  ]);
  const q = (extra: Record<string, string>) => {
    const u = new URLSearchParams();
    if (who) u.set("who", who);
    if (what) u.set("what", what);
    for (const [k, v] of Object.entries(extra)) u.set(k, v);
    const s = u.toString();
    return `/school/activity${s ? `?${s}` : ""}`;
  };

  return (
    <>
      <TopBar />
      <SchoolSettingsMain current="activity" admin={true} school={me.tenantName} d={d} maxWidth={900}>
        <div>
          <h1 style={{ fontSize: 34 }}>{d.activityTitle}</h1>
          <p className="muted" style={{ margin: 0 }}>{d.activityHint}</p>
        </div>
        <form method="get" action="/school/activity" className="card row" style={{ alignItems: "flex-end", flexWrap: "wrap", gap: 12 }}>
          <div className="fieldset" style={{ flex: "1 1 200px" }}>
            <label htmlFor="act-who">{d.activityPerson}</label>
            <select id="act-who" name="who" className="field" defaultValue={who}>
              <option value="">{d.activityEveryone}</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div className="fieldset" style={{ flex: "1 1 240px" }}>
            <label htmlFor="act-what">{d.activityAction}</label>
            <select id="act-what" name="what" className="field" defaultValue={what}>
              <option value="">{d.activityAll}</option>
              {AUDIT_ACTIONS.map((a) => <option key={a} value={a}>{d[ACTION_WORD[a]]}</option>)}
            </select>
          </div>
          <button className="btn btn-primary">{d.activityFilter}</button>
        </form>
        <section className="card">
          {entries.length === 0 && <p className="empty">{d.activityNone}</p>}
          <ul className="list activity-list">
            {entries.map((e) => {
              const on = onWhat(e);
              const line = detailLine(e.detail);
              return (
                <li key={e.id} style={{ flexWrap: "wrap", alignItems: "baseline" }}>
                  <span className="grow" style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                    <b>{actionWord(d, e.action)}</b>
                    {on && <> · <span>{on}</span></>}
                    <br />
                    <span className="muted" style={{ fontSize: 13 }}>
                      <span className="sr-only">{d.activityWho}: </span>{e.actorName || e.actorId}
                      {" · "}<span className="sr-only">{d.activityWhen}: </span><time dateTime={e.at}>{whenText(e.at, L)}</time>
                      {line && <> · {line}</>}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
        <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
          {sp.before && <Link className="btn btn-sm" href={q({})}>{d.activityNewest}</Link>}
          {entries.length === AUDIT_PAGE && <Link className="btn btn-sm" href={q({ before: entries[entries.length - 1].id })}>{d.activityOlder}</Link>}
        </div>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.activityRetention}</p>
      </SchoolSettingsMain>
    </>
  );
}
