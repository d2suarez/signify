"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import type { Dict } from "@/lib/i18n";
import { MODES, PLAN_LIMITS, PLAN_METHODS, POLICY_SETTINGS, isWhole, weightRange, type GradingPlan, type GradingPolicy, type PlanMethod } from "@/lib/grading-policy";
import { MAX_DROP } from "@/lib/grade-math";
import type { ClassOnPlan } from "@/lib/policy-impact";
import { differenceText, methodWord } from "@/lib/grading-words";
import { usePolicySave } from "./PolicySave";
import { usePlanChoice } from "./PlanChoice";

// What is typed, as typed; the server cleans it and refuses what it can't use.
type CatText = { key: string; id: string; name: string; weight: string; move: string; drop: string };
type PlanText = { key: string; id: string; name: string; method: PlanMethod; maxDrop: string; categories: CatText[] };
const n = (s: string) => { const v = Number(s.trim().replace(",", ".")); return Number.isFinite(v) ? v : 0; };
const toText = (plans: GradingPlan[]): PlanText[] => plans.map((p) => ({
  key: p.id, id: p.id, name: p.name, method: p.method, maxDrop: String(p.maxDrop),
  categories: p.categories.map((c) => ({ key: c.id, id: c.id, name: c.name, weight: String(c.weight), move: String(c.move), drop: String(c.drop) })),
}));

