import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { openPglite, migrate, useDb, type Db } from "../src/lib/db";
import { myCourses } from "../src/lib/courses";
import { checkBell, periodState, nextByBell, spanText, schoolClock } from "../src/lib/bell";
import { listBell, saveBell, setClassPeriod, periodsOf } from "../src/lib/bell-store";

// Bell schedule (Phase 4n, migration 045).

let db: Db;
before(async () => {
  db = await openPglite("memory://");
  await migrate(db, path.join(__dirname, "..", "migrations"));
  useDb(db);
});
after(() => db.close());

test("bell: rows are checked, empty rows skipped, sorted by start; overlaps and bad times refused", () => {
  const r = checkBell([{ name: "Period 2", startsAt: "09:00", endsAt: "09:50" }, { name: "", startsAt: "", endsAt: "" }, { name: " Period 1 ", startsAt: "08:00", endsAt: "08:50" }]);
  assert.ok(r.ok);
  if (r.ok) assert.deepEqual(r.periods.map((p) => p.name), ["Period 1", "Period 2"]);
  assert.deepEqual(checkBell([{ name: "", startsAt: "08:00", endsAt: "09:00" }]), { ok: false, problem: "name", row: 0 });
  assert.deepEqual(checkBell([{ name: "A", startsAt: "8:00", endsAt: "09:00" }]), { ok: false, problem: "time", row: 0 });
  assert.deepEqual(checkBell([{ name: "A", startsAt: "09:00", endsAt: "09:00" }]), { ok: false, problem: "order", row: 0 });
  assert.deepEqual(checkBell([{ name: "A", startsAt: "08:00", endsAt: "09:00" }, { name: "B", startsAt: "08:30", endsAt: "09:30" }]), { ok: false, problem: "overlap", row: 1 });
  assert.equal((checkBell(Array.from({ length: 21 }, (_, i) => ({ name: `P${i}`, startsAt: "08:00", endsAt: "08:01" }))) as { problem: string }).problem, "many");
});

test("bell: now / later / over, the next class by its period, spans in words", () => {
  const p = { startsAt: "10:00", endsAt: "10:45" };
  assert.equal(periodState(p, "09:59"), "later");
  assert.equal(periodState(p, "10:00"), "now");
  assert.equal(periodState(p, "10:45"), "over");
  const items = [{ id: "a", period: { startsAt: "13:00", endsAt: "13:45" } }, { id: "b", period: { startsAt: "11:00", endsAt: "11:45" } }, { id: "c", period: null }, { id: "d", period: { startsAt: "08:00", endsAt: "08:45" } }];
  assert.equal(nextByBell(items, "10:30")?.id, "b");
  assert.equal(nextByBell(items, "14:00"), null);
  assert.equal(spanText(p), "10:00 am–10:45 am");
  assert.equal(spanText({ startsAt: "12:30", endsAt: "13:15" }), "12:30 pm–1:15 pm");
  assert.equal(spanText(p, "es"), "10:00–10:45");
  assert.equal(schoolClock(new Date("2026-11-25T15:05:00Z")), "10:05");
});

test("bell: saving replaces the schedule (kept ids updated, missing ones archived), per school; classes point at a current period only", async () => {
  const [econ] = (await myCourses("school-a", [{ id: "i-1", name: "Econ", role: "teacher" }], "t1")).map((c) => c.id);
  assert.deepEqual(await saveBell("school-a", "admin", [{ name: "P1", startsAt: "08:00", endsAt: "08:50" }, { name: "P2", startsAt: "09:00", endsAt: "09:50" }]), { ok: true });
  const first = await listBell("school-a");
  assert.deepEqual(first.map((p) => p.name), ["P1", "P2"]);
  assert.equal(await setClassPeriod("school-a", econ, first[1].id), true);
  assert.equal((await periodsOf("school-a", [econ])).get(econ)?.name, "P2");
  // Another school sees nothing and can't use this school's period.
  assert.deepEqual(await listBell("school-b"), []);
  assert.equal(await setClassPeriod("school-b", econ, first[0].id), false);
  assert.equal(await setClassPeriod("school-a", econ, "00000000-0000-0000-0000-000000000000"), false);
  // Rename P1, drop P2: P2 is archived and the class no longer shows a period.
  assert.deepEqual(await saveBell("school-a", "admin", [{ id: first[0].id, name: "Period 1", startsAt: "08:05", endsAt: "08:55" }]), { ok: true });
  const second = await listBell("school-a");
  assert.deepEqual(second.map((p) => [p.id, p.name, p.startsAt]), [[first[0].id, "Period 1", "08:05"]]);
  assert.equal((await periodsOf("school-a", [econ])).size, 0);
  // A bad list writes nothing.
  assert.equal((await saveBell("school-a", "admin", [{ name: "X", startsAt: "09:00", endsAt: "08:00" }])).ok, false);
  assert.equal((await listBell("school-a")).length, 1);
  assert.equal(await setClassPeriod("school-a", econ, null), true);
});
