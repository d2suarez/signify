"use client";

/**
 * Leaves the locked browser: Safe Exam Browser closes itself when this
 * address opens. A plain link, so nothing fetches it early (opening it ends
 * the pass, server.js).
 */
export default function LockdownFinish({ label, confirmText }: { label: string; confirmText: string }) {
  return <a className="btn btn-sm" href="/lockdown/done" onClick={(e) => { if (!confirm(confirmText)) e.preventDefault(); }}>{label}</a>;
}
