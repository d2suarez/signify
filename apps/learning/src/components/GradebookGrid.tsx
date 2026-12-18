"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Dict } from "@/lib/i18n";
import { cellText, computeGrade, gradeFor, parseCell, sideStep, wholePercent, type CalcGrade, type Flag } from "@/lib/grade-math";
import { gpaText, type ScaleRow } from "@/lib/grade-scale";
import { finalScore, penaltyFor, type Applied, type LateOverride, type Penalty } from "@/lib/late-policy";

type Cell = {
  score: number | null; flag: Flag | null; comment: string; late: boolean; handedIn: boolean;
  autoDays: number | null; lateOverride: LateOverride | null;
};
type A = { id: string; title: string; points: number; categoryId: string | null; dueOn: string | null; published: boolean; gradesReleased?: boolean; version?: number };
type Show = "all" | "missing" | "toGrade";
/** A closed period's saved final (closing.ts): what FACTS gets, whatever the scores say now. */
export type SavedFinal = {
  percent: number | null; whole: number | null; letter: string; gpa: number | null; dropped: string[];
  /** A school admin set it; it changed after the last FACTS file was downloaded. */
  bySchool: boolean; sinceExport: boolean;
};
type R = { id: string; name: string; factsName: string; guessed?: boolean; cells: Record<string, Cell>; final?: SavedFinal };
type Cat = { id: string; name: string; weight: number; dropLowest?: number };

const key = (r: string, a: string) => `${r}:${a}`;

/**
 * The gradebook: students down, assignments across, typed into like a
 * spreadsheet. Each cell saves when you leave it; Enter moves down. Totals
 * and the FACTS list are worked out again in the browser as you type, with
 * the same arithmetic the server uses.
 */
