"use client";

import { useEffect, useState } from "react";

/**
 * The class page's folder tree (redesign Phase 3) is collapsed by default.
 * This remembers which folders this browser opened in this class (session
 * storage, folder ids only), opens the folder a link points at (#unit-…)
 * with every folder above it, and gives Open all / Close all. Without
 * script the folders still open and close: they are plain <details>.
 * `keepOpen` (Organize mode): everything is open and nothing is saved.
 */
export default function FolderTreeKeep({ treeId, courseId, keepOpen = false, w }: {
  treeId: string; courseId: string; keepOpen?: boolean; w: { openAll: string; closeAll: string };
}) {
  const key = `learning:open-folders:${courseId}`;
  const [anyOpen, setAnyOpen] = useState(keepOpen);
  useEffect(() => {
    const tree = document.getElementById(treeId);
    if (!tree) return;
    const all = () => Array.from(tree.querySelectorAll<HTMLDetailsElement>("details.folder"));
    const sync = () => setAnyOpen(all().some((x) => x.open));
    if (keepOpen) { sync(); return; }
    let saved: string[] = [];
    try { saved = JSON.parse(sessionStorage.getItem(key) || "[]"); } catch { /* no storage */ }
    const want = new Set(Array.isArray(saved) ? saved.map(String) : []);
    for (const el of all()) if (want.has(el.dataset.folder || "")) el.open = true;
    const openHash = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      const target = id ? document.getElementById(id) : null;
      if (!target || !tree.contains(target)) return;
      for (let el: HTMLElement | null = target; el && el !== tree; el = el.parentElement) {
        if (el instanceof HTMLDetailsElement && el.classList.contains("folder")) el.open = true;
      }
      target.scrollIntoView({ block: "start" });
    };
    openHash();
    sync();
    const save = () => {
      try { sessionStorage.setItem(key, JSON.stringify(all().filter((x) => x.open).map((x) => x.dataset.folder))); } catch { /* no storage */ }
      sync();
    };
    // "toggle" doesn't bubble: listen while it goes down.
    tree.addEventListener("toggle", save, true);
    window.addEventListener("hashchange", openHash);
    return () => { tree.removeEventListener("toggle", save, true); window.removeEventListener("hashchange", openHash); };
  }, [treeId, key, keepOpen]);
  if (keepOpen) return null;
  const setAll = (open: boolean) => {
    const tree = document.getElementById(treeId);
    tree?.querySelectorAll<HTMLDetailsElement>("details.folder").forEach((x) => { x.open = open; });
  };
  return (
    <button type="button" className="link-btn" onClick={() => setAll(!anyOpen)} aria-controls={treeId}>
      {anyOpen ? w.closeAll : w.openAll}
    </button>
  );
}
