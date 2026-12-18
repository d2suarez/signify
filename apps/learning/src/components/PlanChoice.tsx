"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { Dict } from "@/lib/i18n";
import type { GradingPlan } from "@/lib/grading-policy";
import type { PlanAnswer } from "@/lib/plan-request";
import { shapeText } from "@/lib/grading-words";

type Ask = { plan: string; classes: { courseId: string; picks: Record<string, string> }[]; confirm: boolean };
type Row = PlanAnswer["classes"][number];

/**
 * Putting one class (its teacher) or several (the school) on a plan. A class
 * with nothing to ask is done at once; the rest show what would change, and
 * where work the plan has no category for should go, before anything is saved.
 */
export function usePlanChoice(post: (ask: Ask) => Promise<Response>, d: Dict) {
  const router = useRouter();
  const [plan, setPlan] = useState<GradingPlan | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [picks, setPicks] = useState<Record<string, Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ bad: boolean; text: string } | null>(null);
  const head = useRef<HTMLHeadingElement>(null);
  const waiting = rows.filter((r) => !r.applied);
  const toPick = waiting.filter((r) => r.changed === null);
  useEffect(() => { if (waiting.length) head.current?.focus(); }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps -- only when the answer changes

  const send = async (p: GradingPlan, list: Row[] | string[], confirm: boolean, kept: typeof picks) => {
    setBusy(true); setSaid(null);
    const ids = list.map((x) => (typeof x === "string" ? x : x.courseId));
    const res = await post({ plan: p.id, classes: ids.map((courseId) => ({ courseId, picks: kept[courseId] ?? {} })), confirm }).catch(() => null);
    const out: PlanAnswer | null = res?.ok ? await res.json().catch(() => null) : null;
    setBusy(false);
    if (!out) { setSaid({ bad: true, text: d.gpFailed }); return; }
    const all = [...rows.filter((r) => !ids.includes(r.courseId)), ...out.classes];
    setRows(all);
    if (out.refused.length) setSaid({ bad: true, text: out.refused.some((r) => r.reason === "notAllowed") ? d.gcErr_notAllowed : d.gpFailed });
    else if (all.every((r) => r.applied)) { setSaid({ bad: false, text: d.gpPvDone }); setRows([]); }
    if (out.classes.some((r) => r.applied)) router.refresh();
  };
  const start = (p: GradingPlan, courseIds: string[]) => {
    setPlan(p); setPicks({}); setRows([]);
    return send(p, courseIds, false, {});
  };
  const ready = toPick.every((r) => r.choose.every((c) => picks[r.courseId]?.[c.id]));

  const panel: ReactNode = (
    <>
      {plan && waiting.length > 0 && (
        <section className="notice stack" style={{ gap: 12 }} aria-labelledby="pv-title">
          <h4 id="pv-title" ref={head} tabIndex={-1} style={{ margin: 0, fontSize: 17 }}>{d.gpPvTitle}: {plan.name}</h4>
          {waiting.map((r) => (
            <div key={r.courseId} className="stack gp-preview" style={{ gap: 6 }}>
              <b>{r.name}</b>
              {r.choose.map((c) => (
                <div key={c.id} className="fieldset" style={{ margin: 0 }}>
                  <label htmlFor={`pick-${c.id}`}>{d.gpPvChoose.replace("{name}", c.name).replace("{n}", String(c.work))}</label>
                  <select id={`pick-${c.id}`} className="field" value={picks[r.courseId]?.[c.id] ?? ""}
                    onChange={(e) => setPicks((all) => ({ ...all, [r.courseId]: { ...all[r.courseId], [c.id]: e.target.value } }))}>
                    <option value="" disabled>{d.gpPvPick}</option>
                    {plan.categories.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                  </select>
                </div>
              ))}
              {r.changed !== null && <p style={{ margin: 0 }}>{r.changed === 0 ? d.gpPvNobody : d.gpPvMoves.replace("{n}", String(r.changed)).replace("{of}", String(r.of))}</p>}
              <p className="gp-small">{d.gpPvNow}: {shapeText(r.was, d)}</p>
              {r.changed !== null && <p className="gp-small">{d.gpPvThen}: {shapeText(r.becomes, d)}</p>}
              {r.stays.length > 0 && <p className="gp-small">{d.gpPvStays.replace("{list}", r.stays.join(", "))}</p>}
              {r.uncategorized > 0 && <p className="gp-small">{d.gpPvUncat.replace("{n}", String(r.uncategorized))}</p>}
            </div>
          ))}
          <p className="gp-small">{d.gpPvNotDone}</p>
          <div className="row">
            <button type="button" className="btn btn-primary" disabled={busy || !ready} onClick={() => send(plan, toPick.length ? toPick : waiting, !toPick.length, picks)}>
              {toPick.length ? d.gpPvNext : d.gpPvConfirm}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={() => { setRows([]); setSaid(null); }}>{d.cancel}</button>
          </div>
        </section>
      )}
      {said && <p className={`notice ${said.bad ? "notice-bad" : ""}`} role={said.bad ? "alert" : "status"} style={{ margin: 0 }}>{said.text}</p>}
    </>
  );
  return { start, busy, panel };
}
