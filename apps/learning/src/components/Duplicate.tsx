"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { duplicateItems, type Duplicated } from "@/app/courses/[id]/section-actions";
import type { DupWords } from "@/lib/dup-words";

export type DupClass = { id: string; name: string; club: boolean };

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));

function useDuplicate(courseId: string, keys: () => string[]) {
  const [busy, start] = useTransition();
  const [said, setSaid] = useState<Duplicated | null>(null);
  const run = (to: string | null) => {
    if (busy) return;
    const picked = keys();
    if (!picked.length) { setSaid({ ok: false, error: "nothing" }); return; }
    setSaid(null);
    start(async () => {
      let r: Duplicated;
      try { r = await duplicateItems(courseId, picked, to); } catch { r = { ok: false, error: "failed" }; }
      setSaid(r);
    });
  };
  return { busy, said, run };
}

/** What happened, in words, with the way to the copy. Always on the page, so screen readers hear it change. */
function Said({ busy, said, w }: { busy: boolean; said: Duplicated | null; w: DupWords }) {
  return (
    <span role="status" className="dup-said">
      {busy ? w.dupBusy
        : !said ? null
        : !said.ok ? (said.error === "nothing" ? w.dupNothing : w.dupFailed)
        : said.sent ? <>{fill(w.dupSent, { name: said.sent.name })} <Link href={said.sent.href}>{fill(w.dupOpen, { title: said.sent.name })}</Link></>
        : said.made.length === 1 ? <>{fill(w.dupMade, { title: said.made[0].title })} <Link href={said.made[0].href}>{fill(w.dupOpen, { title: said.made[0].title })}</Link></>
        : fill(w.dupMadeMany, { n: said.made.length })}
    </span>
  );
}

/** One click on a row: a draft copy right under the original. */
export function DuplicateButton({ courseId, item, title, w }: { courseId: string; item: string; title: string; w: DupWords }) {
  const { busy, said, run } = useDuplicate(courseId, () => [item]);
  return (
    <>
      <button type="button" className="btn dup-btn" aria-label={fill(w.dupOne, { title })} title={fill(w.dupOne, { title })} aria-disabled={busy} onClick={() => run(null)}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
          <rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
        </svg>
      </button>
      <Said busy={busy} said={said} w={w} />
    </>
  );
}

/**
 * Duplicate here, or into another class, one button each. `item` is one
 * item or folder; without it, whatever is ticked in Organize mode.
 */
export function DuplicatePanel({ courseId, item, classes, w, hint = true }: {
  courseId: string; item?: string; classes: DupClass[]; w: DupWords; hint?: boolean;
}) {
  const { busy, said, run } = useDuplicate(courseId, () => item ? [item]
    : [...document.querySelectorAll<HTMLInputElement>('input[name="item"][form="org"]:checked')].map((x) => x.value));
  // A club has no assignments, so it is offered only for a page or a material.
  const to = classes.filter((c) => !c.club || (item && /^(lesson|resource):/.test(item)));
  return (
    <div className="stack dup-panel" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-sm" aria-disabled={busy} onClick={() => run(null)}>{item ? w.dupHere : w.dupTicked}</button>
      </div>
      {to.length > 0 && (
        <div className="row" role="group" aria-label={item ? w.dupTo : w.dupTickedTo} style={{ gap: 8, flexWrap: "wrap" }}>
          <span className="label" aria-hidden="true">{item ? w.dupTo : w.dupTickedTo}</span>
          {to.map((c) => <button key={c.id} type="button" className="btn btn-sm" aria-disabled={busy} onClick={() => run(c.id)}>{c.name}</button>)}
        </div>
      )}
      <Said busy={busy} said={said} w={w} />
      {hint && <span className="muted" style={{ fontSize: 13 }}>{w.dupHint}</span>}
    </div>
  );
}
