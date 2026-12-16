"use client";

import { useState } from "react";
import type { Dict } from "@/lib/i18n";

const DOWNLOAD = "https://safeexambrowser.org/download_en.html";

/**
 * What a student sees instead of the work when it needs the locked browser:
 * a button that opens Safe Exam Browser, or on a Chromebook a code for the
 * exam app (a Chromebook has no Safe Exam Browser).
 */
export default function LockdownGate({ assignmentId, chromebook, kioskReady, d }: {
  assignmentId: string; chromebook: boolean; kioskReady: boolean; d: Dict;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [way, setWay] = useState<{ open?: string; file?: string; code?: string; minutes: number } | null>(null);

  const ask = async () => {
    setBusy(true); setError("");
    try {
      const r = await fetch(`/api/assignments/${assignmentId}/lockdown`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kind: chromebook ? "kiosk" : "seb" }),
      });
      const out = await r.json().catch(() => ({}));
      if (!r.ok) { setError(out.error === "closed" ? d.lockStudentClosed : out.error === "kiosk-off" ? d.ldKioskOff : d.ldCheckFailed); return; }
      setWay(out);
      if (out.open) window.location.href = out.open;
    } catch { setError(d.ldCheckFailed); } finally { setBusy(false); }
  };

  const code = (
    <>
      {way?.code && (
        <div role="status">
          <p className="label" style={{ margin: 0 }}>{d.ldCode}</p>
          <p style={{ margin: "4px 0", fontFamily: "var(--display)", fontSize: 36, fontWeight: 800, letterSpacing: "0.1em" }}>{way.code.slice(0, 4)} {way.code.slice(4)}</p>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>{d.ldCodeHow.replace("{n}", String(way.minutes))}</p>
        </div>
      )}
      <div><button type="button" className={way ? "btn" : "btn btn-primary"} disabled={busy} onClick={ask}>{way ? d.ldNewCode : d.ldGetCode}</button></div>
    </>
  );
  const seb = (
    <>
      <div><button type="button" className="btn btn-primary" disabled={busy} onClick={ask}>{d.ldOpenSeb}</button></div>
      {way && (
        <div className="stack" style={{ gap: 6 }} role="status">
          <p style={{ margin: 0 }}><b>{d.ldDidntOpen}</b> {d.ldDidntOpenHow}</p>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <a className="btn btn-sm" href={DOWNLOAD} target="_blank" rel="noopener">{d.ldGetSeb} ↗</a>
            <a className="btn btn-sm" href={way.file} download="signify-learning.seb">{d.ldGetFile}</a>
          </div>
        </div>
      )}
    </>
  );

  return (
    <section className="card stack" style={{ gap: 12 }} aria-labelledby="ld-title">
      <h2 id="ld-title" style={{ fontSize: 22 }}>{d.ldGateTitle}</h2>
      <p style={{ margin: 0 }}>{chromebook ? d.ldGateKiosk : d.ldGateSeb}</p>
      {error && <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{error}</p>}
      {!chromebook ? seb : kioskReady ? code : <p className="notice" style={{ margin: 0 }}>{d.ldKioskOff}</p>}
    </section>
  );
}
