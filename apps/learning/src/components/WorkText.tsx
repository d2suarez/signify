import { Fragment, type ReactNode } from "react";
import type { Dict } from "@/lib/i18n";
import type { WorkFile } from "@/lib/hand-in-files";
import { cutText, placeAll, type Anchor, type Placed } from "@/lib/work-anchor";
import { pinWhere, placePins, type Pin } from "@/lib/work-pins";
import { PinnedPdf } from "./PdfPages";

/**
 * A student's writing with the teacher's comments on it (migration 053), drawn
 * the same way on the grading screen and on the student's own page. No state
 * and no fetching: the caller decides which comments this person may see.
 */

type Note = Anchor & { id: string; body: string };
export type PlacedNote = Placed<Note>;
const label = (p: PlacedNote, d: Dict) => d.wcNumber.replace("{n}", String(p.n)).replace("{body}", p.body.slice(0, 80));

/**
 * A stretch of the work (starting `from` characters in), the commented words
 * marked and each comment's number after its last word. `data-c` is where a
 * piece starts: WorkNotes turns a selection back into places in the text with it.
 */
export function Marked({ text, from = 0, placed, current, onOpen, d }: {
  text: string; from?: number; placed: PlacedNote[]; current?: string | null;
  /** The grading screen: a number goes to its comment. Without it, it is a link to the comment on the page. */
  onOpen?: (id: string) => void; d: Dict;
}) {
  let at = from;
  return cutText(text, from, placed).map((c) => {
    const start = at;
    at += c.text.length;
    return (
      <Fragment key={start}>
        {c.on.length
          ? <mark className={`wc-mark${c.on.some((p) => p.id === current) ? " is-current" : ""}`} data-c={start}>{c.text}</mark>
          : <span data-c={start}>{c.text}</span>}
        {c.ends.map((p) => (onOpen
          ? <button key={p.id} type="button" id={`wc-at-${p.id}`} className="wc-n" aria-label={label(p, d)} onClick={() => onOpen(p.id)}>{p.n}</button>
          : <a key={p.id} id={`wc-at-${p.id}`} className="wc-n" href={`#wc-${p.id}`} aria-label={label(p, d)}>{p.n}</a>))}
      </Fragment>
    );
  });
}

type Listed = { id: string; n: number; body: string; quote?: string; at?: unknown; where?: string };

/** The comments in the order they come in the work: the words (or `where`, the file it is on), then what the teacher wrote. */
export function NoteList<T extends Listed>({ placed, current, actions, d }: {
  placed: T[]; current?: string | null; actions?: (p: T) => ReactNode; d: Dict;
}) {
  return (
    <ol className="wc-list">
      {placed.map((p) => (
        <li key={p.id} id={`wc-${p.id}`} tabIndex={-1} className={p.id === current ? "is-current" : undefined}>
          <span className="wc-n" aria-hidden="true">{p.n}</span>
          <div className="wc-in">
            {p.quote && <q className="wc-quote">{p.quote}</q>}
            {p.quote && !p.at && <span className="chip">{d.wcEarlier}</span>}
            {p.where && <span className="wc-where">{p.where}</span>}
            <p className="wc-body">{p.body}</p>
            {actions?.(p)}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Comment numbers on a photo or a PDF page (`children`), each where the teacher put it. */
export function PinBoard({ pins, current, onOpen, children, d }: {
  pins: { id: string; n: number; body: string; pin: Pin }[]; current?: string | null;
  /** As in Marked: the grading screen's button, else a link to the comment. */
  onOpen?: (id: string) => void; children: ReactNode; d: Dict;
}) {
  return (
    <>
      {children}
      {pins.map((p) => {
        const all = {
          id: `wc-at-${p.id}`, className: `wc-n wc-pin${p.id === current ? " is-current" : ""}`, style: pinStyle(p.pin),
          "aria-label": d.wcNumber.replace("{n}", String(p.n)).replace("{body}", () => p.body.slice(0, 80)),
        };
        return onOpen
          ? <button key={p.id} type="button" {...all} onClick={(e) => { e.stopPropagation(); onOpen(p.id); }}>{p.n}</button>
          : <a key={p.id} {...all} href={`#wc-${p.id}`}>{p.n}</a>;
      })}
    </>
  );
}
export const pinStyle = (p: { x: number; y: number }) => ({ left: `${p.x * 100}%`, top: `${p.y * 100}%` });

/** A student's own page (and its preview): their work with the comments on it, then the comments. */
export function CommentedWork({ text, files, notes, d }: { text: string | null; files: WorkFile[]; notes: (Note & { pin: Pin | null })[]; d: Dict }) {
  const placed = placeAll(text ?? "", notes.filter((n) => !n.pin));
  const pins = placePins(files, notes, placed.length + 1);
  const gone = pins.filter((p) => !p.here);
  return (
    <section className="card stack" style={{ gap: 10 }} aria-labelledby="wc-title">
      <h2 id="wc-title" className="label" style={{ margin: 0 }}>{d.wcYours} ({notes.length})</h2>
      {text && placed.some((p) => p.at) && <div className="work-text" style={{ margin: 0 }} tabIndex={0} role="region" aria-labelledby="wc-title"><Marked text={text} placed={placed} d={d} /></div>}
      {placed.length > 0 && <NoteList placed={placed} d={d} />}
      {files.map((f) => {
        const on = pins.filter((p) => p.pin.fileId === f.id);
        if (!on.length) return null;
        return (
          <div key={f.id}>
            {f.kind === "image" && (
              <figure className="desk-photo">
                <div className="pin-board"><PinBoard pins={on} d={d}><img src={`/work-files/${f.id}`} alt={f.name} loading="lazy" /></PinBoard></div>
                <figcaption className="muted">{f.name}</figcaption>
              </figure>
            )}
            {f.kind === "pdf" && <PinnedPdf src={`/work-files/${f.id}`} pins={on.map(({ id, n, body, pin }) => ({ id, n, body, pin }))} d={d} />}
            <NoteList placed={on.map((p) => ({ ...p, quote: "", where: f.kind === "image" ? undefined : pinWhere(p.pin, d) }))} d={d} />
          </div>
        );
      })}
      {gone.length > 0 && <NoteList placed={gone.map((p) => ({ ...p, quote: "", where: pinWhere(p.pin, d, false) }))} d={d} />}
    </section>
  );
}

/** A parent's (or the student's) list of grades: the words (or the file's name) and the comments, never the work itself. */
export function NotesFold({ notes, d }: { notes: { id: string; quote: string; on: { fileName: string; page: number | null } | null; body: string }[] | undefined; d: Dict }) {
  if (!notes?.length) return null;
  return (
    <details className="wc-fold">
      <summary>{d.wcTitle} ({notes.length})</summary>
      <ul className="wc-list">
        {notes.map((n) => <li key={n.id}><div className="wc-in">{n.on ? <span className="wc-where">{pinWhere(n.on, d)}</span> : <q className="wc-quote">{n.quote}</q>}<p className="wc-body">{n.body}</p></div></li>)}
      </ul>
    </details>
  );
}
