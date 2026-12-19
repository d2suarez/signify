"use client";

import { useImperativeHandle, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode, type Ref } from "react";
import type { WorkFile } from "@/lib/hand-in-files";
import type { Dict } from "@/lib/i18n";
import type { WorkComment } from "@/lib/work-comments";
import { clampPin, pinWhere, placePins, takesPins, type PlacedPin, type PinPlace } from "@/lib/work-pins";
import NoteBox, { noteWhy } from "./NoteBox";
import PdfPages from "./PdfPages";
import { NoteList, PinBoard, pinStyle } from "./WorkText";
import type { NoteDraft, NoteError } from "./useWorkNotes";

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export type DeskFilesHandle = { open: () => void };
type Notes = {
  courseId: string; comments: WorkComment[]; first: number;
  draft: NoteDraft | null; error: NoteError | null; busy: boolean;
  onDraft: (draft: NoteDraft | null) => void;
  /** A comment to write or change; one still being typed is saved first. */
  onOpen: (draft: NoteDraft) => void;
  onSave: () => Promise<boolean>; onRemove: (id: string) => Promise<boolean>;
  /** The comment is done: the keys go back to the grade. */
  onDone: () => void;
};

/**
 * A student's handed-in files beside the grading panel (story 01 A7):
 * photos shown in order, PDFs page by page (PdfPages), Word / PowerPoint /
 * Excel to download. "Photos as one PDF" when there are two or more photos.
 * A click on a photo or page puts a comment there (migration 055); without
 * a mouse, "Comment on this photo" (or W) and the arrow keys do.
 * What is typed belongs to the student and lives in useWorkNotes.
 */