export default function GradebookGrid(props: {
  courseId: string; periodKey: string; periodLabel: string; weighted: boolean; categories: Cat[];
  assignments: A[]; rows: R[]; noDueDate: number; uncategorized: number; d: Dict;
  /** The school's scale for this course's band, and each assignment's late policy (null = a mark only). */
  scale: ScaleRow[]; bandName: string; bandPicked: boolean; lateRules: Record<string, Applied | null>;
  /** The period is closed (its grades are the saved finals), or closed and open again for this class (worked out live). */
  closed?: "closed" | "reopened" | null;
  /** Assignments whose scores can't change: they count in a closed period. */
  locked?: string[];
}) {
  const showSaved = props.closed === "closed";
  const locked = useMemo(() => new Set(props.locked ?? []), [props.locked]);
  const { courseId, periodKey, periodLabel, weighted, categories, assignments, scale, lateRules, d } = props;
  const [rows, setRows] = useState(props.rows);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [state, setState] = useState<Record<string, "saving" | "error">>({});
  const [copied, setCopied] = useState(false);
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const grid = useRef<HTMLTableElement>(null);
  // Phase 4e/4g (canvas NewTeacherGradebook): which students to show, and each column's release switch.
  const [show, setShow] = useState<Show>("all");
  const [released, setReleased] = useState<Record<string, { on: boolean; version: number }>>(() =>
    Object.fromEntries(assignments.map((a) => [a.id, { on: !!a.gradesReleased, version: a.version ?? 0 }])));
  const [releasing, setReleasing] = useState<Record<string, boolean>>({});
  const [releaseBad, setReleaseBad] = useState(false);
  const tickKey = `sl_facts_${courseId}_${periodKey}`;
  const catName = new Map(categories.map((c) => [c.id, c.name]));

  // Ticks for hand entry into FACTS are this browser's own convenience.
  useEffect(() => {
    try { setTicked(JSON.parse(localStorage.getItem(tickKey) || "{}")); } catch { /* none */ }
  }, [tickKey]);
  const tick = (id: string, on: boolean) => {
    const next = { ...ticked, [id]: on };
    setTicked(next);
    try { localStorage.setItem(tickKey, JSON.stringify(next)); } catch { /* private window */ }
  };

  // The late penalty is worked out again here, so a typed score shows what counts at once.
  const penalties = useMemo(() => {
    const out = new Map<string, Penalty | null>();
    for (const r of rows) for (const a of assignments) {
      const c = r.cells[a.id];
      out.set(key(r.id, a.id), penaltyFor(lateRules[a.id] ?? null, a.points, { score: c.score, flag: c.flag, autoDays: c.autoDays, override: c.lateOverride }));
    }
    return out;
  }, [rows, assignments, lateRules]);
  const totals = useMemo(() => rows.map((r) => {
    if (showSaved && r.final) {
      const f = r.final;
      return { id: r.id, percent: f.percent, whole: f.whole, letter: f.letter, gpa: f.gpa, dropped: new Set(f.dropped) };
    }
    const g = new Map<string, CalcGrade>(Object.entries(r.cells).map(([id, c]) => {
      const p = penalties.get(key(r.id, id)) ?? null;
      return [id, { score: c.score === null ? null : finalScore(c.score, p), flag: c.flag }];
    }));
    const res = computeGrade(assignments, g, { weighted, categories });
    const { letter, gpa } = gradeFor(res.percent, scale);
    return { id: r.id, percent: res.percent, whole: res.percent === null ? null : wholePercent(res.percent), letter, gpa, dropped: new Set(res.dropped) };
  }), [rows, assignments, weighted, categories, penalties, scale, showSaved]);
  const penalized = [...penalties.values()].filter((p) => p && p.points > 0).length;
  const totalBy = new Map(totals.map((t) => [t.id, t]));
  // The FACTS list and file: the saved finals once a period is closed, even while the class is open again.
  const factsOf = (r: R) => (props.closed && r.final) || totalBy.get(r.id)!;
  const graded = totals.filter((t) => t.percent !== null);
  const average = graded.length ? graded.reduce((n, t) => n + (t.percent as number), 0) / graded.length : null;

  const missing: string[] = [];
  let ungraded = 0;
  for (const r of rows) for (const a of assignments) {
    const c = r.cells[a.id];
    if (c.flag === "missing" && c.score === null) missing.push(`${r.name}, ${a.title}`);
    if (c.score === null && c.flag !== "exempt" && c.flag !== "missing") ungraded++;
  }
  const below70 = totals.filter((t) => t.whole !== null && t.whole < 70).length;

  const isMissing = (c: Cell) => c.flag === "missing" && c.score === null;
  const isToGrade = (c: Cell) => c.handedIn && c.score === null && c.flag !== "exempt" && c.flag !== "missing";
  const visible = rows.map((r) => show === "all" || assignments.some((a) => {
    const c = r.cells[a.id];
    return show === "missing" ? isMissing(c) : isToGrade(c);
  }));
  const counts = {
    missing: rows.filter((r) => assignments.some((a) => isMissing(r.cells[a.id]))).length,
    toGrade: rows.filter((r) => assignments.some((a) => isToGrade(r.cells[a.id]))).length,
  };
  // Only published work can be released; a draft's grades wait for it.
  const hidden = assignments.filter((a) => a.version !== undefined && a.published && !released[a.id]?.on);

  async function setRelease(a: A, on: boolean): Promise<boolean> {
    const send = (v: number) => fetch(`/api/assignments/${a.id}`, {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ baseVersion: v, gradesReleased: on }),
    });
    setReleasing((x) => ({ ...x, [a.id]: true }));
    try {
      let res = await send(released[a.id]?.version ?? 0);
      // Saved elsewhere since this page loaded: the release switch is one field, so try again on the newest version.
      if (res.status === 409) res = await send((await res.json()).assignment?.version ?? 0);
      if (!res.ok) throw new Error(String(res.status));
      const { assignment } = await res.json();
      setReleased((x) => ({ ...x, [a.id]: { on: !!assignment.gradesReleased, version: assignment.version } }));
      return true;
    } catch {
      setReleaseBad(true);
      return false;
    } finally {
      setReleasing((x) => ({ ...x, [a.id]: false }));
    }
  }
  async function releaseAll() {
    setReleaseBad(false);
    for (const a of hidden) if (!(await setRelease(a, true))) break;
  }

  const step = (ri: number, by: number) => {
    for (let i = ri + by; i >= 0 && i < rows.length; i += by) if (visible[i]) return i;
    return ri;
  };
  const focusCell = (ri: number, ai: number) => {
    const el = grid.current?.querySelector<HTMLInputElement>(`input[data-r="${ri}"][data-a="${ai}"]`);
    el?.focus();
  };

  const commit = async (ri: number, ai: number) => {
    const r = rows[ri], a = assignments[ai], k = key(r.id, a.id);
    const text = draft[k];
    if (text === undefined) return;
    const parsed = parseCell(text);
    const cur = r.cells[a.id];
    if (!parsed) { setState((s) => ({ ...s, [k]: "error" })); return; }
    const score = parsed.score === "" ? null : Number(parsed.score);
    if (score === cur.score && parsed.flag === cur.flag) {
      setDraft((x) => { const n = { ...x }; delete n[k]; return n; });
      setState((s) => { const n = { ...s }; delete n[k]; return n; });
      return;
    }
    setState((s) => ({ ...s, [k]: "saving" }));
    try {
      const res = await fetch("/api/grades", {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ assignmentId: a.id, studentId: r.id, score: parsed.score, flag: parsed.flag, comment: cur.comment }),
      });
      if (!res.ok) throw new Error(String(res.status));
      const { grade } = await res.json();
      setRows((all) => all.map((x) => x.id !== r.id ? x : {
        ...x, cells: { ...x.cells, [a.id]: { ...cur, score: grade ? grade.score : null, flag: grade ? grade.flag : null, comment: grade ? grade.comment : "" } },
      }));
      setDraft((x) => { const n = { ...x }; delete n[k]; return n; });
      setState((s) => { const n = { ...s }; delete n[k]; return n; });
    } catch {
      setState((s) => ({ ...s, [k]: "error" }));
    }
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>, ri: number, ai: number) => {
    // Plain arrows only: Alt/Cmd + ← is the browser's Back, Shift + ← selects.
    if (!e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      const el = e.currentTarget;
      const to = sideStep(e.key, { start: el.selectionStart ?? 0, end: el.selectionEnd ?? 0, length: el.value.length }, ai, assignments.length);
      if (to !== null) { e.preventDefault(); focusCell(ri, to); return; }
    }
    if (e.key === "Enter" || e.key === "ArrowDown") {
      e.preventDefault();
      const to = step(ri, e.key === "Enter" && e.shiftKey ? -1 : 1);
      // Moving saves through blur; on the last row there is nowhere to move.
      if (to === ri) commit(ri, ai); else focusCell(to, ai);
    }
    else if (e.key === "ArrowUp") { e.preventDefault(); focusCell(step(ri, -1), ai); }
    else if (e.key === "Escape") {
      const k = key(rows[ri].id, assignments[ai].id);
      setDraft((x) => { const n = { ...x }; delete n[k]; return n; });
      setState((s) => { const n = { ...s }; delete n[k]; return n; });
    }
  };

  const copy = async () => {
    const text = rows.map((r) => {
      const t = factsOf(r);
      return [r.factsName, t.whole ?? "", t.letter].join("\t");
    }).join("\n");
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* not allowed */ }
  };

  const weightsTotal = categories.reduce((n, c) => n + c.weight, 0);

  return (
    <div className="gb">
      <div className="gb-bar">
        <nav className="seg" aria-label={d.gbShow}>
          {(["all", "missing", "toGrade"] as Show[]).map((k) => (
            <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}>
              {k === "all" ? d.gbAll : k === "missing" ? `${d.gbMissingWork} (${counts.missing})` : `${d.gbHasToGrade} (${counts.toGrade})`}
            </button>
          ))}
        </nav>
      </div>
      {hidden.length > 0 && (
        <div className="gb-release" role="region" aria-label={d.gbReleaseRegion}>
          <span className="grow"><b>{(hidden.length === 1 ? d.gbHiddenOne : d.gbHiddenMany).replace("{n}", String(hidden.length))}</b> <span className="muted">{d.gbHiddenWhy}</span></span>
          <button type="button" className="btn btn-primary" onClick={releaseAll} disabled={hidden.some((a) => releasing[a.id])}>{hidden.length === 1 ? d.gbReleaseOne : d.gbReleaseAll.replace("{n}", String(hidden.length))}</button>
        </div>
      )}
      {releaseBad && <p className="notice notice-bad" role="alert" style={{ margin: 0, width: "100%" }}>{d.gbReleaseFailed}</p>}
      <section className="card gb-main" aria-label={d.gradebook}>
        <div className="row" style={{ padding: "4px 4px 10px" }}>
          <p className="label">{rows.length} {d.students}</p>
          <span className="muted" style={{ fontSize: 13 }}>{d.classAverage} {average === null ? "—" : `${wholePercent(average)}%`}</span>
          {weighted && (
            <span className="row" style={{ gap: 6 }}>
              {categories.map((c) => <span key={c.id} className="chip">{c.name} {c.weight}%{c.dropLowest ? ` · ${d.dropLowestShort} ${c.dropLowest}` : ""}</span>)}
              {weightsTotal !== 100 && <span className="muted" style={{ fontSize: 12 }}>{d.weightsScaled}</span>}
            </span>
          )}
          <span className="spacer" style={{ flex: 1 }} />
          <span className="muted" style={{ fontSize: 12 }}>M = {d.missing} · EX = {d.exempt} · 18 L = {d.late}{categories.some((c) => c.dropLowest) ? <> · <s>18</s> = {d.droppedGrade}</> : null}{Object.values(lateRules).some(Boolean) ? <> · → 16 = {d.countsAs} {d.lateLegend}</> : null}</span>
        </div>
        <div className="gb-scroll">
          <table ref={grid} className="gb-table">
            <thead>
              <tr>
                <th scope="col" className="gb-name">{d.student}</th>
                {assignments.map((a) => (
                  <th scope="col" key={a.id}>
                    {a.categoryId && <span className="cat">{catName.get(a.categoryId)}</span>}
                    <Link href={`/assignments/${a.id}/grade`} title={a.title}>{a.title}</Link>
                    <span className="gb-pts">/{a.points}{!a.published ? ` · ${d.draft}` : ""}</span>
                    {a.published && a.version !== undefined && (
                      <button type="button" className={`gb-rel${released[a.id]?.on ? " is-on" : ""}`} aria-pressed={!!released[a.id]?.on} disabled={!!releasing[a.id]}
                        aria-label={`${released[a.id]?.on ? d.gbReleased : d.gbHidden}: ${a.title}. ${released[a.id]?.on ? d.gbHideHint : d.gbReleaseHint}`}
                        onClick={() => { setReleaseBad(false); setRelease(a, !released[a.id]?.on); }}>
                        {released[a.id]?.on ? d.gbReleased : d.gbHiddenRelease}
                      </button>
                    )}
                  </th>
                ))}
                <th scope="col" className="gb-total">{periodLabel}</th>
                <th scope="col" className="gb-total">{d.grade}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, ri) => {
                const t = totalBy.get(r.id)!;
                const low = t.whole !== null && t.whole < 70;
                return (
                  <tr key={r.id} className={low ? "gb-low" : undefined} hidden={!visible[ri]}>
                    <th scope="row" className="gb-name">{r.name}<span className="gb-name-grade">{t.whole === null ? "—" : `${t.letter} · ${t.whole}%`}{showSaved && r.final?.bySchool ? ` · ${d.clBySchool}` : ""}</span></th>
                    {assignments.map((a, ai) => {
                      const c = r.cells[a.id];
                      const k = key(r.id, a.id);
                      const shown = draft[k] ?? cellText({ score: c.score, flag: c.flag });
                      const dropped = t.dropped.has(a.id);
                      const p = penalties.get(k) ?? null;
                      const after = p && c.score !== null && draft[k] === undefined ? finalScore(c.score, p) : null;
                      const lateText = p && after !== null ? `${c.score} − ${p.percent}% (${d.late}) → ${after}` : "";
                      const cls = ["gb-cell",
                        c.flag === "missing" && c.score === null ? "is-missing" : "",
                        c.flag === "exempt" ? "is-exempt" : "",
                        (c.flag === "late" || c.late) ? "is-late" : "",
                        dropped ? "is-dropped" : "", locked.has(a.id) ? "is-locked" : "",
                        state[k] === "error" ? "is-error" : "", state[k] === "saving" ? "is-saving" : ""].join(" ");
                      return (
                        <td key={a.id} className={after !== null && p!.points > 0 ? "gb-has-after" : undefined}>
                          <input className={cls} value={shown} data-r={ri} data-a={ai} inputMode="decimal" autoComplete="off" readOnly={locked.has(a.id)}
                            aria-label={`${r.name}, ${a.title}${dropped ? `, ${d.droppedGrade}` : ""}${lateText ? `, ${lateText}` : ""}`} aria-invalid={state[k] === "error" || undefined}
                            title={state[k] === "error" ? d.badScore : [dropped ? d.droppedGrade : "", lateText, c.comment].filter(Boolean).join(" · ") || undefined}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => setDraft((x) => ({ ...x, [k]: e.target.value }))}
                            onBlur={() => commit(ri, ai)}
                            onKeyDown={(e) => onKey(e, ri, ai)} />
                          {after !== null && p!.points > 0 && <span className="gb-after" aria-hidden="true">→ {after}</span>}
                        </td>
                      );
                    })}
                    <td className="gb-total">{t.whole === null ? "—" : `${t.whole}%`}</td>
                    <td className="gb-total">{t.letter || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {assignments.length === 0 && <p className="empty" style={{ padding: "0 8px" }}>{d.noAssignmentsStudent}</p>}
      </section>

      <aside className="gb-side">
        <div className="card">
          <p className="label">{d.gbScale}</p>
          <p className="muted" style={{ fontSize: 13, margin: "4px 0 8px" }}>{(props.bandPicked ? d.gbScalePicked : d.gbScaleBy).replace("{band}", props.bandName)}</p>
          <div className="gb-scale">
            {scale.map((s, i) => (
              <span key={s.letter}><b>{s.letter}</b> <span className="muted">{i === 0 ? `${s.min}+` : `${s.min}–${scale[i - 1].min - 1}`}</span></span>
            ))}
          </div>
        </div>
        <div className="card">
          <p className="label">{d.factsTitle}</p>
          <p className="muted" style={{ fontSize: 13, margin: "6px 0 0" }}>{d.factsHint}</p>
          {props.closed === "reopened" && <p style={{ fontSize: 13, margin: "6px 0 0" }}>{d.clFactsSaved}</p>}
          {rows.some((r) => r.guessed) && (
            <p className="muted" style={{ fontSize: 13, margin: "6px 0 0" }}>
              {d.factsGuessed.replace("{n}", String(rows.filter((r) => r.guessed).length))}
            </p>
          )}
          <ol className="facts">
            {rows.map((r) => {
              const t = factsOf(r);
              return (
                <li key={r.id} style={{ flexWrap: "wrap" }}>
                  <label>
                    <input type="checkbox" checked={!!ticked[r.id]} onChange={(e) => tick(r.id, e.target.checked)} />
                    <span className={ticked[r.id] ? "facts-done" : undefined}>{r.factsName}</span>
                    {r.guessed && <span className="chip" title={d.factsGuessMarkLong} aria-label={d.factsGuessMarkLong} style={{ marginLeft: 6 }}>{d.factsGuessMark}</span>}
                  </label>
                  <b>{t.whole === null ? "—" : `${t.whole} · ${t.letter}${t.gpa === null ? "" : ` · ${d.gpaShort.replace("{n}", gpaText(t.gpa))}`}`}</b>
                  {props.closed && r.final?.sinceExport && <span className="chip chip-late chip-wrap" title={d.clChangedSinceHint}>{d.clChangedSince}</span>}
                </li>
              );
            })}
          </ol>
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn btn-primary" onClick={copy}>{copied ? d.copied : d.copyGrades}</button>
            <a className="btn" href={`/api/courses/${courseId}/facts?period=${periodKey}`} download>{d.downloadFile}</a>
          </div>
          <p className="muted" style={{ fontSize: 12, margin: "10px 0 0" }}>{(props.bandPicked ? d.scaleNotePicked : d.scaleNote).replace("{band}", props.bandName)}</p>
        </div>

        <div className="card">
          <p className="label">{d.beforePost}</p>
          <ul className="checks">
            {missing.length > 0 && <li className="check-bad"><b>{missing.length} {d.missingCount}.</b> {missing.slice(0, 3).join("; ")}{missing.length > 3 ? "…" : ""}</li>}
            {ungraded > 0 && <li className="check-warn">{ungraded} {d.ungradedCount}</li>}
            {below70 > 0 && <li className="check-warn">{below70} {d.below70}</li>}
            {props.noDueDate > 0 && <li className="check-warn">{props.noDueDate} {d.noDueCount}</li>}
            {props.uncategorized > 0 && <li className="check-warn">{props.uncategorized} {d.uncategorizedCount}</li>}
            {penalized > 0 && <li className="check-warn">{penalized} {d.latePenaltiesTaken}</li>}
            {missing.length === 0 && ungraded === 0 && <li className="check-good">{d.allGraded}</li>}
          </ul>
        </div>
      </aside>
    </div>
  );
}
