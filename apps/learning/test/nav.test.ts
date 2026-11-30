import { test } from "node:test";
import assert from "node:assert/strict";
import { navFor, tabIsCurrent, SCHOOL_SETTINGS } from "../src/lib/nav";
import { dict } from "../src/lib/i18n";

const hrefs = (p: Parameters<typeof navFor>[0]) => navFor(p).tabs.map((t) => t.href);
const none = { teaches: false, learns: false, parent: false, admin: false };

test("nav: each role gets its own tabs (the redesign's one top bar)", () => {
  assert.deepEqual(hrefs({ ...none, teaches: true }), ["/", "/planner", "/grading", "/messages"]);
  assert.deepEqual(hrefs({ ...none, learns: true }), ["/", "/grades", "/week", "/messages"]);
  assert.deepEqual(hrefs({ ...none, parent: true }), ["/", "/grades", "/week", "/messages"]);
  assert.deepEqual(hrefs({ ...none, admin: true }), ["/", "/school/attendance", "/school/plans", "/messages"]);
  assert.deepEqual(hrefs({ ...none, admin: true, teaches: true }), ["/", "/school/attendance", "/school/plans", "/grading", "/messages"]);
  // A teacher who also has a child: their teacher tabs, no This week duplicate.
  assert.deepEqual(hrefs({ ...none, teaches: true, parent: true }), ["/", "/planner", "/grading", "/messages"]);
  // Someone with no classes and no children still has Home and Messages.
  assert.deepEqual(hrefs(none), ["/", "/messages"]);
});

test("nav: parents get no Now tab and no Desk tools; everyone else does", () => {
  assert.equal(navFor({ ...none, parent: true }).now, false);
  assert.equal(navFor({ ...none, parent: true }).tools, false);
  assert.equal(navFor({ ...none, learns: true }).now, true);
  assert.equal(navFor({ ...none, teaches: true, parent: true }).tools, true);
  assert.equal(navFor({ ...none, admin: true }).settings, true);
  assert.equal(navFor({ ...none, teaches: true }).settings, false);
});

test("nav: the current tab follows the page", () => {
  const [home, planner, grading] = navFor({ ...none, teaches: true }).tabs;
  assert.equal(tabIsCurrent(home, "/"), true);
  assert.equal(tabIsCurrent(home, "/planner"), false);
  assert.equal(tabIsCurrent(planner, "/planner"), true);
  assert.equal(tabIsCurrent(planner, "/plannerx"), false);
  assert.equal(tabIsCurrent(grading, "/assignments/abc/grade"), true);
  assert.equal(tabIsCurrent(grading, "/assignments/abc"), false);
  const messages = navFor({ ...none, teaches: true }).tabs.at(-1)!;
  assert.equal(messages.href, "/messages");
  assert.equal(tabIsCurrent(messages, "/messages"), true);
  assert.equal(tabIsCurrent(home, "/messages"), false);
});

test("i18n: the top bar, Now strip and Grading strings have Spanish", () => {
  const en = dict("en"), es = dict("es");
  const keys = Object.keys(en).filter((k) => /^(nav|nowStrip|upNext|msg|pg[A-Z]|grading(Title|Hint|Empty|Count|Open|Due)$)/.test(k)) as (keyof typeof en)[];
  assert.ok(keys.length >= 30);
  for (const k of keys) assert.notEqual(es[k], en[k], `${k} has no Spanish`);
  for (const s of SCHOOL_SETTINGS) assert.ok(en[s.word] && es[s.word], s.word);
});

test("tools drawer: on planner, gradebook and grading one student; not while presenting or previewing", async () => {
  const { hasRail } = await import("../src/lib/rail-paths");
  for (const p of ["/", "/planner", "/courses/c1/gradebook", "/assignments/a1/grade", "/courses/c1/planner", "/grading"]) assert.equal(hasRail(p), true, p);
  for (const p of ["/lessons/l1/present", "/lessons/l1/edit", "/lessons/l1/project", "/courses/c1/live", "/preview/x", "/lti/launch", "/files/f1", "/dev/as/teacher"]) assert.equal(hasRail(p), false, p);
});
