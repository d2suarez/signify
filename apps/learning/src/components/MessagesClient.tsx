"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

/** Types to narrow the people picker (rows carry data-pick-name); hides groups left empty. */
export function PickerFilter({ label }: { label: string }) {
  const [q, setQ] = useState("");
  useEffect(() => {
    const term = q.trim().toLowerCase();
    for (const g of document.querySelectorAll<HTMLElement>("[data-pick-group]")) {
      let any = false;
      for (const row of g.querySelectorAll<HTMLElement>("[data-pick-name]")) {
        const show = !term || (row.dataset.pickName || "").includes(term);
        row.hidden = !show;
        if (show) any = true;
      }
      g.hidden = !any;
    }
  }, [q]);
  return (
    <>
      <label htmlFor="msg-pick-q" className="sr-only">{label}</label>
      <input id="msg-pick-q" type="search" className="msg-search" placeholder={label} value={q} onChange={(e) => setQ(e.target.value)} />
    </>
  );
}

/** Keeps the open conversation at its newest message, and fresh: asks again every 30 s while the page is visible. */
export function ThreadLive() {
  const router = useRouter();
  useEffect(() => {
    const log = document.getElementById("msg-log");
    if (log) log.scrollTop = log.scrollHeight;
  });
  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState !== "visible") return;
      const typing = document.activeElement instanceof HTMLTextAreaElement && document.activeElement.value.trim() !== "";
      if (!typing) router.refresh();
    }, 30_000);
    return () => clearInterval(t);
  }, [router]);
  return null;
}
