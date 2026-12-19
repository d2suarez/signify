import type { Key } from "./i18n";

/**
 * The top bar's tabs for one person (the redesign's "one top bar
 * everywhere", canvas UpnJUtjF478HuVbrEtgRoF). Pure, so tests can check
 * every role. A tab is added only once its page exists.
 *
 *   teacher  Now · Home · Planner · Grading · Messages
 *   student  Now · Home · Grades · This week · Messages
 *   parent   Home · Grades · This week · Messages   (no Now, no Desk tools)
 *   admin    Now · Home · Attendance · Planner (school weekly plans), and
 *            Grading too when they also teach, then Messages; School settings on the right
 */
export type NavTab = { href: string; word: Key; match: string[] };
export type NavPerson = { teaches: boolean; learns: boolean; parent: boolean; admin: boolean;
  /** Holds "Manage grading policy" without being an admin: School settings shows the grading and standards pages only. */
  policy?: boolean };
export type Nav = { tabs: NavTab[]; now: boolean; tools: boolean; settings: boolean };

const HOME: NavTab = { href: "/", word: "navHome", match: ["/"] };
export const MESSAGES: NavTab = { href: "/messages", word: "navMessages", match: ["/messages"] };

export function navFor(p: NavPerson): Nav {
  const tabs: NavTab[] = [HOME];
  if (p.admin) {
    tabs.push({ href: "/school/attendance", word: "navAttendance", match: ["/school/attendance"] });
    tabs.push({ href: "/school/plans", word: "planner", match: ["/school/plans"] });
    if (p.teaches) tabs.push({ href: "/grading", word: "navGrading", match: ["/grading", "/assignments/*/grade"] });
  } else if (p.teaches) {
    tabs.push({ href: "/planner", word: "planner", match: ["/planner"] });
    tabs.push({ href: "/grading", word: "navGrading", match: ["/grading", "/assignments/*/grade"] });
  }
  if ((p.learns || p.parent) && !p.teaches && !p.admin) {
    tabs.push({ href: "/grades", word: "grades", match: ["/grades"] });
    tabs.push({ href: "/week", word: "thisWeek", match: ["/week"] });
  }
  // Messages (Phase 5): everyone, last; the count of new conversations rides on it.
  tabs.push(MESSAGES);
  const onlyParent = p.parent && !p.teaches && !p.learns && !p.admin;
  return { tabs, now: !onlyParent, tools: !onlyParent, settings: p.admin || !!p.policy };
}

/** The School settings menu for one person: all of it for an admin, the grading and standards pages for someone who manages grading policy. */
export function schoolSettingsFor(p: Pick<NavPerson, "admin" | "policy">): typeof SCHOOL_SETTINGS {
  return p.admin ? SCHOOL_SETTINGS : p.policy ? SCHOOL_SETTINGS.filter((s) => s.href.startsWith("/school/grading") || s.href === "/school/standards") : [];
}

/** Whether `path` is this tab's page (or one under it). `*` matches one path part. */
export function tabIsCurrent(tab: NavTab, path: string): boolean {
  return tab.match.some((m) => {
    if (m === "/") return path === "/";
    const re = new RegExp(`^${m.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]+")}(/|$)`);
    return re.test(path);
  });
}

/** School settings menu (admins): every school-wide setting page, in one place. */
export const SCHOOL_SETTINGS: { href: string; word: Key }[] = [
  { href: "/school/periods", word: "periods" },
  { href: "/school/bell", word: "bellTitle" },
  { href: "/school/grading/plans", word: "gpTitle" },
  { href: "/school/grading", word: "gradingSetupLink" },
  { href: "/school/widgets", word: "wgSchoolLink" },
  { href: "/school/tools", word: "toolsTitle" },
  { href: "/school/standards", word: "navSchoolStandards" },
  { href: "/school/activity", word: "activityTitle" },
];
