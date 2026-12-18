import { Fragment, type ReactNode } from "react";
import type { Dict } from "@/lib/i18n";
import { cutText, placeAll, type Anchor, type Placed } from "@/lib/work-anchor";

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

/** The comments in the order they come in the work: the words, then what the teacher wrote. */
export function NoteList({ placed, current, actions, d }: {
  placed: PlacedNote[]; current?: string | null; actions?: (p: PlacedNote) => ReactNode; d: Dict;
}) {
  return (
    <ol className="wc-list">
      {placed.map((p) => (
        <li key={p.id} id={`wc-${p.id}`} tabIndex={-1} className={p.id === current ? "is-current" : undefined}>
          <span className="wc-n" aria-hidden="true">{p.n}</span>
          <div className="wc-in">
            <q className="wc-quote">{p.quote}</q>
            {!p.at && <span className="chip">{d.wcEarlier}</span>}
            <p className="wc-body">{p.body}</p>
            {actions?.(p)}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** A student's own page (and its preview): their work with the comments on it, then the comments. */
export function CommentedWork({ text, notes, d }: { text: string | null; notes: Note[]; d: Dict }) {
  const placed = placeAll(text ?? "", notes);
  return (
    <section className="card stack" style={{ gap: 10 }} aria-labelledby="wc-title">
      <h2 id="wc-title" className="label" style={{ margin: 0 }}>{d.wcYours} ({notes.length})</h2>
      {text && placed.some((p) => p.at) && <div className="work-text" style={{ margin: 0 }} tabIndex={0} role="region" aria-labelledby="wc-title"><Marked text={text} placed={placed} d={d} /></div>}
      <NoteList placed={placed} d={d} />
    </section>
  );
}

/** A parent's (or the student's) list of grades: the words and the comments, never the work itself. */
export function NotesFold({ notes, d }: { notes: { id: string; quote: string; body: string }[] | undefined; d: Dict }) {
  if (!notes?.length) return null;
  return (
    <details className="wc-fold">
      <summary>{d.wcTitle} ({notes.length})</summary>
      <ul className="wc-list">
        {notes.map((n) => <li key={n.id}><div className="wc-in"><q className="wc-quote">{n.quote}</q><p className="wc-body">{n.body}</p></div></li>)}
      </ul>
    </details>
  );
}
