import type { ReactNode } from "react";

/**
 * One folder of the class page's tree (redesign Phase 3): a <details>,
 * collapsed unless `open` (Organize mode). FolderTreeKeep remembers which
 * ones were opened. `id` "loose" is "Not in a folder".
 */
export function FolderNode({ id, title, count, open = false, children }: {
  id: string; title: string; count: string | null; open?: boolean; children: ReactNode;
}) {
  const loose = id === "loose";
  return (
    <details className={`folder${loose ? " is-loose" : ""}`} data-folder={id} id={`unit-${id}`} open={open || undefined}>
      <summary>
        <svg className="folder-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        <span className={`folder-shape${loose ? " is-loose" : ""}`} aria-hidden="true" />
        <span className="folder-name">{title}</span>
        {count && <span className="folder-count">{count}</span>}
      </summary>
      <div className="folder-body">{children}</div>
    </details>
  );
}
