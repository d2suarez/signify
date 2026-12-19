"use client";

import { useEffect, type ReactNode, type RefObject } from "react";
import type { Dict } from "@/lib/i18n";
import CommentBank from "./CommentBank";
import type { NoteDraft, NoteError } from "./useWorkNotes";

/** Why a comment wasn't saved, in words. */
export const noteWhy = (error: NoteError | null, d: Dict) =>
  error && { changed: d.wcChanged, quote: d.wcQuote, long: d.wcLong, full: d.wcFull, failed: d.wcFailed }[error];

/**
 * Where a comment on the work is typed: under the writing (WorkNotes) or
 * under a photo or PDF page (DeskFiles). Enter saves; saved comments inside.
 */
export default function NoteBox({ courseId, draft, about, busy, words, take, bank, onBank, onDraft, onSave, onCancel, d }: {
  courseId: string; draft: NoteDraft; about: ReactNode; busy: boolean;
  words: RefObject<HTMLTextAreaElement | null>;
  /** Set when a comment was opened just now: only that one takes the keys, never one waiting from an earlier visit. */
  take: RefObject<boolean>;
  bank: boolean; onBank: (open: boolean) => void;
  onDraft: (draft: NoteDraft) => void; onSave: () => void; onCancel: () => void; d: Dict;
}) {
  useEffect(() => {
    if (!take.current) return;
    take.current = false;
    words.current?.focus();
    words.current?.setSelectionRange(draft.body.length, draft.body.length);
  }, [draft, take, words]);

  return (
    <div className="wc-write" role="group" aria-label={draft.id ? d.wcEdit : d.wcAddAny}>
      <label htmlFor="wc-words"><span className="label">{d.wcOn}</span> {about}</label>
      <textarea ref={words} id="wc-words" className="field" rows={3} maxLength={2000} value={draft.body} readOnly={busy} aria-describedby="wc-hint"
        onChange={(e) => onDraft({ ...draft, body: e.target.value })}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!e.repeat) onSave(); }
          if (e.key === "Escape" && (!draft.body.trim() || draft.body === draft.was)) { e.preventDefault(); onCancel(); }
        }} />
      <p id="wc-hint" className="muted" style={{ margin: 0, fontSize: 13 }}>{d.wcHint}</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-primary" disabled={busy || !draft.body.trim()} onClick={onSave}>{d.wcSave}</button>
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>{d.cancel}</button>
      </div>
      <CommentBank courseId={courseId} open={bank} onOpen={onBank} text={draft.body} d={d}
        onUse={(body) => {
          const now = draft.body.trimEnd(), next = now ? `${now}\n${body}` : body;
          if (next.length > 2000) return false;
          onDraft({ ...draft, body: next });
          return true;
        }}
        onDone={() => words.current?.focus()} />
    </div>
  );
}
