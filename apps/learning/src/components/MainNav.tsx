"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { NavTab } from "@/lib/nav";
import { tabIsCurrent } from "@/lib/nav";
import type { NowData, NowPeriod } from "@/lib/now";
import { spanText } from "@/lib/bell";

export type NavWords = Record<
  "navMain" | "navNow" | "navNowLive" | "navNowLiveTitle" | "navNowQuietTitle" | "navNowNothing" | "navNowToday" | "navNowRecent"
  | "navNowPresent" | "navNowJoin" | "navNowOpen" | "navNowOpenLesson" | "navNowLiveSub" | "navNowSlide" | "navSettings" | "bellClock" | "cdLoading" | "cdFailed" | "tryAgain",
  string
>;

const RECENT_KEY = "sl_recent_classes";
const RECENT_MAX = 4;

/** Classes this browser opened lately (ids only; names come from the server). */
function readRecent(): string[] {
  try { return (JSON.parse(localStorage.getItem(RECENT_KEY) || "[]") as unknown[]).filter((x): x is string => typeof x === "string"); } catch { return []; }
}
function noteRecent(path: string) {
  const m = path.match(/^\/courses\/([0-9a-f-]{36})(\/|$)/i);
  if (!m) return;
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([m[1], ...readRecent().filter((x) => x !== m[1])].slice(0, 8))); } catch { /* private mode */ }
}

/** One menu open at a time; Esc or a click outside closes it and focus goes back to its button. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); button.current?.focus(); } };
    const down = (e: PointerEvent) => { if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", down); };
  }, [open]);
  return { open, setOpen, wrap, button };
}

const Chevron = () => (
  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
);

/** Each tab's picture, shown only on phones, where the tabs become a bar along the bottom (canvas NewPhone*). */
const ICON_PATHS: Record<string, string> = {
  "/": "M4 11l8-7 8 7v9h-5v-6H9v6H4z",
  "/planner": "M4 6h16v14H4zM4 10h16M9 3v5M15 3v5",
  "/school/plans": "M4 6h16v14H4zM4 10h16M9 3v5M15 3v5",
  "/grading": "M5 4h14v16H5zM8.5 12l2.5 2.5L16 9.5",
  "/grades": "M5 20V10M12 20V4M19 20v-7",
  "/week": "M4 6h16v14H4zM4 10h16M8 14h2M11 14h2M14 14h2",
  "/school/attendance": "M8 11a3 3 0 100-6 3 3 0 000 6zM3 20c0-3 2.2-5 5-5s5 2 5 5M15 12l2 2 4-4",
  "/messages": "M4 5h16v11H9l-5 4z",
};
function NavIcon({ href }: { href: string }) {
  const d = ICON_PATHS[href];
  if (!d) return null;
  return (
    <span className="nav-ico" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
    </span>
  );
}

/** The top bar's tabs: Now (when the person has one), then the role's pages. On phones they sit along the bottom. */
export function MainNav({ tabs, now, w, words, badges = {} }: { tabs: NavTab[]; now: boolean; w: NavWords; words: Record<string, string>; badges?: Record<string, { n: number; label: string }> }) {
  const path = usePathname() || "/";
  return (
    <nav className="main-nav" aria-label={w.navMain}>
      {now && <NowMenu w={w} path={path} />}
      {tabs.map((t) => {
        const cur = tabIsCurrent(t, path);
        return (
          <Link key={t.href} href={t.href} className="nav-tab" aria-current={cur ? "page" : undefined}><NavIcon href={t.href} />{words[t.word]}
            {badges[t.href]?.n ? <span className="nav-badge"><span aria-hidden="true">{badges[t.href].n > 99 ? "99+" : badges[t.href].n}</span><span className="sr-only">{badges[t.href].label}</span></span> : null}</Link>
        );
      })}
    </nav>
  );
}

