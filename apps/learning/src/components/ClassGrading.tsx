"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { Dict } from "@/lib/i18n";
import { isWhole, sumOf, weightRange, type Can, type ClassCategory, type GradingPlan, type PlanMethod, type ScaleChoice } from "@/lib/grading-policy";
import { MAX_DROP } from "@/lib/grade-math";
import { SCALE_LIMITS, gpaText, type GradeBand } from "@/lib/grade-scale";
import { shapeText } from "@/lib/grading-words";
import { usePlanChoice } from "./PlanChoice";

const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const num = (s: string) => { const v = Number(s.trim().replace(",", ".")); return Number.isFinite(v) ? v : 0; };

/** "Set by your school", beside anything this teacher can't change. */
export const SetBySchool = ({ d }: { d: Dict }) => <span className="chip">{d.gcSet}</span>;

/** The class's plan: pick one of the school's, or bring the class back inside the one it is on. */
export function PlanPicker({ courseId, plans, planId, fits, d }: { courseId: string; plans: GradingPlan[]; planId: string | null; fits: boolean; d: Dict }) {
  const on = plans.find((p) => p.id === planId);
  const [pick, setPick] = useState(on?.id ?? "");
  const flow = usePlanChoice(({ plan, classes, confirm }) => fetch(`/api/courses/${courseId}/grading`, json({ op: "plan", plan, picks: classes[0]?.picks, confirm })), d);
  const plan = plans.find((p) => p.id === pick);
  const matching = !!on && plan?.id === on.id;
  return (
    <div className="stack" style={{ gap: 10 }}>
      <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="sr-only">{d.gcYourPlan}</legend>
        {plans.map((p) => (
          <label key={p.id} className="check-row" style={{ flexWrap: "nowrap" }}>
            <input type="radio" name="plan" value={p.id} checked={pick === p.id} onChange={() => setPick(p.id)} />
            <span><b>{p.name}</b><span className="muted gp-small" style={{ display: "block" }}>{shapeText({ method: p.method, categories: p.categories.map((c) => ({ ...c, dropLowest: c.drop })) }, d)}</span></span>
          </label>
        ))}
      </fieldset>
      {plan && !(matching && fits) && (
        <button type="button" className="btn btn-primary" style={{ alignSelf: "flex-start" }} disabled={flow.busy} onClick={() => void flow.start(plan, [courseId])}>{matching ? d.gcFix : d.gcUse}</button>
      )}
      {flow.panel}
    </div>
  );
}

type Row = { key: string; id: string | null; name: string; weight: string; drop: string };

