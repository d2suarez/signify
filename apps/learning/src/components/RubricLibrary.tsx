"use client";

import { useEffect, useRef, useState } from "react";
import type { Dict } from "@/lib/i18n";
import type { Rubric } from "@/lib/rubric";
import type { SavedRubric } from "@/lib/rubric-library";

/**
 * The teacher's saved rubrics, beside the rubric editor. With no rubric on
 * the assignment yet: choose a saved one (the assignment gets its own copy).
 * With one: save it for next time. It sits outside the part of the form a
 * closed grading period locks, because saving a rubric changes no grade.
 */
export default function RubricLibrary({ courseId, rubric, title, closed = false, onUse, d }: {
  courseId: string; rubric: Rubric | null; title: string; closed?: boolean;
  onUse: (r: Rubric) => void; d: Dict;
}) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<SavedRubric[] | null>(null);
  const [find, setFind] = useState("");
  const [name, setName] = useState("");
  const [share, setShare] = useState(false);
  const [exists, setExists] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [bad, setBad] = useState("");
  const nameRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const url = `/api/courses/${courseId}/rubrics`;
  const has = !!rubric;

  const load = async () => {
    const res = await fetch(url, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) { setBad(d.rlFailed); return; }
    setList((await res.json()).rubrics);
  };
  const toggle = () => {
    setBad(""); setSaid(""); setExists(false);
    if (open) { setOpen(false); return; }
    setOpen(true);
    if (has) setName(title.trim()); else { setList(null); load(); }
  };
  // Going from "no rubric" to "a rubric" (or back) starts over.
  useEffect(() => { setOpen(false); if (!has) setSaid(""); }, [has]);
  useEffect(() => { if (open && has) { nameRef.current?.focus(); nameRef.current?.select(); } }, [open, has]);

  const use = async (r: SavedRubric) => {
    setBusy(true); setBad("");
    const res = await fetch(`${url}/${r.id}`, { cache: "no-store" }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { setBad(d.rlFailed); return; }
    const got: { rubric: Rubric; dropped: string[] } = await res.json();
    // Closed first: with a rubric in place the open panel would be "save", and take the focus.
    setOpen(false);
    onUse(got.rubric);
    setSaid(`${d.rlUsed.replace("{name}", r.title)}${got.dropped.length ? ` ${d.rlDropped.replace("{codes}", got.dropped.join(", "))}` : ""}`);
    toggleRef.current?.focus();
  };
  const change = async (r: SavedRubric, patch: { shared?: boolean; archived?: boolean }) => {
    if (patch.archived && !confirm(d.rlDeleteConfirm.replace("{name}", r.title))) return;
    setBad("");
    const res = await fetch(`${url}/${r.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(patch) }).catch(() => null);
    if (!res?.ok) { setBad(d.rlFailed); return; }
    setList((all) => (all ?? []).filter((x) => !(patch.archived && x.id === r.id)).map((x) => (x.id === r.id ? { ...x, ...patch } : x)));
    if (patch.archived) toggleRef.current?.focus();
  };
  const save = async (same?: "replace" | "both") => {
    if (!name.trim()) { setBad(d.rlNeedsName); nameRef.current?.focus(); return; }
    setBusy(true); setBad("");
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ title: name, rubric, shared: share, same }) }).catch(() => null);
    const out = res ? await res.json().catch(() => ({})) : {};
    setBusy(false);
    if (!res?.ok) {
      if (out.error === "exists") { setExists(true); return; }
      setBad(out.error === "full" ? d.rlFull : d.rlFailed);
      return;
    }
    setExists(false); setOpen(false);
    setSaid(d.rlSaved.replace("{name}", out.saved.title));
    toggleRef.current?.focus();
  };

  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = (list ?? []).filter((r) => words.every((w) => `${r.title} ${r.ownerName} ${r.outline.join(" ")}`.toLowerCase().includes(w)));
  // A closed grading period keeps its rubric: one can be saved from here, not put here.
  if (closed && !has) return null;

  return (
    <section className="card stack rubric-library" style={{ gap: 10 }} aria-label={d.rlTitle}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <p className="label grow">{d.rlTitle}</p>
        <button type="button" ref={toggleRef} className="btn" aria-expanded={open} onClick={toggle}>{has ? d.rlSave : d.rlChoose}</button>
      </div>
      <p className="muted" role="status" style={{ margin: 0, fontSize: 14 }} hidden={!said}>{said}</p>
      {open && has && (
        <div className="stack" style={{ gap: 10 }}>
          <div className="fieldset" style={{ marginTop: 0 }}>
            <label htmlFor="rl-name">{d.rlName}</label>
            <input id="rl-name" ref={nameRef} className="field" value={name} maxLength={120} autoComplete="off"
              onChange={(e) => { setName(e.target.value); setExists(false); }}
              // Enter saves the rubric here, never the assignment's form around it.
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (!exists) save(); } }} />
          </div>
          {exists ? (
            <div className="notice stack" role="alert" style={{ gap: 8 }}>
              <p style={{ margin: 0 }}>{d.rlExists.replace("{name}", name.trim())}</p>
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="btn" disabled={busy} onClick={() => save("replace")}>{d.rlReplace}</button>
                <button type="button" className="btn" disabled={busy} onClick={() => save("both")}>{d.rlKeepBoth}</button>
              </div>
            </div>
          ) : (
            <>
              <label className="check" style={{ whiteSpace: "normal" }}>
                <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} /> {d.rlShare}
              </label>
              <div><button type="button" className="btn btn-primary" disabled={busy} onClick={() => save()}>{d.save}</button></div>
            </>
          )}
        </div>
      )}
      {open && !has && (list === null ? (bad ? null : <p className="muted" style={{ margin: 0 }}>{d.loading}</p>)
        : list.length === 0 ? <p className="empty" style={{ margin: 0 }}>{d.rlNone}</p> : (
          <>
            {list.length > 8 && <input type="search" className="field" value={find} onChange={(e) => setFind(e.target.value)} placeholder={d.rlFind} aria-label={d.rlFind}
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />}
            <ul className="list">
              {shown.map((r) => (
                <li key={r.id}>
                  <div className="grow">
                    <b>{r.title}</b>
                    <span className="muted" style={{ display: "block", fontSize: 13 }}>
                      {(r.kind === "parts" ? d.rlParts : d.rlRows).replace("{n}", String(r.rows))} · {r.points} {d.pts}
                      {r.mine ? (r.shared ? ` · ${d.rlSharedByYou}` : "") : ` · ${d.rlFrom.replace("{name}", r.ownerName || "—")}`}
                    </span>
                    {r.outline.length > 0 && <span className="muted" style={{ display: "block", fontSize: 13 }}>{r.outline.slice(0, 4).join(", ")}{r.outline.length > 4 ? "…" : ""}</span>}
                  </div>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => use(r)} aria-label={`${d.rlUse}: ${r.title}`}>{d.rlUse}</button>
                  {r.mine && (
                    <>
                      <button type="button" className="btn" onClick={() => change(r, { shared: !r.shared })}
                        aria-label={`${r.shared ? d.rlUnshare : d.rlShareShort}: ${r.title}`}>{r.shared ? d.rlUnshare : d.rlShareShort}</button>
                      <button type="button" className="btn" onClick={() => change(r, { archived: true })} aria-label={`${d.delete}: ${r.title}`}>{d.delete}</button>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {shown.length === 0 && <p className="empty" style={{ margin: 0 }}>{d.rlNoMatch}</p>}
          </>
        ))}
      {bad && <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{bad}</p>}
    </section>
  );
}
