"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import type { Dict, Lang } from "@/lib/i18n";
import type { RailData } from "@/lib/rail";
import type { WidgetKind } from "@/lib/widgets";
import { KindList } from "./KindList";
import { DeskFrame, DeskMark } from "./DeskFrame";
import { DESK_ORIGIN } from "@/lib/desk";

/**
 * Pages that need the whole screen or have a layout of their own get no
 * rail: presenting, the projector view, the live student view, the lesson
 * editor, the gradebook grid, grading one student at a time, the week
 * planner's five days, previews (they show someone else's view), LTI and
 * launch pages. A quiz being taken hides it too (QuizTaker marks the page
 * with data-no-rail).
 */
const NO_RAIL = [
  /^\/lessons\/[^/]+\/(present|project|edit)(\/|$)/,
  /^\/courses\/[^/]+\/(live|gradebook)(\/|$)/,
  /^\/assignments\/[^/]+\/grade(\/|$)/,
  /^\/planner(\/|$)/,
  /^\/(preview|lti|launch|files|dev)(\/|$)/,
];
export const hasRail = (path: string) => !NO_RAIL.some((re) => re.test(path));

/**
 * Wraps every page: the page, then the Desk tools drawer (the redesign: a
 * tab on the left edge slides the person's tools out over the page, on
 * every page that has them). The drawer's insides load on its first open
 * and then stay mounted while it is closed, so a running Desk timer keeps
 * going from page to page. To do is on home only now.
 */
export function RailShell({ children, d, lang, signedIn, tools, label }: { children: ReactNode; d: Dict; lang: Lang; signedIn: boolean; tools: boolean; label: string }) {
  const path = usePathname() || "/";
  const on = signedIn && tools && hasRail(path);
  return (
    <div className={`shell ${on ? "has-rail" : ""}`}>
      {children}
      {on && <ToolsDrawer d={d} lang={lang} path={path} label={label} />}
    </div>
  );
}

function ToolsDrawer({ d, lang, path, label }: { d: Dict; lang: Lang; path: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const tab = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const close = useCallback((focusTab: boolean) => { setOpen(false); if (focusTab) tab.current?.focus(); }, []);
  // A new page closes it (the tools stay loaded).
  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLElement>(".tools-close")?.focus();
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(true); };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [open, close]);
  return (
    <>
      <button ref={tab} type="button" className="tools-tab" aria-expanded={open} aria-controls="rail"
        onClick={() => { setMounted(true); setOpen(!open); }}>
        <span className="marks marks-sm" aria-hidden="true">
          <span className="shape s-circle" /><span className="shape s-square" /><span className="shape s-tri" /><span className="shape s-arch" />
        </span>
        <span className="tools-tab-word">{label}</span>
      </button>
      {open && <div className="tools-scrim" aria-hidden="true" onClick={() => close(false)} />}
      <aside ref={panel} className={`rail tools-drawer${open ? " is-open" : ""}`} id="rail" aria-label={label} inert={!open} aria-hidden={!open}>
        <div className="row" style={{ gap: 8 }}>
          <h2 className="label grow">{label}</h2>
          <button type="button" className="btn btn-sm tools-close" onClick={() => close(true)}>{d.close}</button>
        </div>
        {mounted && <Rail d={d} lang={lang} path={path} />}
      </aside>
    </>
  );
}

