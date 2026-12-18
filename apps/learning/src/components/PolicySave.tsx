"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { Dict } from "@/lib/i18n";
import type { ClassImpact } from "@/lib/policy-impact";
import { differenceText } from "@/lib/grading-words";

export type PolicyKey = "scales" | "late" | "plans";
export type SaveProblem = { problem?: string; band?: number; plan?: number };
type Body = { value: unknown } | { restore: string };

/**
 * Saving one of the school's grading settings. When the save would move
 * grades, or leave classes outside the policy, the server saves nothing and
 * says which: they are listed here, and "Save anyway" sends it again.
 * `words`: what a refused value says. `onSaved`: the value as it was kept.
 */
export function usePolicySave(key: PolicyKey, v0: number, d: Dict, opts: { words?: (p: SaveProblem) => string; onSaved?: (value: unknown) => void } = {}) {
  const router = useRouter();
  const [version, setVersion] = useState(v0);
  const [status, setStatus] = useState<{ bad: boolean; text: string } | null>(null);
  const [ask, setAsk] = useState<{ impact: ClassImpact[]; body: Body } | null>(null);
  const [saving, setSaving] = useState(false);

  const send = async (body: Body, confirm: boolean) => {
    setSaving(true); setStatus(null);
    const res = await fetch("/api/school/grading", {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ key, baseVersion: version, confirm, ...body }),
    }).catch(() => null);
    const out = res ? await res.json().catch(() => ({})) : {};
    setSaving(false);
    if (res?.ok) {
      setAsk(null); setVersion(out.setting.version); setStatus({ bad: false, text: d.savedOk });
      opts.onSaved?.(out.setting.value);
      router.refresh();
      return;
    }
    if (out.error === "impact") { setAsk({ impact: out.impact, body }); return; }
    setAsk(null);
    setStatus({ bad: true, text: out.error === "stale" ? d.staleSetting : out.error === "bad" && out.problem ? opts.words?.(out) ?? d.gpFailed : d.gpFailed });
  };

  const notice: ReactNode = (
    <>
      {ask && <ImpactNotice impact={ask.impact} busy={saving} onSave={() => send(ask.body, true)} onCancel={() => setAsk(null)} d={d} />}
      {status && <p className={`notice ${status.bad ? "notice-bad" : ""}`} role={status.bad ? "alert" : "status"} style={{ margin: 0 }}>{status.text}</p>}
    </>
  );
  return { save: (value: unknown) => send({ value }, false), restore: (id: string) => send({ restore: id }, false), saving, notice, clear: () => { setStatus(null); setAsk(null); } };
}

function ImpactNotice({ impact, busy, onSave, onCancel, d }: { impact: ClassImpact[]; busy: boolean; onSave: () => void; onCancel: () => void; d: Dict }) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => { head.current?.focus(); }, [impact]);
  const moved = impact.filter((c) => c.changed);
  // Classes with the same thing to say share a line: a school's first save names all of them.
  const differ = new Map<string, string[]>();
  for (const c of impact) {
    if (!c.differences.length) continue;
    const words = c.differences.map((x) => differenceText(x, d)).join(" ");
    differ.set(words, [...(differ.get(words) ?? []), c.name]);
  }
  return (
    <section className="notice stack" style={{ gap: 10 }} aria-labelledby="impact-title">
      <h3 id="impact-title" ref={head} tabIndex={-1} style={{ margin: 0, fontSize: 18 }}>{d.gpImpactTitle}</h3>
      {moved.length > 0 && (
        <div>
          <p style={{ margin: 0 }}>{d.gpImpactMove}</p>
          <ul className="gp-plain">{moved.map((c) => <li key={c.courseId}><b>{c.name}</b>: {d.gpImpactStudents.replace("{n}", String(c.changed)).replace("{of}", String(c.of))}</li>)}</ul>
        </div>
      )}
      {differ.size > 0 && (
        <div>
          <p style={{ margin: 0 }}>{d.gpImpactDiff}</p>
          <ul className="gp-plain">{[...differ].map(([words, names]) => <li key={words}>{words} <b>{names.join(", ")}</b></li>)}</ul>
        </div>
      )}
      <div className="row">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={onSave}>{d.gpImpactSave}</button>
        <button type="button" className="btn" disabled={busy} onClick={onCancel}>{d.cancel}</button>
      </div>
    </section>
  );
}

/** "Put this version back": a new save of an old version. */
export function RestoreButton({ settingKey, versionId, baseVersion, d }: { settingKey: PolicyKey; versionId: string; baseVersion: number; d: Dict }) {
  // The editors above hold what was typed: start the page over with the version put back.
  const s = usePolicySave(settingKey, baseVersion, d, { onSaved: () => location.reload() });
  return (
    <>
      <button type="button" className="btn btn-sm" disabled={s.saving} onClick={() => s.restore(versionId)}>{d.restoreVersion}</button>
      <div className="gp-full">{s.notice}</div>
    </>
  );
}
