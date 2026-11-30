import { test } from "node:test";
import assert from "node:assert/strict";
import { asFocus, byPeriod, dayTiles, focusPeople, periodStatus, plansGrid, settingsSections, uncovered, type DayClass } from "../src/lib/school-admin";
import { dict } from "../src/lib/i18n";
import type { BellPeriod } from "../src/lib/bell";

const cls = (id: string, name: string, taken: boolean, people: DayClass["notPresent"] = []): DayClass => {
  const counts = { present: taken ? 10 : 0, absent: 0, tardy: 0, excused: 0 };
  for (const p of people) counts[p.status]++;
  return { courseId: id, name, teacher: "T", taken, counts, notPresent: people };
};

test("settings sections: LTI only while tool mode is on; every word exists in both languages", () => {
  assert.ok(!settingsSections(false).some((s) => s.id === "lti"));
  assert.ok(settingsSections(true).some((s) => s.id === "lti"));
  assert.equal(settingsSections(false)[0].href, "/school/periods");
  const en = dict("en"), es = dict("es");
  for (const s of settingsSections(true)) {
    assert.ok(en[s.word] && en[s.sub], s.id);
    assert.notEqual(es[s.sub], en[s.sub], `${s.id} has Spanish`);
  }
});

test("period status by date", () => {
  const p = { startsOn: "2026-10-13", endsOn: "2026-12-19" };
  assert.equal(periodStatus(p, "2026-11-27"), "now");
  assert.equal(periodStatus(p, "2026-10-13"), "now");
  assert.equal(periodStatus(p, "2026-12-20"), "closed");
  assert.equal(periodStatus(p, "2026-10-01"), "upcoming");
});

test("attendance tiles and the people behind them", () => {
  const classes = [
    cls("a", "Algebra", true, [{ name: "Zoe", status: "absent", note: "" }, { name: "Ann", status: "tardy", note: "bus" }]),
    cls("b", "Bible", true, [{ name: "Ann", status: "excused", note: "dentist" }]),
    cls("c", "Chem", false),
  ];
  assert.deepEqual(dayTiles(classes), { taken: 2, of: 3, absent: 2, excused: 1, tardy: 1 });
  assert.deepEqual(focusPeople(classes, "absent").map((p) => `${p.name}/${p.className}`), ["Ann/Bible", "Zoe/Algebra"]);
  assert.deepEqual(focusPeople(classes, "tardy").map((p) => p.note), ["bus"]);
  assert.equal(asFocus("tardy"), "tardy");
  assert.equal(asFocus("nope"), "notTaken");
});

test("attendance by bell period, classes with no period last, empty periods left out", () => {
  const bell: BellPeriod[] = [
    { id: "p2", name: "Period 2", startsAt: "09:00", endsAt: "09:50", position: 1 },
    { id: "p1", name: "Period 1", startsAt: "08:00", endsAt: "08:50", position: 0 },
    { id: "p3", name: "Period 3", startsAt: "10:00", endsAt: "10:50", position: 2 },
  ];
  const classes = [cls("a", "A", true), cls("b", "B", false), cls("c", "C", true), cls("d", "D", false)];
  const of = new Map([["a", bell[1]], ["b", bell[1]], ["c", bell[0]]]);
  const rows = byPeriod(classes, of, bell, "None", (p) => (p.id === "p1" ? "over" : "now"));
  assert.deepEqual(rows.map((r) => [r.name, r.taken, r.of, r.state]), [["Period 1", 1, 2, "over"], ["Period 2", 1, 1, "now"], ["None", 0, 1, null]]);
  assert.equal(byPeriod(classes, new Map(), [], "None", null).length, 1);
});

test("plans grid: titles per day, capped, and classes with nothing", () => {
  const days = ["2026-11-23", "2026-11-24"];
  const day = (d: string, titles: string[]) => ({ day: d, lessons: titles.map((t, i) => ({ id: String(i), title: t, href: "" })), materials: [], due: [], standards: [], presentation: null });
  const weeks = [
    { userId: "u1", name: "Ms A", empty: false, classes: [
      { courseId: "c1", name: "Alg", empty: false, days: [day(days[0], ["L1", "L2", "L3"]), day(days[1], [])] },
      { courseId: "c2", name: "Geo", empty: true, days: [day(days[0], []), day(days[1], [])] },
    ] },
    { userId: "u2", name: "Mr B", empty: true, classes: [] },
  ];
  const g = plansGrid(weeks, days);
  assert.deepEqual(g[0].cells[0], { day: days[0], titles: ["L1", "L2"], more: 1, count: 3 });
  assert.equal(g[0].cells[1].count, 0);
  assert.equal(g[1].empty, true);
  assert.deepEqual(uncovered(weeks).map((x) => x.name), ["Geo"]);
});
