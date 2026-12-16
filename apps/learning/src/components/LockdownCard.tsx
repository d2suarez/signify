"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { Dict } from "@/lib/i18n";

/**
 * The teacher's "Locked browser" card (migration 048): on or off, the code
 * that closes Safe Exam Browser early, and students let in without it. The
 * server enforces it on every student write; this only sets it.
 */
export default function LockdownCard({ assignmentId, on, quitCode, exceptions, students, kioskReady, d }: {
  assignmentId: string; on: boolean; quitCode: string | null; exceptions: string[];
  /** null: Signify ID couldn't be asked for the class. */
  students: { id: string; name: string }[] | null; kioskReady: boolean; d: Dict;
}) {
  const router = useRouter();
  const [now, setNow] = useState({ on, quitCode });
  const [free, setFree] = useState(() => new Set(exceptions));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const send = async (body: Record<string, unknown>) => {
    setBusy(true); setFailed(false);
    try {
      const r = await fetch(`/api/assignments/${assignmentId}/lockdown`, {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
      if (!r.ok) { setFailed(true); return null; }
      return await r.json();
    } catch { setFailed(true); return null; } finally { setBusy(false); }
  };
  const turn = async (want: boolean) => {
    const out = await send({ on: want });
    if (out) { setNow(out); router.refresh(); }
  };
  const letIn = async (student: string, allowed: boolean) => {
    if (!(await send({ student, allowed }))) return;
    setFree((f) => { const n = new Set(f); if (allowed) n.add(student); else n.delete(student); return n; });
  };

  return (
    <section className="card stack" style={{ marginTop: 24, gap: 10 }} aria-labelledby="ld-card">
      <h2 id="ld-card" className="label">{d.ldTitle}</h2>
      <label className="check" style={{ whiteSpace: "normal", fontSize: 15 }}>
        <input type="checkbox" checked={now.on} disabled={busy} onChange={(e) => turn(e.target.checked)} /> {d.ldToggle}
      </label>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.ldHint}</p>
      {failed && <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{d.lockFailed}</p>}
      {now.on && (
        <>
          {!kioskReady && <p className="notice" style={{ margin: 0 }}>{d.ldKioskOffTeacher}</p>}
          {now.quitCode && (
            <div>
              <p style={{ margin: 0 }}>{d.ldQuitCode}: <b style={{ letterSpacing: "0.08em" }}>{now.quitCode}</b></p>
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>{d.ldQuitHow}</p>
            </div>
          )}
          <details>
            <summary>{d.ldLetIn}{free.size > 0 && ` (${free.size})`}</summary>
            <p className="muted" style={{ margin: "6px 0", fontSize: 13 }}>{d.ldLetInHow}</p>
            {!students ? <p className="notice" style={{ margin: 0 }}>{d.ldNoRoster}</p> : (
              <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gap: 6, gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))" }}>
                {students.map((s) => (
                  <li key={s.id}>
                    <label className="check" style={{ whiteSpace: "normal" }}>
                      <input type="checkbox" checked={free.has(s.id)} disabled={busy} onChange={(e) => letIn(s.id, e.target.checked)} /> {s.name}
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </details>
        </>
      )}
    </section>
  );
}