function Rail({ d, path }: { d: Dict; lang: Lang; path: string }) {
  const [data, setData] = useState<RailData | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saveBad, setSaveBad] = useState(false);

  const load = useCallback(async (p: string) => {
    try {
      const res = await fetch(`/api/rail?path=${encodeURIComponent(p)}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setData((await res.json()) as RailData);
      setFailed(false);
    } catch { setFailed(true); }
  }, []);

  useEffect(() => { load(path); setEditing(false); }, [path, load]);

  const context = data?.context;
  const save = async (widgets: WidgetKind[] | null) => {
    if (!data) return;
    const before = data;
    if (widgets) setData({ ...data, widgets, from: "own" });
    setSaveBad(false);
    const res = await fetch("/api/rail", {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ path, widgets }),
    }).catch(() => null);
    if (!res?.ok) { setData(before); setSaveBad(true); return; }
    const j = await res.json();
    // Only if the rail is still showing the same place.
    setData((cur) => (cur && cur.context === before.context ? { ...cur, ...j } : cur));
  };

  const teacherHere = data?.course?.role === "teacher";

  return (
      <section className="rail-tools stack" aria-label={d.wgTools} style={{ gap: 8 }}>
        <div className="row" style={{ gap: 8 }}>
          <span className="grow" />
          <a className="btn btn-sm desk-link" href={`${DESK_ORIGIN}/`} target="_blank" rel="noopener" aria-label={d.wgOpenDesk} title={d.wgOpenDesk}>
            <DeskMark />
          </a>
          {data && (
            <button type="button" className="btn btn-sm" aria-pressed={editing} onClick={() => setEditing(!editing)}>
              {editing ? d.wgDone : d.wgChange}
            </button>
          )}
        </div>
        {data && (
          <p className="muted wg-small" style={{ margin: 0 }}>
            {data.course ? `${d.wgCtxClass}: ${data.course.name}` : d.wgCtxHome} · {data.from === "own" ? d.wgFromOwn : data.from === "class" ? d.wgFromClass : d.wgFromSchool}
          </p>
        )}
        {!data && !failed && <p className="muted wg-small" style={{ margin: 0 }}>{d.wgLoading}</p>}
        {!data && failed && <p className="notice notice-bad wg-small" role="alert" style={{ margin: 0 }}>{d.wgFailed}</p>}
        {saveBad && <p className="notice notice-bad wg-small" role="alert" style={{ margin: 0 }}>{d.wgSaveFailed}</p>}

        {data && editing && (
          <div className="stack" style={{ gap: 14 }}>
            <KindList kinds={data.widgets} candidates={[...data.widgets, ...data.addable]} onChange={(k) => save(k)} d={d} label={d.wgKindList} />
            {data.addable.length === 0 && <p className="muted wg-small" style={{ margin: 0 }}>{d.wgNothingToAdd}</p>}
            {data.from === "own" && <button type="button" className="btn btn-sm" onClick={() => save(null)}>{d.wgReset}</button>}
            {teacherHere && data.students && data.course && (
              <StudentDefaults key={context} d={d} courseId={data.course.id} initial={data.students} />
            )}
          </div>
        )}

        {data && !editing && data.widgets.length === 0 && <p className="muted wg-small" style={{ margin: 0 }}>{d.wgNone}</p>}
        {/* Teacher's Desk's own tools: the person's real cards, drawn and saved by Desk. */}
        {data && data.widgets.length > 0 && (
          <DeskFrame d={d} kinds={data.widgets} idClassId={data.course?.idClassId ?? null} hidden={editing} />
        )}
      </section>
  );
}

/** A class's teacher: what students start with here, within what the school allows. */
function StudentDefaults({ d, courseId, initial }: { d: Dict; courseId: string; initial: NonNullable<RailData["students"]> }) {
  const [chosen, setChosen] = useState<WidgetKind[] | null>(initial.chosen);
  const [msg, setMsg] = useState<"" | "saved" | "bad">("");
  const put = async (widgets: WidgetKind[] | null) => {
    const before = chosen;
    setChosen(widgets);
    const res = await fetch(`/api/courses/${courseId}/student-widgets`, {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ widgets }),
    }).catch(() => null);
    if (res?.ok) { setChosen((await res.json()).chosen); setMsg("saved"); } else { setChosen(before); setMsg("bad"); }
  };
  return (
    <div className="stack wg-students" style={{ gap: 8 }}>
      <h3 className="todo-head">{d.wgStudentsTitle}</h3>
      <p className="muted wg-small" style={{ margin: 0 }}>{d.wgStudentsHint}</p>
      {initial.allowed.length === 0 ? <p className="muted wg-small" style={{ margin: 0 }}>{d.wgStudentsNoneAllowed}</p> : (
        <>
          <KindList kinds={chosen ?? initial.schoolDefault} candidates={initial.allowed} onChange={(k) => put(k)} d={d} label={d.wgKindList} />
          {chosen ? <button type="button" className="btn btn-sm" onClick={() => put(null)}>{d.wgStudentsSchool}</button>
            : <p className="muted wg-small" style={{ margin: 0 }}>{d.wgStudentsFollowing}</p>}
        </>
      )}
      <p className="wg-small" role="status" style={{ margin: 0 }}>{msg === "saved" ? d.wgStudentsSaved : msg === "bad" ? d.wgSaveFailed : ""}</p>
    </div>
  );
}
