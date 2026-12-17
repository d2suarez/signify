"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Dict } from "@/lib/i18n";
import type { SavedComment } from "@/lib/comment-bank";

const SHOWN = 8;

/**
 * The teacher's saved comments, under a comment box on the grading screen.
 * Type a few letters and press Enter to put the first match in; one button
 * keeps what is in the box now. It sits inside the grading form, so it is
 * not a form itself and its Enter never saves the grade.
 */
export default function CommentBank({ courseId, open, onOpen, text, onUse, onDone, d }: {
  courseId: string; open: boolean; onOpen: (open: boolean) => void;
  /** What is in the comment box now, to keep. */
  text: string;
  /** Puts a saved comment in the box; false when it doesn't fit. */
  onUse: (body: string) => boolean;
  /** Back to the comment box. */
  onDone: () => void; d: Dict;
}) {
  const [list, setList] = useState<SavedComment[] | null>(null);
  const [find, setFind] = useState("");
  // The words just kept: "Saved" shows only while they are still in the box.
  const [said, setSaid] = useState("");
  const [bad, setBad] = useState("");
  const findRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const url = `/api/courses/${courseId}/comments`;
  const send = async (method: "POST" | "PUT", body: unknown) => {
    const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    return { ok: !!res?.ok, out: res ? await res.json().catch(() => ({})) : {} };
  };

  // Asked for once, the first time it opens.
  useEffect(() => {
    if (!open) return;
    findRef.current?.focus();
    if (list) return;
    let gone = false;
    fetch(url, { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject())).then((o) => { if (!gone) setList(o.comments); })
      .catch(() => { if (!gone) setBad(d.cbFailed); });
    return () => { gone = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const found = (list ?? []).filter((c) => words.every((w) => c.body.toLowerCase().includes(w)));
  const use = (c: SavedComment | undefined) => {
    if (!c) return;
    setSaid(""); setBad("");
    if (!onUse(c.body)) { setBad(d.cbNoRoom); return; }
    setList((all) => [c, ...(all ?? []).filter((x) => x.id !== c.id)]);
    void send("PUT", { id: c.id, action: "used" });
    setFind("");
    onOpen(false);
    onDone();
  };
  const keep = async () => {
    setSaid(""); setBad("");
    const { ok, out } = await send("POST", { body: text });
    if (!ok) { setBad(out.error === "long" ? d.cbLong : out.error === "full" ? d.cbFull : d.cbFailed); return; }
    setList((all) => (all ? [out.saved, ...all.filter((x) => x.id !== out.saved.id)] : all));
    setSaid(text);
  };
  const remove = async (c: SavedComment) => {
    if (!confirm(d.cbDeleteConfirm)) return;
    setSaid(""); setBad("");
    const { ok } = await send("PUT", { id: c.id, action: "delete" });
    if (!ok) { setBad(d.cbFailed); return; }
    setList((all) => (all ?? []).filter((x) => x.id !== c.id));
    findRef.current?.focus();
  };

  return (
    <div className="bank">
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-sm" aria-expanded={open} aria-controls={id} onClick={() => { setSaid(""); setBad(""); onOpen(!open); }}>{d.cbTitle}</button>
        <button type="button" className="btn btn-sm" disabled={!text.trim()} onClick={keep}>{d.cbKeep}</button>
      </div>
      <div id={id} hidden={!open} className="bank-in">
        <label htmlFor={`${id}-find`} className="sr-only">{d.cbFind}</label>
        <input ref={findRef} id={`${id}-find`} className="field" value={find} placeholder={d.cbFind} autoComplete="off" onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) use(found[0]); }
            if (e.key === "Escape") { e.preventDefault(); onOpen(false); onDone(); }
          }} />
        {list && list.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.cbEmpty}</p>}
        {list && list.length > 0 && found.length === 0 && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.cbNone}</p>}
        <ul className="bank-list">
          {found.slice(0, SHOWN).map((c) => (
            <li key={c.id}>
              <button type="button" className="bank-use" onClick={() => use(c)}>{c.body}</button>
              <button type="button" className="icon-btn" aria-label={`${d.cbDelete}: ${c.body.slice(0, 60)}`} title={d.cbDelete} onClick={() => remove(c)}>✕</button>
            </li>
          ))}
        </ul>
        {found.length > SHOWN && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.cbMore.replace("{n}", String(found.length - SHOWN))}</p>}
      </div>
      <p role="status" className="muted bank-said">{said && said === text ? d.cbSaved : ""}</p>
      {bad && <p role="alert" className="notice notice-bad" style={{ margin: "6px 0 0" }}>{bad}</p>}
    </div>
  );
}
