"use client";

import { useRef, useState } from "react";
import type { WorkComment } from "@/lib/work-comments";
import type { Pin } from "@/lib/work-pins";

/** A comment being written or changed, on some words or (pin) a point on a file. `was` = its words as saved ("" for a new one). */
export type NoteDraft = { id?: string; start: number; end: number; quote: string; pin?: Pin | null; body: string; was: string };
export type NoteError = "changed" | "quote" | "long" | "full" | "failed";

const changed = (n: NoteDraft | undefined) => !!n?.body.trim() && n.body !== n.was;

/**
 * The comments on everybody's work, and what the teacher is typing, by
 * student. Like the rest of the grading screen, nothing typed is lost: a
 * comment left open is saved when the teacher moves on, and one that can't
 * be saved stays with its student (useWorkNotes, beside DeskStore because a
 * comment is not part of the grade and may be written after a period closes).
 */
export function useWorkNotes(assignmentId: string, initial: WorkComment[]) {
  const [comments, setComments] = useState(initial);
  const [drafts, setDrafts] = useState<Record<string, NoteDraft>>({});
  const [errors, setErrors] = useState<Record<string, NoteError>>({});
  const [busy, setBusy] = useState<string[]>([]);
  // What is typed as of the last key, for the saves that run between draws.
  const typed = useRef(drafts);
  const sending = useRef(new Map<string, Promise<boolean>>());

  const without = <T,>(all: Record<string, T>, id: string) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== id)) as Record<string, T>;
  const setDraft = (studentId: string, draft: NoteDraft | null) => {
    typed.current = draft ? { ...typed.current, [studentId]: draft } : without(typed.current, studentId);
    setDrafts(typed.current);
    setErrors((e) => without(e, studentId));
  };
  const send = async (method: "POST" | "PUT", body: unknown) => {
    // keepalive: a comment saved on the way out still arrives.
    const res = await fetch(`/api/assignments/${assignmentId}/work-comments`, { method, keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const out = res ? await res.json().catch(() => ({})) : {};
    return { ok: !!res?.ok, comment: out.comment as WorkComment | null, error: (["changed", "quote", "long", "full"] as const).find((x) => x === out.error) ?? ("failed" as const) };
  };

  /** Saves what is typed for this student; true when nothing is left to save. */
  const save = (studentId: string): Promise<boolean> => {
    const on = sending.current.get(studentId);
    if (on) return on;
    const n = typed.current[studentId];
    if (!changed(n)) { if (n) setDraft(studentId, null); return Promise.resolve(true); }
    const run = (async () => {
      setBusy((b) => [...b, studentId]);
      const { ok, comment, error } = n.id
        ? await send("PUT", { id: n.id, body: n.body })
        : await send("POST", n.pin ? { studentId, pin: n.pin, body: n.body } : { studentId, start: n.start, end: n.end, quote: n.quote, body: n.body });
      sending.current.delete(studentId);
      setBusy((b) => b.filter((x) => x !== studentId));
      if (!ok || !comment) { setErrors((e) => ({ ...e, [studentId]: error })); return false; }
      setComments((all) => [...all.filter((c) => c.id !== comment.id), comment]);
      setDraft(studentId, null);
      return true;
    })();
    sending.current.set(studentId, run);
    return run;
  };
  /** Opens a comment. One still open on this student's work is saved first; if it can't be, it stays and nothing opens. */
  const open = async (studentId: string, draft: NoteDraft) => {
    if (!changed(typed.current[studentId]) || await save(studentId)) setDraft(studentId, draft);
  };
  const remove = async (id: string): Promise<boolean> => {
    const { ok } = await send("PUT", { id, remove: true });
    if (ok) setComments((all) => all.filter((c) => c.id !== id));
    return ok;
  };
  return {
    comments, drafts, errors, busy, setDraft, open, save, remove,
    unsaved: () => Object.values(typed.current).some(changed),
    /** Saves everyone's (but the open student's, when given). */
    leave: async (except?: string) => (await Promise.all(Object.keys(typed.current).filter((id) => id !== except).map(save))).every(Boolean),
  };
}