function NowMenu({ w, path }: { w: NavWords; path: string }) {
  const when = (p: NowPeriod) => `${p.name} · ${spanText(p, w.bellClock === "24" ? "es" : "en")}`;
  const { open, setOpen, wrap, button } = useMenu();
  const [data, setData] = useState<NowData | null>(null);
  const [failed, setFailed] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);

  const last = useRef(0);
  const load = useCallback(async (force = false) => {
    // One ask at a time, and not again within a few seconds unless the menu is opening.
    if (!force && Date.now() - last.current < 5_000) return;
    last.current = Date.now();
    try {
      const res = await fetch("/api/now", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setData(await res.json());
      setFailed(false);
    } catch { setFailed(true); }
  }, []);

  // The dot shows on every page, so ask on each page and once a minute while the tab is visible.
  useEffect(() => { noteRecent(path); setRecent(readRecent()); void load(); setOpen(false); }, [path, load, setOpen]);
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") void load(); };
    const id = window.setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [load]);

  const live = data?.live ?? [];
  const isLive = live.length > 0;
  const shownIds = new Set([...live.map((c) => c.courseId), ...(data?.today ?? []).map((l) => l.courseId)]);
  const byId = new Map((data?.classes ?? []).map((c) => [c.courseId, c]));
  const recentClasses = recent.filter((id) => !shownIds.has(id)).map((id) => byId.get(id)).filter((c) => !!c).slice(0, RECENT_MAX);
  // Nothing opened yet in this browser: the first few classes stand in.
  const fallback = recentClasses.length === 0 && recent.length === 0
    ? (data?.classes ?? []).filter((c) => !shownIds.has(c.courseId)).slice(0, RECENT_MAX) : [];
  const rest = recentClasses.length ? recentClasses : fallback;
  const empty = data && !isLive && data.today.length === 0 && rest.length === 0;

  return (
    <div className="now-wrap" ref={wrap}>
      <button ref={button} type="button" className="nav-tab now-btn" aria-expanded={open} aria-controls="now-menu"
        onClick={() => { const next = !open; setOpen(next); if (next) void load(true); }}>
        <span className={`now-dot${isLive ? " is-live" : ""}`} aria-hidden="true" />
        {w.navNow}
        {isLive && <span className="sr-only">: {w.navNowLive}</span>}
        <Chevron />
      </button>
      <div id="now-menu" className="now-menu" role="region" aria-label={isLive ? w.navNowLiveTitle : w.navNowQuietTitle} hidden={!open}>
        <p className="now-menu-title">{isLive ? w.navNowLiveTitle : w.navNowQuietTitle}</p>
        {!data && !failed && <p className="muted now-menu-note" role="status">{w.cdLoading}</p>}
        {failed && !data && (
          <p className="notice notice-bad now-menu-note" role="alert">{w.cdFailed} <button type="button" className="btn btn-sm" onClick={() => void load(true)}>{w.tryAgain}</button></p>
        )}
        {empty && <p className="muted now-menu-note">{w.navNowNothing}</p>}
        <ul className="now-list">
          {live.map((c) => (
            <li key={c.courseId} className="now-row is-live">
              <span className="now-tile" aria-hidden="true">{c.name.slice(0, 1)}</span>
              <span className="grow">
                <b className="now-name">{c.name}</b>
                <span className="now-sub">{w.navNowLiveSub}{c.live?.lessonTitle ? ` · ${c.live.lessonTitle}` : ""}</span>
              </span>
              <Link className="btn btn-sm btn-primary" href={c.live!.href} onClick={() => setOpen(false)}>
                {c.role === "teacher" ? w.navNowPresent : w.navNowJoin}<span className="sr-only">: {c.name}</span>
              </Link>
            </li>
          ))}
        </ul>
        {data && data.today.length > 0 && (
          <>
            <p className="now-menu-title">{w.navNowToday}</p>
            <ul className="now-list">
              {data.today.map((l) => (
                <li key={l.lessonId} className="now-row">
                  <span className="now-tile is-quiet" aria-hidden="true">{l.courseName.slice(0, 1)}</span>
                  <span className="grow"><b className="now-name">{l.courseName}</b><span className="now-sub">{l.period ? `${when(l.period)} · ` : ""}{l.title}</span></span>
                  <Link className="btn btn-sm" href={l.editHref} onClick={() => setOpen(false)}>{w.navNowOpenLesson}<span className="sr-only">: {l.title}</span></Link>
                </li>
              ))}
            </ul>
          </>
        )}
        {rest.length > 0 && (
          <>
            <p className="now-menu-title">{w.navNowRecent}</p>
            <ul className="now-list">
              {rest.map((c) => (
                <li key={c.courseId} className="now-row">
                  <span className="now-tile is-quiet" aria-hidden="true">{c.name.slice(0, 1)}</span>
                  <span className="grow"><b className="now-name">{c.name}</b>{c.period && <span className="now-sub">{when(c.period)}</span>}</span>
                  <Link className="btn btn-sm" href={c.href} onClick={() => setOpen(false)}>{w.navNowOpen}<span className="sr-only">: {c.name}</span></Link>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

/** Admins: one School settings menu on the right of the top bar. */
export function SchoolSettingsMenu({ label, links }: { label: string; links: { href: string; text: string }[] }) {
  const { open, setOpen, wrap, button } = useMenu();
  const path = usePathname() || "/";
  useEffect(() => { setOpen(false); }, [path, setOpen]);
  const here = links.some((l) => path === l.href || path.startsWith(`${l.href}/`));
  return (
    <div className="now-wrap" ref={wrap}>
      <button ref={button} type="button" className={`btn btn-sm settings-btn${here ? " is-here" : ""}`} aria-expanded={open} aria-controls="school-settings-menu"
        onClick={() => setOpen(!open)}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" />
        </svg>
        <span className="btn-word">{label}</span>
        <Chevron />
      </button>
      <div id="school-settings-menu" className="now-menu settings-menu" role="region" aria-label={label} hidden={!open}>
        <ul className="now-list">
          {links.map((l) => (
            <li key={l.href}>
              <Link className="settings-link" href={l.href} aria-current={path === l.href || path.startsWith(`${l.href}/`) ? "page" : undefined}
                onClick={() => setOpen(false)}>{l.text}</Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Up to two letters for the account button: first and last name, else the email's first letter. */
export function initialsOf(name: string, email: string): string {
  const words = (name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (email || "?").slice(0, 1).toUpperCase();
}

/**
 * The account button at the right of the top bar (canvas NewPhone* boards):
 * a round initials button that opens who is signed in, which school, and
 * Sign out. Sign out is a full page load, so the server session goes too.
 */
export function AccountMenu({ name, email, school, label, signOut }: { name: string; email: string; school: string; label: string; signOut: string }) {
  const { open, setOpen, wrap, button } = useMenu();
  const path = usePathname() || "/";
  useEffect(() => { setOpen(false); }, [path, setOpen]);
  return (
    <div className="now-wrap account-wrap" ref={wrap}>
      <button ref={button} type="button" className="account-btn" aria-expanded={open} aria-controls="account-menu"
        aria-label={`${label}: ${name || email}`} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{initialsOf(name, email)}</span>
      </button>
      <div id="account-menu" className="now-menu settings-menu account-menu" role="region" aria-label={label} hidden={!open}>
        <div className="account-who">
          <strong>{name || email}</strong>
          {name && email ? <span>{email}</span> : null}
          {school ? <span>{school}</span> : null}
        </div>
        <a className="settings-link account-out" href="/auth/logout">{signOut}</a>
      </div>
    </div>
  );
}