/** The school's grading plans and who decides each setting: one form, one save. */
export function PlansEditor({ initial, version, canEdit, d }: { initial: GradingPolicy; version: number; canEdit: boolean; d: Dict }) {
  const [plans, setPlans] = useState<PlanText[]>(toText(initial.plans));
  const [settings, setSettings] = useState(initial.settings);
  const made = useRef(0);
  const key = () => `new-${++made.current}`;
  const s = usePolicySave("plans", version, d, {
    words: (r) => {
      const words = (d as Record<string, string>)[`gpErr_${r.problem}`] ?? d.gpFailed;
      return r.plan !== undefined && plans[r.plan] ? `${words} (${plans[r.plan].name || `${d.gpPlan} ${r.plan + 1}`})` : words;
    },
    // New plans and categories keep the ids they were saved with: classes point at them.
    onSaved: (v) => { setPlans(toText((v as GradingPolicy).plans)); setSettings((v as GradingPolicy).settings); },
  });
  const change = (k: string, fn: (p: PlanText) => PlanText) => { setPlans((all) => all.map((p) => (p.key === k ? fn(p) : p))); s.clear(); };
  const setCat = (k: string, ck: string, patch: Partial<CatText>) => change(k, (p) => ({ ...p, categories: p.categories.map((c) => (c.key === ck ? { ...c, ...patch } : c)) }));
  const blank = (): CatText => ({ key: key(), id: "", name: "", weight: "0", move: "0", drop: "0" });
  const moves = settings.weights.mode === "within";

  return (
    <div className="stack" style={{ gap: 18 }}>
      {plans.map((p) => {
        const total = Math.round(p.categories.reduce((t, c) => t + n(c.weight), 0) * 100) / 100;
        const weighted = p.method === "weighted";
        return (
          <fieldset key={p.key} className="scale-band" disabled={!canEdit}>
            <legend className="sr-only">{p.name || d.gpNewPlan}</legend>
            <div className="row" style={{ alignItems: "flex-end" }}>
              <div className="fieldset" style={{ margin: 0, flex: "1 1 200px" }}>
                <label htmlFor={`pn-${p.key}`}>{d.gpPlanName}</label>
                <input id={`pn-${p.key}`} className="field" value={p.name} maxLength={PLAN_LIMITS.name} onChange={(e) => change(p.key, (x) => ({ ...x, name: e.target.value }))} />
              </div>
              <div className="fieldset" style={{ margin: 0, flex: "1 1 200px" }}>
                <label htmlFor={`pm-${p.key}`}>{d.gpMethod}</label>
                <select id={`pm-${p.key}`} className="field" value={p.method}
                  onChange={(e) => { const method = e.target.value as PlanMethod; change(p.key, (x) => ({ ...x, method, categories: method === "weighted" && !x.categories.length ? [{ ...blank(), weight: "100" }] : x.categories })); }}>
                  {PLAN_METHODS.map((m) => <option key={m} value={m}>{{ points: d.byPoints, weighted: d.byWeight, standards: d.byStandards }[m]}</option>)}
                </select>
              </div>
              {canEdit && <button type="button" className="btn" onClick={() => { setPlans((all) => all.filter((x) => x.key !== p.key)); s.clear(); }}>{d.gpRemovePlan}<span className="sr-only">: {p.name}</span></button>}
            </div>
            {p.method === "standards" ? <p className="muted gp-small" style={{ marginTop: 10 }}>{d.gpStdNote}</p> : (
              <>
                <table className="scale-table gp-table">
                  <thead>
                    <tr>
                      <th scope="col">{d.category}</th>
                      {weighted && <th scope="col">{d.gpWeight}</th>}
                      {weighted && moves && <th scope="col">{d.gpMove}</th>}
                      <th scope="col">{d.dropLowest}</th>
                      {canEdit && <th scope="col"><span className="sr-only">{d.delete}</span></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {p.categories.map((c, i) => {
                      const [lo, hi] = weightRange({ id: "", name: "", weight: n(c.weight), move: n(c.move), drop: 0 });
                      const who = c.name || `${d.category} ${i + 1}`;
                      return (
                        <tr key={c.key}>
                          <td><input className="field gp-name" aria-label={`${d.category} ${i + 1}`} value={c.name} maxLength={PLAN_LIMITS.name} onChange={(e) => setCat(p.key, c.key, { name: e.target.value })} /></td>
                          {weighted && <td data-label={d.gpWeight}><input className="field gp-num" inputMode="decimal" aria-label={`${who}: ${d.gpWeight}`} value={c.weight} onChange={(e) => setCat(p.key, c.key, { weight: e.target.value })} /></td>}
                          {weighted && moves && (
                            <td data-label={d.gpMove}>
                              <span className="gp-pm"><span aria-hidden="true">± </span><input className="field gp-num" inputMode="decimal" aria-label={`${who}: ${d.gpMove}`} value={c.move} onChange={(e) => setCat(p.key, c.key, { move: e.target.value })} /></span>
                              <span className="muted gp-range">{d.gpRange.replace("{min}", String(lo)).replace("{max}", String(hi))}</span>
                            </td>
                          )}
                          <td data-label={d.dropLowest}><input className="field gp-num" type="number" min={0} max={MAX_DROP} aria-label={`${who}: ${d.gpDrop}`} value={c.drop} onChange={(e) => setCat(p.key, c.key, { drop: e.target.value })} /></td>
                          {canEdit && <td><button type="button" className="btn btn-sm" aria-label={d.gpRemoveCategory.replace("{name}", who)} onClick={() => change(p.key, (x) => ({ ...x, categories: x.categories.filter((y) => y.key !== c.key) }))}>×</button></td>}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <div className="row" style={{ marginTop: 8 }}>
                  {canEdit && p.categories.length < PLAN_LIMITS.categories && <button type="button" className="btn btn-sm" style={{ minHeight: 44 }} onClick={() => change(p.key, (x) => ({ ...x, categories: [...x.categories, blank()] }))}>{d.addCategory}</button>}
                  {weighted && <span role="status" className={isWhole(total) ? "muted gp-small" : "gp-small gp-wrong"}>{d.gpTotal.replace("{n}", String(total))} {isWhole(total) ? "" : d.gpTotalBad}</span>}
                </div>
                {settings.drop.mode === "within" && (
                  <label className="row gp-small" style={{ marginTop: 8, gap: 8 }}>{d.gpMaxDrop}
                    <input className="field gp-num" type="number" min={0} max={MAX_DROP} value={p.maxDrop} onChange={(e) => change(p.key, (x) => ({ ...x, maxDrop: e.target.value }))} />
                  </label>
                )}
              </>
            )}
          </fieldset>
        );
      })}
      {canEdit && plans.length < PLAN_LIMITS.plans && (
        <button type="button" className="btn" style={{ alignSelf: "flex-start" }}
          onClick={() => { setPlans((all) => [...all, { key: key(), id: "", name: "", method: "weighted", maxDrop: "0", categories: [{ ...blank(), weight: "100" }] }]); s.clear(); }}>{d.gpAddPlan}</button>
      )}

      <div className="stack" style={{ gap: 14 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 18 }}>{d.gpWho}</h3>
          <p className="muted gp-small">{d.gpWhoHint}</p>
        </div>
        {POLICY_SETTINGS.map((k) => (
          <fieldset key={k} className="choice" disabled={!canEdit} aria-describedby={`why-${k}`}>
            <legend>{d[`gpSet_${k}`]}</legend>
            <div className="choice-opts">
              {MODES.map((m) => (
                <label key={m}>
                  <input type="radio" name={`mode-${k}`} checked={settings[k].mode === m} onChange={() => { setSettings((all) => ({ ...all, [k]: { mode: m } })); s.clear(); }} />
                  <span>{d[`gpMode_${m}`]}</span>
                </label>
              ))}
            </div>
            <p id={`why-${k}`} className="muted gp-small">{d[`gpWhy_${k}_${settings[k].mode}`]}</p>
          </fieldset>
        ))}
        <p className="gp-small">{d.gpElsewhere}: <Link href="/school/grading#late-title">{d.gpLateWho}</Link> · <Link href="/school/periods">{d.gpPeriodsWho}</Link></p>
      </div>

      {canEdit && (
        <button type="button" className="btn btn-primary" style={{ alignSelf: "flex-end" }} disabled={s.saving}
          onClick={() => s.save({ plans: plans.map((p) => ({ ...p, categories: p.categories })), settings })}>{d.gpSave}</button>
      )}
      {s.notice}
    </div>
  );
}

/** The classes taught lately: each one's plan, where it doesn't fit, and putting some on a plan. */
export function ClassesOnPlans({ classes, plans, canEdit, d }: { classes: ClassOnPlan[]; plans: GradingPlan[]; canEdit: boolean; d: Dict }) {
  const [chosen, setChosen] = useState<string[]>([]);
  const [planId, setPlanId] = useState(plans[0]?.id ?? "");
  const [none, setNone] = useState(false);
  const flow = usePlanChoice((ask) => fetch("/api/school/grading/classes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(ask) }), d);
  const plan = plans.find((p) => p.id === planId) ?? plans[0];
  const all = chosen.length === classes.length;
  if (!classes.length) return <p className="empty" style={{ margin: 0 }}>{d.gpNoClasses}</p>;
  return (
    <div className="stack" style={{ gap: 12 }}>
      {canEdit && <label className="check-row"><input type="checkbox" checked={all} onChange={() => setChosen(all ? [] : classes.map((c) => c.courseId))} /> {d.gpAll}</label>}
      <ul className="list">
        {classes.map((c) => {
          const on = plans.find((p) => p.id === c.planId);
          const words = (
            <span className="grow" style={{ minWidth: 0 }}>
              <b>{c.name}</b>{c.teachers.length > 0 && <span className="muted"> · {c.teachers.join(", ")}</span>}
              <span className="gp-small" style={{ display: "block" }}>{on ? on.name : `${d.gpNoPlanYet} · ${methodWord(c.method, d)}`}</span>
              {c.differences.some((x) => x.kind !== "noPlan") && <span className="gp-small" style={{ display: "block" }}>{c.differences.filter((x) => x.kind !== "noPlan").map((x) => differenceText(x, d)).join(" ")}</span>}
            </span>
          );
          const chip = c.differences.length ? <span className="chip chip-late">{d.gpDiffers}</span> : <span className="chip chip-done">{d.gpFits}</span>;
          return (
            <li key={c.courseId}>
              {canEdit ? (
                <label className="check-row grow" style={{ flexWrap: "nowrap", minWidth: 0, flexBasis: "min(200px, 100%)" }}>
                  <input type="checkbox" checked={chosen.includes(c.courseId)}
                    onChange={(e) => { setNone(false); setChosen((l) => (e.target.checked ? [...l, c.courseId] : l.filter((x) => x !== c.courseId))); }} />
                  {words}
                </label>
              ) : words}
              {chip}
            </li>
          );
        })}
      </ul>
      {canEdit && plan && (
        <div className="row" style={{ alignItems: "flex-end" }}>
          <div className="fieldset" style={{ margin: 0, flex: "1 1 220px" }}>
            <label htmlFor="put-on">{d.gpPutOn}</label>
            <select id="put-on" className="field" value={plan.id} onChange={(e) => setPlanId(e.target.value)}>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <button type="button" className="btn btn-primary" disabled={flow.busy} onClick={() => { if (!chosen.length) { setNone(true); return; } void flow.start(plan, chosen); }}>{d.gpGo}</button>
        </div>
      )}
      {none && <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{d.gpPickSome}</p>}
      {flow.panel}
    </div>
  );
}
