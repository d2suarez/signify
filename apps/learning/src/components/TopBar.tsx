import Link from "next/link";
import type { ReactNode } from "react";
import { readMe, myClasses } from "@/lib/auth";
import { lang, myPrefs, isPolicyManager, isSchoolAdmin } from "@/lib/access";
import { roleInClass } from "@/lib/courses";
import { dict } from "@/lib/i18n";
import { navFor, schoolSettingsFor } from "@/lib/nav";
import { ltiToolMode } from "@/lib/lti-switch";
import { myUnread } from "@/lib/message-access";
import Supports from "./Supports";
import LockdownFinish from "./LockdownFinish";
import CourseDrawer, { type DrawerWords } from "./CourseDrawer";
import { MainNav, SchoolSettingsMenu, AccountMenu, type NavWords } from "./MainNav";

const DRAWER_KEYS = ["cdButton", "cdTitle", "cdHint", "cdFilter", "cdNoMatch", "cdLoading", "cdFailed", "cdHere", "cdGoHome", "close", "tryAgain",
  "teaching", "learning", "clubsTitle", "yourChildren", "seeAllWork", "liveNow", "joinLive", "liveNowJoin", "covering", "clubSponsors", "clubLabel",
  "noCourses", "childrenFailed"] as const;
const NAV_KEYS = ["navMain", "navNow", "navNowLive", "navNowLiveTitle", "navNowQuietTitle", "navNowNothing", "navNowToday", "navNowRecent",
  "navNowPresent", "navNowJoin", "navNowOpen", "navNowOpenLesson", "navNowLiveSub", "navNowSlide", "navSettings", "bellClock", "cdLoading", "cdFailed", "tryAgain"] as const;

export function Marks() {
  return (
    <span className="marks" aria-hidden="true">
      <span className="shape s-circle" style={{ width: 10, height: 10 }} />
      <span className="shape s-square" style={{ width: 10, height: 10 }} />
      <span className="shape s-tri" style={{ width: 10, height: 10 }} />
      <span className="shape s-arch" style={{ width: 10, height: 10 }} />
    </span>
  );
}

/**
 * One top bar on every page (the redesign): the role's tabs on the left
 * (Now, Home, Planner, Grading for a teacher; see lib/nav.ts), My classes,
 * reading supports, for admins School settings, and the account button
 * (who is signed in, Sign out) on the right. `crumbs`
 * (where a page is deeper than its tab) sit in a slim line under the bar.
 * `below` sits under the bar and stays with it (the class header, the
 * preview banner).
 */
export async function TopBar({ crumbs, right, below }: { crumbs?: ReactNode; right?: ReactNode; below?: ReactNode }) {
  const me = await readMe();
  const d = dict(await lang());
  const supports = me ? <Supports initial={await myPrefs()} d={d} /> : null;
  // In the locked browser (lockdown.ts): no way to anywhere else, only Finish.
  if (me?.lockdown) {
    return (
      <header className="top" data-lockdown="">
        <div className="top-in">
          <span className="brand"><Marks /><span className="brand-name">Learning</span></span>
          <span className="spacer" />
          {supports}
          <span>{me.name}</span>
          <LockdownFinish label={d.ldFinish} confirmText={d.ldFinishConfirm} />
        </div>
      </header>
    );
  }
  let nav = null;
  const admin = !!me && isSchoolAdmin(me);
  const policy = !!me && isPolicyManager(me);
  if (me) {
    const { classes } = await myClasses();
    const roles = new Set(classes.map(roleInClass));
    nav = navFor({ teaches: roles.has("teacher"), learns: roles.has("student"), parent: me.role === "guardian", admin, policy });
  }
  const unread = me ? await myUnread() : 0;
  const badges = unread ? { "/messages": { n: unread, label: d.msgUnreadN.replace("{n}", String(unread)) } } : undefined;
  const settings = nav?.settings
    ? [...schoolSettingsFor({ admin, policy }), ...(admin && ltiToolMode() ? [{ href: "/school/lti", word: "ltiTitle" as const }] : [])].map((s) => ({ href: s.href, text: d[s.word] }))
    : [];
  return (
    <header className="top">
      <div className="top-in">
        <Link href="/" className="brand">
          <Marks />
          <span className="brand-name">Learning</span>
          <span className="sr-only">Signify Learning</span>
        </Link>
        {nav && (
          <MainNav tabs={nav.tabs} now={nav.now}
            w={Object.fromEntries(NAV_KEYS.map((k) => [k, d[k]])) as NavWords}
            words={Object.fromEntries(nav.tabs.map((t) => [t.word, d[t.word]]))} badges={badges} />
        )}
        <span className="spacer" />
        {/* Every class, club and child, from any page (asked for when it opens). */}
        {me && <CourseDrawer w={Object.fromEntries(DRAWER_KEYS.map((k) => [k, d[k]])) as DrawerWords} />}
        {settings.length > 0 && <SchoolSettingsMenu label={d.navSettings} links={settings} />}
        {supports}
        {me && <AccountMenu name={me.name} email={me.email} school={me.tenantName} label={d.yourAccount} signOut={d.signOut} />}
        {right}
      </div>
      {crumbs ? <div className="top-crumbs"><nav className="crumbs" aria-label={d.whereYouAre}>{crumbs}</nav></div> : null}
      {below}
    </header>
  );
}