export default function DeskFiles({ ref, assignmentId, studentId, files, handed, notes, d }: {
  ref?: Ref<DeskFilesHandle>; assignmentId: string; studentId: string; files: WorkFile[]; handed: boolean; notes: Notes; d: Dict;
}) {
  const { draft, onOpen } = notes;
  const photos = files.filter((f) => f.kind === "image");
  const pins = placePins(files, notes.comments, notes.first);
  const gone = pins.filter((p) => !p.here);
  /** The pin being moved with the arrow keys. */
  const [placing, setPlacing] = useState<PinPlace | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [bad, setBad] = useState("");
  const [bank, setBank] = useState(false);
  const words = useRef<HTMLTextAreaElement>(null);
  const take = useRef(false);
  /** Placed by keyboard: when the comment is done the keys go back to that photo's button, else to the grade. */
  const from = useRef<string | null>(null);

  const start = (at: PinPlace) => {
    const f = files.find((x) => x.id === at.fileId)!;
    setBad("");
    setPlacing(null);
    setBank(false);
    take.current = true;
    onOpen({ start: 0, end: 0, quote: "", pin: { ...at, fileName: f.name }, body: "", was: "" });
  };
  const click = (e: MouseEvent<HTMLElement>, fileId: string, page: number | null) => {
    const r = e.currentTarget.getBoundingClientRect();
    from.current = null;
    start({ fileId, page, x: clampPin((e.clientX - r.left) / r.width), y: clampPin((e.clientY - r.top) / r.height) });
  };
  const buttonId = (fileId: string, page: number | null) => `pin-add-${fileId}-${page ?? 0}`;
  const back = () => { if (from.current) document.getElementById(from.current)?.focus(); else notes.onDone(); };
  const place = (fileId: string, page: number | null) => { from.current = buttonId(fileId, page); setPlacing({ fileId, page, x: 0.5, y: 0.5 }); };
  const move = (e: KeyboardEvent) => {
    const by = e.shiftKey ? 0.1 : 0.02;
    const [dx, dy] = { ArrowLeft: [-by, 0], ArrowRight: [by, 0], ArrowUp: [0, -by], ArrowDown: [0, by] }[e.key] ?? [0, 0];
    if (dx || dy) { e.preventDefault(); setPlacing((p) => p && { ...p, x: clampPin(p.x + dx), y: clampPin(p.y + dy) }); }
    if (e.key === "Escape") { e.preventDefault(); setPlacing(null); back(); }
  };
  useImperativeHandle(ref, () => ({
    open: () => {
      const f = files.find(takesPins);
      if (draft) words.current?.focus(); else if (f) { document.getElementById("desk-files-title")?.scrollIntoView(); place(f.id, f.kind === "pdf" ? 1 : null); }
    },
  }));

  const show = (id: string, where: "list" | "work") => {
    setCurrent(id);
    const el = document.getElementById(where === "list" ? `wc-${id}` : `wc-at-${id}`);
    el?.scrollIntoView({ block: "nearest" });
    el?.focus({ preventScroll: true });
  };
  const remove = async (p: PlacedPin<WorkComment>) => {
    if (!confirm(d.wcDeleteConfirm)) return;
    setBad("");
    if (draft?.id === p.id) notes.onDraft(null);
    if (await notes.onRemove(p.id)) notes.onDone(); else setBad(d.wcFailed);
  };
  const save = async () => { if (draft?.body.trim() && await notes.onSave()) { setBank(false); back(); } };
  const cancel = () => { notes.onDraft(null); setBank(false); back(); };
  const actions = (p: PlacedPin<WorkComment>) => (
    <div className="row wc-do">
      {p.here && <button type="button" className="link-btn" onClick={() => show(p.id, "work")}>{d.wcFind}</button>}
      <button type="button" className="link-btn" aria-label={`${d.wcEdit} ${p.n}`}
        onClick={() => { from.current = null; take.current = true; onOpen({ id: p.id, start: 0, end: 0, quote: "", pin: p.pin, body: p.body, was: p.body }); }}>{d.wcEdit}</button>
      <button type="button" className="link-btn" aria-label={`${d.wcDelete} ${p.n}`} onClick={() => void remove(p)}>{d.wcDelete}</button>
    </div>
  );
  const box = (about: string) => draft && (
    <NoteBox courseId={notes.courseId} draft={draft} about={<span className="wc-where">{about}</span>} busy={notes.busy} words={words} take={take}
      bank={bank} onBank={setBank} onDraft={notes.onDraft} onSave={() => void save()} onCancel={cancel} d={d} />
  );

  /** One photo or PDF page with its pins, the way to add one, what is being typed there, and its comments. */
  const board = (f: WorkFile, page: number | null, where: string, addWord: string, picture: ReactNode) => {
    const on = pins.filter((p) => p.pin.fileId === f.id && p.pin.page === page);
    const here = draft?.pin?.fileId === f.id && draft.pin.page === page ? draft : null;
    const at = placing?.fileId === f.id && placing.page === page ? placing : null;
    return (
      <>
        {/* The click is the mouse's shorter way: the button below does the same with the keyboard. */}
        <div className="pin-board is-open" onClick={(e) => click(e, f.id, page)}>
          <PinBoard pins={on} current={here?.id ?? current} onOpen={(id) => show(id, "list")} d={d}>{picture}</PinBoard>
          {here && !here.id && <span className="wc-n wc-pin is-current" style={pinStyle(here.pin!)} aria-hidden="true">+</span>}
          {at && (
            <button type="button" autoFocus className="wc-n wc-pin is-current" style={pinStyle(at)} aria-label={d.wcPinPlace.replace("{where}", () => where)}
              onKeyDown={move} onClick={(e) => { e.stopPropagation(); start(at); }}>+</button>
          )}
        </div>
        {at
          ? (
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
              {d.wcPinHint} <span role="status">{d.wcPinAt.replace("{x}", String(Math.round(at.x * 100))).replace("{y}", String(Math.round(at.y * 100)))}</span>
            </p>
          )
          : !here && <button type="button" id={buttonId(f.id, page)} className="btn btn-sm" style={{ marginTop: 6 }} onClick={() => place(f.id, page)}>{addWord}</button>}
        {here && box(where)}
        {on.length > 0 && <NoteList placed={on.map((p) => ({ ...p, quote: "" }))} current={current} actions={actions} d={d} />}
      </>
    );
  };

  let n = 0;
  const why = noteWhy(notes.error, d) || bad;
  return (
    <section className="desk-files stack" style={{ gap: 10, marginTop: 12 }} aria-labelledby="desk-files-title">
      <div className="row" style={{ flexWrap: "wrap" }}>
        <h3 id="desk-files-title" className="label grow" style={{ margin: 0 }}>{handed ? d.wfDeskTitle : d.wfDeskNow} ({files.length})</h3>
        {photos.length > 1 && (
          <a className="btn btn-sm" href={`/work-files/photos/${assignmentId}?student=${encodeURIComponent(studentId)}`} target="_blank" rel="noopener">📄 {d.wfOnePdf}</a>
        )}
      </div>
      {files.some(takesPins) && <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.wcPhotoHow} {d.wcShown}</p>}
      {why && <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{why}</p>}
      {files.map((f) => {
        const src = `/work-files/${f.id}`;
        if (f.kind === "image") {
          n++;
          const label = d.wfPhotoOf.replace("{n}", String(n)).replace("{total}", String(photos.length));
          return (
            <figure key={f.id} className="desk-photo">
              <figcaption className="muted">{label} · {f.name} · <a href={src} target="_blank" rel="noopener">{d.wfOpen}</a></figcaption>
              {board(f, null, label, d.wcPhotoAdd, <img src={src} alt={`${label}: ${f.name}`} loading="lazy" draggable={false} />)}
            </figure>
          );
        }
        if (f.kind === "pdf") {
          return (
            <div key={f.id} className="desk-pdf">
              <p className="muted" style={{ margin: "0 0 4px", fontSize: 13 }}>
                {f.name} · {kb(f.size)} · <a href={src} target="_blank" rel="noopener">{d.wfOpen}</a> · <a href={`${src}?download=1`}>{d.wfDownload}</a>
              </p>
              <PdfPages src={src} d={d} fallback={(
                <>
                  <iframe src={src} title={f.name} loading="lazy" />
                  <NoteList placed={pins.filter((p) => p.pin.fileId === f.id).map((p) => ({ ...p, quote: "", here: false, where: pinWhere(p.pin, d) }))} current={current} actions={actions} d={d} />
                  {draft?.pin?.fileId === f.id && box(f.name)}
                </>
              )}>
                {(page, picture, label) => (
                  <div>
                    <p className="muted" style={{ margin: 0, fontSize: 13 }}>{label}</p>
                    {board(f, page, `${f.name} · ${label}`, d.wcPageAdd, picture)}
                  </div>
                )}
              </PdfPages>
            </div>
          );
        }
        return (
          <p key={f.id} style={{ margin: 0 }}>
            <a className="btn btn-sm" href={src} download>⬇ {f.name}</a> <span className="muted" style={{ fontSize: 13 }}>{kb(f.size)}</span>
          </p>
        );
      })}
      {draft?.id && gone.some((p) => p.id === draft.id) && box(draft.pin!.fileName)}
      {gone.length > 0 && <NoteList placed={gone.map((p) => ({ ...p, quote: "", where: pinWhere(p.pin, d, false) }))} current={current} actions={actions} d={d} />}
    </section>
  );
}
