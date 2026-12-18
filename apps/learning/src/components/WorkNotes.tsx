"use client";

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import type { Dict } from "@/lib/i18n";
import type { WorkComment } from "@/lib/work-comments";
import { makeAnchor, placeAll, trimSpan } from "@/lib/work-anchor";
import CommentBank from "./CommentBank";
import { Marked, NoteList, type PlacedNote } from "./WorkText";
import type { NoteDraft, NoteError } from "./useWorkNotes";

type Span = { start: number; end: number };
export type WorkNotesHandle = { open: () => void };

/** The words chosen with the mouse or a finger, as places in the text (the numbers and part labels drawn in it don't count). */
function chosen(box: HTMLElement | null): Span | null {
  const sel = document.getSelection();
  if (!box || !sel?.rangeCount || sel.isCollapsed || !box.contains(sel.anchorNode)) return null;
  const range = sel.getRangeAt(0);
  let start = -1, end = -1;
  for (const el of box.querySelectorAll<HTMLElement>("[data-c]")) {
    const t = el.firstChild;
    if (!t || !range.intersectsNode(t)) continue;
    const at = Number(el.dataset.c);
    const a = t === range.startContainer ? range.startOffset : 0, b = t === range.endContainer ? range.endOffset : (t.textContent ?? "").length;
    if (a >= b) continue;
    if (start < 0) start = at + a;
    end = at + b;
  }
  return start < 0 ? null : { start, end };
}

/**
 * Comments on part of a student's written work, on the grading screen: choose
 * words, press Comment (or W), type, Enter. Without a mouse, W puts the work
 * in a box where Shift and the arrow keys choose the words. What is typed
 * belongs to the student and lives in useWorkNotes, not here.
 */