/** Every category in one save, so weights that must add up to 100% move together. What the school sets is shown, not editable. */
export function CategoriesEditor({ courseId, categories, plan, method, can, maxDrop, d }: {
  courseId: string; categories: ClassCategory[]; plan: GradingPlan | null; method: PlanMethod; can: Can; maxDrop: number; d: Dict;
}) {
  const router = useRouter();
  const made = useRef(0);
  const [rows, setRows] = useState<Row[]>(categories.map((c) => ({ key: c.id, id: c.id, name: c.name, weight: String(c.weight), drop: String(c.dropLowest) })));
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ bad: boolean; text: string } | null>(null);
  const weighted = method === "weighted";
  // A points class's weights count for nothing; they show only where the teacher may still switch to weights.
  const showWeight = weighted || (!plan && can.method);
  const inPlan = (id: string | null) => plan?.categories.find((p) => p.id === categories.find((c) => c.id === id)?.planCategory) ?? null;
  const may = (r: Row) => {
    const p = inPlan(r.id);
    const own = !r.id || (can.own && (can.weights === "yes" || !p));
    return { name: own, remove: own, weight: !r.id || can.weights === "yes" || (can.weights === "within" && (!!p || !weighted)), drop: can.drop !== "no", range: p && can.weights === "within" && weighted ? weightRange(p) : null };
  };
  const any = can.own || can.weights !== "no" || can.drop !== "no";
  const ranged = rows.some((r) => may(r).range);
  const counted = rows.filter((r) => !ranged || inPlan(r.id)).map((r) => ({ weight: num(r.weight) }));
  const total = sumOf(counted);
  const set = (key: string, patch: Partial<Row>) => { setRows((all) => all.map((r) => (r.key === key ? { ...r, ...patch } : r))); setSaid(null); };

  const save = async () => {
    setBusy(true); setSaid(null);
    const edits = rows.filter((r) => r.id).map((r) => {
      const was = categories.find((c) => c.id === r.id)!;
      return {
        id: r.id, ...(r.name.trim() !== was.name ? { name: r.name } : {}), ...(r.weight !== String(was.weight) ? { weight: r.weight } : {}),
        ...(r.drop !== String(was.dropLowest) ? { dropLowest: r.drop } : {}),
      };
    });
    const body = {
      op: "categories", edits, added: rows.filter((r) => !r.id).map((r) => ({ name: r.name, weight: r.weight, dropLowest: r.drop })),
      removed: categories.filter((c) => !rows.some((r) => r.id === c.id)).map((c) => c.id),
    };
    const res = await fetch(`/api/courses/${courseId}/grading`, json(body)).catch(() => null);
    const out = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (out.ok) { setSaid({ bad: false, text: d.savedOk }); router.refresh(); return; }
    const words = (d as Record<string, string>)[`gcErr_${out.reason}`] ?? d.gpFailed;
    setSaid({ bad: true, text: ["name", "min", "max", "has", "period"].reduce((t, k) => t.split(`{${k}}`).join(String(out[k] ?? "")), words) });
  };

  return (
    <div className="stack" style={{ gap: 10 }}>
      {rows.length > 0 && (
        <table className="scale-table gp-table">
          <thead>
            <tr>
              <th scope="col">{d.category}</th>
              {showWeight && <th scope="col">{d.gpWeight}</th>}
              <th scope="col">{d.dropLowest}</th>
              {can.own && <th scope="col"><span className="sr-only">{d.delete}</span></th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const m = may(r), who = r.name || `${d.category} ${i + 1}`;
              return (
                <tr key={r.key}>
                  <td>{m.name ? <input className="field gp-name" aria-label={`${d.category} ${i + 1}`} value={r.name} maxLength={60} onChange={(e) => set(r.key, { name: e.target.value })} /> : <b className="gp-set">{r.name}</b>}</td>
                  {showWeight && (
                    <td data-label={d.gpWeight}>
                      {m.weight ? <input className="field gp-num" inputMode="decimal" aria-label={`${who}: ${d.gpWeight}`} aria-describedby={m.range ? `rg-${r.key}` : undefined} value={r.weight} onChange={(e) => set(r.key, { weight: e.target.value })} /> : <span className="gp-set">{r.weight}%</span>}
                      {m.range && <span id={`rg-${r.key}`} className="muted gp-range">{d.gcAllowed.replace("{min}", String(m.range[0])).replace("{max}", String(m.range[1]))}</span>}
                    </td>
                  )}
                  <td data-label={d.dropLowest}>{m.drop ? <input className="field gp-num" type="number" min={0} max={Math.min(MAX_DROP, maxDrop)} aria-label={`${who}: ${d.dropLowest}`} value={r.drop} onChange={(e) => set(r.key, { drop: e.target.value })} /> : <span className="gp-set">{r.drop}</span>}</td>
                  {can.own && <td>{m.remove && <button type="button" className="btn btn-sm" aria-label={d.gcRemove.replace("{name}", who)} onClick={() => { setRows((all) => all.filter((x) => x.key !== r.key)); setSaid(null); }}>×</button>}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {weighted && rows.length > 0 && (
        <p role="status" className={`gp-small ${!ranged || isWhole(total) ? "muted" : "gp-wrong"}`}>
          {d.weightsTotal} {total}%. {isWhole(total) ? "" : ranged ? d.gcMust100 : can.weights === "yes" ? d.weightsScaled : ""}
        </p>
      )}
      {can.drop === "within" && rows.length > 0 && <p className="muted gp-small">{d.dropLowest}: {d.gcMaxDrop.replace("{n}", String(maxDrop))}.</p>}
      {any && (
        <div className="row">
          {can.own && <button type="button" className="btn" onClick={() => { setRows((all) => [...all, { key: `new-${++made.current}`, id: null, name: "", weight: "0", drop: "0" }]); setSaid(null); }}>{d.gcAddRow}</button>}
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{d.gcSaveCats}</button>
        </div>
      )}
      {said && <p className={`notice ${said.bad ? "notice-bad" : ""}`} role={said.bad ? "alert" : "status"} style={{ margin: 0 }}>{said.text}</p>}
    </div>
  );
}

/** The class's letter scale, where the school leaves it to teachers: one of the school's, or ("yes") its own cut-offs. */
export function ScalePicker({ courseId, bands, gradesBand, choice, own, d }: {
  courseId: string; bands: GradeBand[]; gradesBand: GradeBand; choice: ScaleChoice | null; own: boolean; d: Dict;
}) {
  const router = useRouter();
  const [pick, setPick] = useState(!choice ? "" : "band" in choice ? (bands.some((b) => b.id === choice.band) ? `b:${choice.band}` : "") : own ? "own" : "");
  const [rows, setRows] = useState((choice && "rows" in choice ? choice.rows as GradeBand["rows"] : gradesBand.rows).map((r) => ({ letter: r.letter, min: String(r.min), gpa: gpaText(r.gpa) })));
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ bad: boolean; text: string } | null>(null);
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => { setRows((all) => all.map((r, j) => (j === i ? { ...r, ...patch } : r))); setSaid(null); };
  const save = async () => {
    setBusy(true); setSaid(null);
    const body = pick === "own" ? { rows: rows.map((r) => ({ ...r, min: r.min.trim() === "" ? null : Number(r.min) })) } : pick ? { band: pick.slice(2) } : null;
    const res = await fetch(`/api/courses/${courseId}/grading`, json({ op: "scale", choice: body })).catch(() => null);
    const out = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    setSaid(out.ok ? { bad: false, text: d.savedOk } : { bad: true, text: (d as Record<string, string>)[`gcErr_${out.reason}`] ?? d.gpFailed });
    if (out.ok) router.refresh();
  };
  return (
    <div className="stack" style={{ gap: 10 }}>
      <div className="row" style={{ alignItems: "flex-end" }}>
        <div className="fieldset" style={{ margin: 0, flex: "1 1 240px" }}>
          <label htmlFor="scale-pick">{d.gcScalePick}</label>
          <select id="scale-pick" className="field" value={pick} onChange={(e) => { setPick(e.target.value); setSaid(null); }}>
            <option value="">{d.gcScaleGrades.replace("{name}", gradesBand.name)}</option>
            {bands.map((b) => <option key={b.id} value={`b:${b.id}`}>{b.name}</option>)}
            {own && <option value="own">{d.gcScaleOwn}</option>}
          </select>
        </div>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{d.save}</button>
      </div>
      {pick === "own" && (
        <div>
          <table className="scale-table">
            <thead><tr><th scope="col">{d.letterCol}</th><th scope="col">{d.fromPercent}</th><th scope="col">{d.gpaPoints}</th><th scope="col"><span className="sr-only">{d.removeLetter}</span></th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td><input className="field" aria-label={`${d.letterCol} ${i + 1}`} value={r.letter} maxLength={SCALE_LIMITS.letter} onChange={(e) => set(i, { letter: e.target.value })} /></td>
                  <td><input className="field" inputMode="numeric" aria-label={`${r.letter} ${d.fromPercent}`} value={r.min} onChange={(e) => set(i, { min: e.target.value })} /></td>
                  <td><input className="field" inputMode="decimal" aria-label={`${r.letter} ${d.gpaPoints}`} value={r.gpa} onChange={(e) => set(i, { gpa: e.target.value })} /></td>
                  <td><button type="button" className="btn btn-sm" aria-label={`${d.removeLetter}: ${r.letter}`} disabled={rows.length <= 2} onClick={() => setRows((all) => all.filter((_, j) => j !== i))}>×</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length < SCALE_LIMITS.rows && <button type="button" className="btn" style={{ marginTop: 6 }} onClick={() => setRows((all) => [...all, { letter: "", min: "", gpa: "" }])}>{d.addLetter}</button>}
        </div>
      )}
      {said && <p className={`notice ${said.bad ? "notice-bad" : ""}`} role={said.bad ? "alert" : "status"} style={{ margin: 0 }}>{said.text}</p>}
    </div>
  );
}
