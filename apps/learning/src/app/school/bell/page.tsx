import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireMe, readMe } from "@/lib/auth";
import { isSchoolAdmin, lang } from "@/lib/access";
import { listBell, saveBell } from "@/lib/bell-store";
import { BELL_LIMITS } from "@/lib/bell";
import { actorOf, audit } from "@/lib/audit";
import { dict, type Dict } from "@/lib/i18n";
import { TopBar } from "@/components/TopBar";
import { SchoolSettingsMain } from "@/components/SchoolSettings";

export const dynamic = "force-dynamic";

const EXTRA_ROWS = 3;
const rowName = (d: Dict, i: number) => d.bellRow.replace("{n}", String(i + 1)).replace(/:$/, "");

async function save(formData: FormData) {
  "use server";
  const me = await readMe();
  if (!me || !isSchoolAdmin(me)) return;
  const n = Math.min(Number(formData.get("rows")) || 0, BELL_LIMITS.periods + EXTRA_ROWS);
  const rows = Array.from({ length: n }, (_, i) => ({
    id: formData.get(`id:${i}`), name: formData.get(`name:${i}`), startsAt: formData.get(`start:${i}`), endsAt: formData.get(`end:${i}`),
  }));
  const r = await saveBell(me.tenantId, me.id, rows);
  if (r.ok) await audit(actorOf(me), "settings.bell", { type: "school", id: me.tenantId }, { periods: (await listBell(me.tenantId)).length });
  revalidatePath("/school/bell");
  redirect(r.ok ? "/school/bell?m=saved" : `/school/bell?error=${r.problem}&row=${r.row + 1}`);
}

const problemText = (d: Dict, e: string) => ({
  name: d.bellErrName, time: d.bellErrTime, order: d.bellErrOrder, overlap: d.bellErrOverlap, many: d.bellErrMany,
} as Record<string, string>)[e] ?? "";

/**
 * Periods and bell schedule (School settings, Phase 4n, migration 045): one
 * schedule for the school, each period a name with a start and end time on
 * the school's clock. Teachers then pick their class's period in its
 * Settings, and Now / Up next show class times. School admins only.
 */
export default async function BellPage({ searchParams }: { searchParams: Promise<{ m?: string; error?: string; row?: string }> }) {
  const me = await requireMe();
  const L = await lang();
  const d = dict(L);
  if (!isSchoolAdmin(me)) redirect("/");
  const { m, error, row } = await searchParams;
  const periods = await listBell(me.tenantId);
  const rows = [...periods, ...Array.from({ length: EXTRA_ROWS }, () => null)];

  return (
    <>
      <TopBar />
      <SchoolSettingsMain current="bell" admin={true} school={me.tenantName} d={d} maxWidth={760}>
        <div>
          <h1 style={{ fontSize: 34 }}>{d.bellTitle}</h1>
          <p className="muted" style={{ margin: 0 }}>{d.bellHint}</p>
        </div>
        {m === "saved" && <p className="notice" role="status" style={{ margin: 0 }}>{d.bellSaved}</p>}
        {error && <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{d.bellRow.replace("{n}", row || "?")} {problemText(d, error)}</p>}
        <form action={save} className="card stack" style={{ gap: 12 }}>
          <input type="hidden" name="rows" value={rows.length} />
          <div className="bell-rows">
            <span className="label" aria-hidden="true">{d.name}</span>
            <span className="label" aria-hidden="true">{d.starts}</span>
            <span className="label" aria-hidden="true">{d.bellEnds}</span>
            {rows.map((p, i) => (
              <fieldset key={p?.id ?? `new-${i}`} className="bell-row">
                <legend className="sr-only">{rowName(d, i)}</legend>
                {p && <input type="hidden" name={`id:${i}`} value={p.id} />}
                <input name={`name:${i}`} className="field" maxLength={BELL_LIMITS.name} defaultValue={p?.name ?? ""} placeholder={i === 0 ? d.bellNamePlaceholder : ""} aria-label={`${d.name}, ${rowName(d, i)}`} />
                <input name={`start:${i}`} type="time" className="field" defaultValue={p?.startsAt ?? ""} aria-label={`${d.starts}, ${rowName(d, i)}`} />
                <input name={`end:${i}`} type="time" className="field" defaultValue={p?.endsAt ?? ""} aria-label={`${d.bellEnds}, ${rowName(d, i)}`} />
              </fieldset>
            ))}
          </div>
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.bellRowsHint}</p>
          <div><button className="btn btn-primary">{d.save}</button></div>
        </form>
      </SchoolSettingsMain>
    </>
  );
}
