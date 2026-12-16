"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Security = { configKey?: string; updateKeys?: (done: () => void) => void };
type Runtime = { lastError?: unknown; sendMessage?: (id: string, message: unknown, reply: (r: unknown) => void) => void };
type LockedWindow = { SafeExamBrowser?: { security?: Security }; chrome?: { runtime?: Runtime } };
const locked = () => window as unknown as LockedWindow;

const post = async (url: string, body: unknown): Promise<{ ok: boolean; out: Record<string, string> }> => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, out: await r.json().catch(() => ({})) };
};

/** SEB's key for this page, from its JavaScript API; "" where there is none (older versions send it with the request instead). */
function sebKey(): Promise<string> {
  const s = locked().SafeExamBrowser?.security;
  if (!s) return Promise.resolve("");
  return new Promise((done) => {
    const give = () => done(String(s.configKey || ""));
    if (typeof s.updateKeys !== "function") { give(); return; }
    const late = setTimeout(give, 3000);
    s.updateKeys(() => { clearTimeout(late); give(); });
  });
}

type SebWords = Record<"checking" | "gone" | "notSeb" | "failed" | "retry" | "close", string>;

export function SebEntry({ t, d }: { t: string; d: SebWords }) {
  const [problem, setProblem] = useState<"" | "gone" | "notSeb" | "failed">("");
  const begun = useRef(false);
  const enter = useCallback(async () => {
    setProblem("");
    try {
      const { ok, out } = await post("/api/lockdown/enter", { t, key: await sebKey() });
      if (ok) { window.location.replace(out.to); return; }
      setProblem(out.error === "gone" ? "gone" : out.error === "not-seb" ? "notSeb" : "failed");
    } catch { setProblem("failed"); }
  }, [t]);
  useEffect(() => { if (!begun.current) { begun.current = true; enter(); } }, [enter]);
  if (!problem) return <p role="status" style={{ margin: 0 }}>{d.checking}</p>;
  return (
    <>
      <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{d[problem]}</p>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {problem === "failed" && <button type="button" className="btn btn-primary" onClick={enter}>{d.retry}</button>}
        <a className="btn" href="/lockdown/done">{d.close}</a>
      </div>
    </>
  );
}

/** Has the Chromebook sign Google's challenge, through the exam check extension. "" when it can't. */
function signed(extension: string, challenge: string): Promise<string> {
  const rt = locked().chrome?.runtime;
  if (!rt?.sendMessage) return Promise.resolve("");
  return new Promise((done) => {
    const late = setTimeout(() => done(""), 20_000);
    rt.sendMessage!(extension, { challenge }, (r) => {
      void rt.lastError; // reading it keeps Chrome from logging an error
      clearTimeout(late);
      done(String((r as { response?: string } | undefined)?.response || ""));
    });
  });
}

type KioskWords = Record<"code" | "start" | "checking" | "gone" | "notKiosk" | "failed" | "off", string>;

export function KioskEntry({ d }: { d: KioskWords }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const go = async () => {
    setBusy(true); setProblem("");
    const say = (e?: string) => setProblem(e === "gone" ? d.gone : e === "not-kiosk" ? d.notKiosk : e === "kiosk-off" ? d.off : d.failed);
    try {
      const first = await post("/api/lockdown/kiosk", { code });
      if (!first.ok) { say(first.out.error); return; }
      const response = await signed(first.out.extension, first.out.challenge);
      if (!response) { say("not-kiosk"); return; }
      const second = await post("/api/lockdown/kiosk", { code, response });
      if (!second.ok) { say(second.out.error); return; }
      window.location.replace(second.out.to);
    } catch { say(); } finally { setBusy(false); }
  };
  return (
    <form className="stack" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); if (code.trim() && !busy) go(); }}>
      <div className="fieldset" style={{ margin: 0 }}>
        <label htmlFor="ld-code">{d.code}</label>
        <input id="ld-code" className="field" required value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={12}
          autoComplete="off" autoCapitalize="characters" spellCheck={false} autoFocus
          style={{ fontSize: 28, letterSpacing: "0.12em", fontWeight: 700 }} />
      </div>
      {problem && <p className="notice notice-bad" role="alert" style={{ margin: 0 }}>{problem}</p>}
      <div><button className="btn btn-primary" disabled={busy || !code.trim()}>{busy ? d.checking : d.start}</button></div>
    </form>
  );
}