export default function WorkNotes({ ref, courseId, text, comments, draft, error, busy, onDraft, onSave, onRemove, onDone, children, d }: {
  ref?: Ref<WorkNotesHandle>; courseId: string; text: string; comments: WorkComment[];
  draft: NoteDraft | null; error: NoteError | null; busy: boolean;
  onDraft: (draft: NoteDraft | null) => void; onSave: () => Promise<boolean>; onRemove: (id: string) => Promise<boolean>;
  /** The comment is done: the keys go back to the grade. */
  onDone: () => void;
  /** Draws the work; `mark` draws a stretch of it with its comments. */
  children: (mark: (text: string, from: number) => ReactNode) => ReactNode; d: Dict;
}) {
  const placed = useMemo(() => placeAll(text, comments), [text, comments]);
  const [span, setSpan] = useState<Span | null>(null);
  const [byKeys, setByKeys] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [bad, setBad] = useState("");
  const [bank, setBank] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const keysBox = useRef<HTMLTextAreaElement>(null);
  const words = useRef<HTMLTextAreaElement>(null);
  const toWords = useRef(false);

  useEffect(() => {
    let wait: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(wait);
      const got = chosen(box.current);
      // A tap on the Comment button lets go of the words first on some screens: they stay a moment.
      if (got) setSpan(got); else wait = setTimeout(() => setSpan(null), 400);
    };
    document.addEventListener("selectionchange", look);
    return () => { clearTimeout(wait); document.removeEventListener("selectionchange", look); };
  }, []);

  // The box for choosing words by keyboard shows a caret (a read-only one would not) and takes no typing.
  useEffect(() => {
    const el = keysBox.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(0, 0);
    const no = (e: Event) => e.preventDefault();
    el.addEventListener("beforeinput", no);
    return () => el.removeEventListener("beforeinput", no);
  }, [byKeys]);

  // Only a comment opened just now takes the keys, never one waiting from an earlier visit to this student.
  useEffect(() => {
    if (!draft || !toWords.current) return;
    toWords.current = false;
    words.current?.focus();
    words.current?.setSelectionRange(draft.body.length, draft.body.length);
  }, [draft]);

  const write = (s: Span | null) => {
    setBad("");
    if (draft) { words.current?.focus(); return; }
    const at = s && makeAnchor(text, s.start, s.end);
    if (!at) { setBad(s && trimSpan(text, s.start, s.end) ? d.wcQuote : d.wcNone); return; }
    toWords.current = true;
    onDraft({ start: at.start, end: at.end, quote: at.quote, body: "", was: "" });
  };
  const back = () => { if (byKeys) keysBox.current?.focus(); else onDone(); };
  const save = async () => { if (draft?.body.trim() && await onSave()) { setBank(false); back(); } };
  const cancel = () => { onDraft(null); setBank(false); back(); };
  useImperativeHandle(ref, () => ({
    open: () => {
      const now = chosen(box.current);
      if (draft || now) write(now); else if (byKeys) keysBox.current?.focus(); else setByKeys(true);
    },
  }));

  const show = (id: string, where: "list" | "work") => {
    setCurrent(id);
    const el = document.getElementById(where === "list" ? `wc-${id}` : `wc-at-${id}`);
    el?.scrollIntoView({ block: "nearest" });
    el?.focus({ preventScroll: true });
  };
  const remove = async (p: PlacedNote) => {
    if (!confirm(d.wcDeleteConfirm)) return;
    setBad("");
    if (draft?.id === p.id) onDraft(null);
    if (await onRemove(p.id)) onDone(); else setBad(d.wcFailed);
  };
  const why = error && { changed: d.wcChanged, quote: d.wcQuote, long: d.wcLong, full: d.wcFull, failed: d.wcFailed }[error];

  return (
    <div className="wc">
      {byKeys
        ? <textarea ref={keysBox} className="field wc-keys" value={text} onChange={() => {}} inputMode="none" spellCheck={false} aria-readonly="true" aria-label={d.wcKeysLabel}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                e.preventDefault();
                if (!e.repeat) write({ start: e.currentTarget.selectionStart, end: e.currentTarget.selectionEnd });
              }
              if (e.key === "Escape") { e.preventDefault(); setByKeys(false); onDone(); }
            }} />
        : <div ref={box}>{children((t, from) => <Marked text={t} from={from} placed={placed} current={current} onOpen={(id) => show(id, "list")} d={d} />)}</div>}
      {byKeys && <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>{d.wcKeysHint}</p>}
      {!draft && (
        <div className={`row wc-bar${span && !byKeys ? " is-on" : ""}`}>
          {span && !byKeys
            // Pressing it must not let go of the words.
            ? <button type="button" className="btn btn-primary" onMouseDown={(e) => e.preventDefault()} onClick={() => write(span)}>{d.wcAdd}</button>
            : (
              <>
                {!byKeys && <span className="muted grow" style={{ fontSize: 13 }}>{d.wcHow}</span>}
                <button type="button" className="btn btn-sm" onClick={() => { setBad(""); setByKeys(!byKeys); }}>{byKeys ? d.wcKeysDone : d.wcKeys}</button>
              </>
            )}
        </div>
      )}
      {draft && (
        <div className="wc-write" role="group" aria-label={draft.id ? d.wcEdit : d.wcAdd}>
          <label htmlFor="wc-words"><span className="label">{d.wcOn}</span> <q className="wc-quote">{draft.quote}</q></label>
          <textarea ref={words} id="wc-words" className="field" rows={3} maxLength={2000} value={draft.body} readOnly={busy} aria-describedby="wc-hint"
            onChange={(e) => onDraft({ ...draft, body: e.target.value })}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!e.repeat) void save(); }
              if (e.key === "Escape" && (!draft.body.trim() || draft.body === draft.was)) { e.preventDefault(); cancel(); }
            }} />
          <p id="wc-hint" className="muted" style={{ margin: 0, fontSize: 13 }}>{d.wcHint}</p>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn btn-primary" disabled={busy || !draft.body.trim()} onClick={() => void save()}>{d.wcSave}</button>
            <button type="button" className="btn" disabled={busy} onClick={cancel}>{d.cancel}</button>
          </div>
          <CommentBank courseId={courseId} open={bank} onOpen={setBank} text={draft.body} d={d}
            onUse={(body) => {
              const now = draft.body.trimEnd(), next = now ? `${now}\n${body}` : body;
              if (next.length > 2000) return false;
              onDraft({ ...draft, body: next });
              return true;
            }}
            onDone={() => words.current?.focus()} />
        </div>
      )}
      {(why || bad) && <p className="notice notice-bad" role="alert" style={{ margin: "8px 0 0" }}>{why || bad}</p>}
      {placed.length > 0 && (
        <section aria-labelledby="wc-title" style={{ marginTop: 12 }}>
          <h3 id="wc-title" className="label" style={{ margin: 0 }}>{d.wcTitle} ({placed.length})</h3>
          <p className="muted" style={{ margin: "2px 0 0", fontSize: 13 }}>{d.wcShown}</p>
          <NoteList placed={placed} current={current} d={d} actions={(p) => (
            <div className="row wc-do">
              {p.at && <button type="button" className="link-btn" onClick={() => { setByKeys(false); requestAnimationFrame(() => show(p.id, "work")); }}>{d.wcFind}</button>}
              <button type="button" className="link-btn" disabled={!!draft} aria-label={`${d.wcEdit} ${p.n}`}
                onClick={() => { toWords.current = true; onDraft({ id: p.id, start: p.start, end: p.end, quote: p.quote, body: p.body, was: p.body }); }}>{d.wcEdit}</button>
              <button type="button" className="link-btn" aria-label={`${d.wcDelete} ${p.n}`} onClick={() => void remove(p)}>{d.wcDelete}</button>
            </div>
          )} />
        </section>
      )}
    </div>
  );
}
