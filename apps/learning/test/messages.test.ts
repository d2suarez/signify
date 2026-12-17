import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { openPglite, migrate, useDb, type Db } from "../src/lib/db";
import { NO_CONTACTS, devContacts, type MessageContacts } from "../src/lib/roster";
import { reachable, canStart, canSend, canRead, canWriteOffice, pickGroups, cleanBody, checkHours, clockText, MAX_BODY } from "../src/lib/message-rules";
import {
  startDirect, startOffice, send, inbox, unreadCount, markRead, loadConv, shapeOf, messagesOf, claim, assign, release, setDone,
  officeCounts, flag, logView, viewsOf, reviewList, flaggedWaiting, saveHours, hoursFor, openedRecently,
} from "../src/lib/messages";

// Messages (redesign Phase 5, migration 046): who may message whom, and the
// school keeps everything.

let db: Db;
before(async () => {
  db = await openPglite("memory://");
  await migrate(db, path.join(__dirname, "..", "migrations"));
  useDb(db);
});
after(() => db.close());

const SCHOOL = "t-school";
const cls = (id: string, name: string, child?: string) => ({ id, name, ...(child ? { child_id: child } : {}) });

// One small school, as Signify ID would answer each person.
const student: MessageContacts = { ...NO_CONTACTS, kind: "student", teachers: [{ id: "tch", display_name: "Ms Teacher", classes: [cls("k1", "Biology")] }] };
const parent: MessageContacts = { ...NO_CONTACTS, kind: "parent", office: true, teachers: [{ id: "tch", display_name: "Ms Teacher", classes: [cls("k1", "Biology", "stu")] }] };
const teacher: MessageContacts = {
  ...NO_CONTACTS, kind: "staff", office: true,
  students: [{ id: "stu", display_name: "Sam Student", classes: [cls("k1", "Biology")] }, { id: "stu2", display_name: "Tia Student", classes: [cls("k1", "Biology")] }],
  parents: [{ id: "par", display_name: "Pat Parent", children: [{ id: "stu", display_name: "Sam Student" }] }],
  staff: [{ id: "off", display_name: "Olive Office", role: "staff", role_label: "Support staff", office_team: true }],
};
const office: MessageContacts = { ...NO_CONTACTS, kind: "staff", office: true, office_team: true, staff: [{ id: "tch", display_name: "Ms Teacher" }] };

const V = (userId: string, name: string) => ({ tenantId: SCHOOL, userId, name });

test("rules: a student may message only their own teachers, one at a time", () => {
  assert.deepEqual([...reachable(student).keys()], ["tch"]);
  assert.equal(canStart(student, "stu", ["tch"]).ok, true);
  assert.deepEqual(canStart(student, "stu", ["stu2"]), { ok: false, problem: "notAllowed" }, "never another student");
  assert.deepEqual(canStart(student, "stu", ["par"]), { ok: false, problem: "notAllowed" }, "never a parent");
  assert.equal(canWriteOffice(student), false, "never the office");
  assert.deepEqual(canStart(student, "stu", []), { ok: false, problem: "nobody" });
  assert.deepEqual(canStart(student, "stu", ["stu"]), { ok: false, problem: "nobody" }, "not themselves");
});

test("rules: a parent may message their children's teachers and the office, nobody else", () => {
  assert.equal(canStart(parent, "par", ["tch"]).ok, true);
  assert.deepEqual(canStart(parent, "par", ["stu"]), { ok: false, problem: "notAllowed" });
  assert.deepEqual(canStart(parent, "par", ["off"]), { ok: false, problem: "notAllowed" }, "staff only through the office");
  assert.equal(canWriteOffice(parent), true);
  const g = pickGroups(parent, new Map([["stu", "Sam Student"]]));
  assert.deepEqual(g.map((x) => [x.titleWord, x.title, x.people.map((p) => p.id)]), [["pgTeachersOf", "Sam Student", ["tch"]]]);
});

test("rules: a teacher may message their students, those students' parents and staff; a student stays alone with staff", () => {
  for (const id of ["stu", "par", "off"]) assert.equal(canStart(teacher, "tch", [id]).ok, true, id);
  assert.deepEqual(canStart(teacher, "tch", ["stranger"]), { ok: false, problem: "notAllowed" });
  assert.deepEqual(canStart(teacher, "tch", ["stu", "stu2"]), { ok: false, problem: "studentAlone" }, "never two students together");
  assert.deepEqual(canStart(teacher, "tch", ["stu", "par"]), { ok: false, problem: "studentAlone" }, "a student's words go only to teachers");
  assert.equal(canStart(teacher, "tch", ["par", "off"]).ok, true, "parents and staff together is fine");
  assert.deepEqual(canStart(teacher, "tch", Array.from({ length: 11 }, (_, i) => `x${i}`)), { ok: false, problem: "many" });
  assert.deepEqual(pickGroups(teacher).map((g) => g.titleWord), ["pgStudents", "pgParents", "pgStaff"]);
  assert.equal(reachable(teacher).get("par")?.childId, "stu");
});

test("rules: sending re-checks every person live; the office answers office conversations", () => {
  const direct = { kind: "direct" as const, createdBy: "stu", people: [{ userId: "stu", kind: "student" as const }, { userId: "tch", kind: "staff" as const }] };
  assert.equal(canSend(student, "stu", direct), true);
  assert.equal(canSend(teacher, "tch", direct), true);
  assert.equal(canSend({ ...teacher, students: [] }, "tch", direct), false, "a teacher no longer teaching the student can't write");
  assert.equal(canSend({ ...student, teachers: [] }, "stu", direct), false, "nor can the student once moved out");
  assert.equal(canSend(teacher, "off", direct), false, "someone not in it can't write");
  assert.equal(canRead(office, "off", direct), false, "the office team can't read a direct conversation");
  const toOffice = { kind: "office" as const, createdBy: "par", people: [{ userId: "par", kind: "parent" as const }] };
  assert.equal(canSend(parent, "par", toOffice), true);
  assert.equal(canSend(office, "off", toOffice), true);
  assert.equal(canRead(office, "off", toOffice), true);
  assert.equal(canSend(teacher, "tch", toOffice), false, "a teacher is not the office");
  assert.equal(canRead(teacher, "tch", toOffice), false);
});

test("rules: bodies, hours, clock; dev contacts follow the same rules", () => {
  assert.equal(cleanBody("  hi \r\n there \u0007 "), "hi \n there");
  assert.equal(cleanBody("   "), null);
  assert.equal(cleanBody("x".repeat(MAX_BODY + 5))!.length, MAX_BODY);
  assert.deepEqual(checkHours({ replyWithin: "two", quietFrom: "17:30", quietTo: "06:45", quietWeekends: "on" }), { replyWithin: "two", quietFrom: "17:30", quietTo: "06:45", quietWeekends: true });
  assert.equal(checkHours({ replyWithin: "week", quietFrom: "17:30", quietTo: "06:45" }), null);
  assert.equal(checkHours({ replyWithin: "day", quietFrom: "25:00", quietTo: "06:45" }), null);
  assert.equal(clockText("18:00", "en"), "6:00 pm");
  assert.equal(clockText("00:30", "en"), "12:30 am");
  assert.equal(clockText("18:00", "es"), "18:00");
  assert.equal(canWriteOffice(devContacts("student", "dev-student-0000")), false);
  assert.deepEqual([...reachable(devContacts("student", "dev-student-0000")).keys()], ["dev-teacher-0000"]);
  assert.equal(canStart(devContacts("guardian", "dev-guardian-0000"), "dev-guardian-0000", ["dev-student-0000"]).ok, false);
  assert.equal(devContacts("admin", "dev-admin-0000").office_team, true);
});

test("store: a conversation is reused for the same people, unread counts, read receipts", async () => {
  const id = await startDirect(V("stu", "Sam Student"), "student", [reachable(student).get("tch")!], null, "Can I hand it in tomorrow?");
  const again = await startDirect(V("stu", "Sam Student"), "student", [reachable(student).get("tch")!], null, "Also, thank you!");
  assert.equal(again, id, "the same two people keep one conversation");
  assert.equal(await unreadCount(V("tch", "Ms Teacher"), false), 1);
  assert.equal(await unreadCount(V("stu", "Sam Student"), false), 0, "your own messages are not new to you");
  let box = await inbox(V("tch", "Ms Teacher"), { officeTeam: false });
  assert.equal(box.length, 1);
  assert.equal(box[0].unread, true);
  assert.equal(box[0].last?.body, "Also, thank you!");
  await markRead(V("tch", "Ms Teacher"), id, false);
  assert.equal(await unreadCount(V("tch", "Ms Teacher"), false), 0);
  await send(V("tch", "Ms Teacher"), id, "Yes, by Friday.", false);
  box = await inbox(V("stu", "Sam Student"), { officeTeam: false });
  assert.equal(box[0].unread, true);
  assert.deepEqual((await messagesOf(SCHOOL, id)).map((m) => m.senderId), ["stu", "stu", "tch"]);
  assert.equal((await inbox(V("par", "Pat Parent"), { officeTeam: false })).length, 0, "nobody else sees it");
  assert.equal((await inbox(V("stu", "x"), { officeTeam: false, q: "friday" })).length, 1, "search finds words");
  assert.equal((await inbox(V("stu", "x"), { officeTeam: false, q: "nothing like this" })).length, 0);
  assert.equal(await loadConv("other-school", id), null, "another school never sees it");
  const loaded = await loadConv(SCHOOL, id);
  assert.equal(canSend(teacher, "tch", shapeOf(loaded!.conv, loaded!.people)), true);
});

test("store: the school keeps every message (no delete, no edit, no changed log)", async () => {
  const [m] = await db.query("SELECT id, conversation_id FROM messages LIMIT 1");
  await assert.rejects(db.query("DELETE FROM messages WHERE id = $1", [m.id]), /never deleted/);
  await assert.rejects(db.query("UPDATE messages SET body = 'changed' WHERE id = $1", [m.id]), /never edited/);
  await assert.rejects(db.query("DELETE FROM conversations WHERE id = $1", [m.conversation_id]), /never deleted/);
  await logView(V("adm", "Ada Admin"), String(m.conversation_id), "opened");
  await assert.rejects(db.query("DELETE FROM message_views"), /never deleted/);
  await assert.rejects(db.query("UPDATE message_views SET viewer_name = 'nobody'"), /never changed/);
});

test("store: the office inbox: claim, assign, put back, done, reopened by a new message", async () => {
  const id = await startOffice(V("par", "Pat Parent"), "parent", { id: "stu", name: "Sam Student" }, "Sam leaves at 1:30 today.");
  const olive = V("off", "Olive Office");
  assert.equal(await unreadCount(olive, true), 1, "new to the office team");
  assert.equal(await unreadCount(olive, false), 0, "not to anyone else");
  assert.deepEqual(await officeCounts(SCHOOL, "2026-11-30"), { open: 1, taken: 0, doneToday: 0 });
  await claim(olive, id);
  assert.equal((await loadConv(SCHOOL, id))!.claim?.claimedName, "Olive Office");
  assert.equal(await unreadCount(V("adm", "Ada Admin"), true), 0, "someone else has it, so it isn't new to the rest of the team");
  await assign(V("adm", "Ada Admin"), id, { id: "adm2", name: "Abe Attendance" });
  const c = (await loadConv(SCHOOL, id))!.claim!;
  assert.deepEqual([c.claimedName, c.how], ["Abe Attendance", "assigned"]);
  await release(olive, id);
  assert.equal((await loadConv(SCHOOL, id))!.claim?.claimedBy, null);
  await send(olive, id, "Thanks, we have it.", true);
  const after = await loadConv(SCHOOL, id);
  assert.equal(after!.claim?.claimedName, "Olive Office", "answering takes an unclaimed one");
  assert.equal((await messagesOf(SCHOOL, id)).at(-1)!.asOffice, true);
  assert.equal((await inbox(V("par", "Pat Parent"), { officeTeam: false })).find((i) => i.conv.id === id)!.unread, true, "the parent sees the office's answer as new");
  await setDone(olive, id, true);
  assert.notEqual((await loadConv(SCHOOL, id))!.claim?.doneAt, null);
  await send(V("par", "Pat Parent"), id, "One more thing.", false);
  assert.equal((await loadConv(SCHOOL, id))!.claim?.doneAt, null, "a new message from the parent reopens it");
});

test("store: flags, the review list (no words) and the view log; teacher hours", async () => {
  const id = await startDirect(V("tch", "Ms Teacher"), "staff", [reachable(teacher).get("stu2")!], null, "See me after class.");
  await flag(V("stu2", "Tia Student"), id, "Worried about this");
  assert.equal(await flaggedWaiting(SCHOOL), 1);
  const list = await reviewList(SCHOOL, { flagged: true });
  assert.deepEqual(list.map((r) => [r.conv.id, r.count, r.people.map((p) => p.name).sort()]), [[id, 1, ["Ms Teacher", "Tia Student"]]]);
  assert.ok(!JSON.stringify(list).includes("See me after class"), "the list never carries the words");
  assert.equal((await reviewList(SCHOOL, { q: "tia" })).length, 1);
  const adm = V("adm", "Ada Admin");
  assert.equal(await openedRecently(adm, id), false);
  await logView(adm, id, "opened");
  assert.equal(await openedRecently(adm, id), true);
  await logView(adm, id, "reviewed");
  assert.equal(await flaggedWaiting(SCHOOL), 0);
  assert.deepEqual((await viewsOf(SCHOOL, id)).map((v) => [v.viewerName, v.action]), [["Ada Admin", "reviewed"], ["Ada Admin", "opened"], ["Tia Student", "flagged"]]);
  // Entries written at the very same time still read newest first.
  await db.query(`INSERT INTO message_views (tenant_id, conversation_id, viewer_id, viewer_name, action, at)
    SELECT $1, $2, 'adm', 'Same time ' || n, 'opened', '2030-01-01T00:00:00Z' FROM generate_series(1, 5) AS n ORDER BY n`, [SCHOOL, id]);
  assert.deepEqual((await viewsOf(SCHOOL, id)).slice(0, 5).map((v) => v.viewerName), [5, 4, 3, 2, 1].map((n) => `Same time ${n}`));
  assert.equal((await hoursFor(SCHOOL, "tch")).replyWithin, "day");
  await saveHours(SCHOOL, "tch", { replyWithin: "same", quietFrom: "17:00", quietTo: "08:00", quietWeekends: false });
  assert.deepEqual(await hoursFor(SCHOOL, "tch"), { replyWithin: "same", quietFrom: "17:00", quietTo: "08:00", quietWeekends: false });
});

test("view: titles, tags, filters, day lines and read receipts", async () => {
  const { convTitle, convTag, matchesFilter, asFilter, withDays, relDay, readUpTo, snippet } = await import("../src/lib/messages-view");
  const conv = (o: Partial<import("../src/lib/messages").Conv> = {}) => ({ id: "c", kind: "direct" as const, aboutStudentId: null, aboutStudentName: null, createdBy: "a", createdAt: "", lastMessageAt: "",
    flaggedAt: null, flaggedByName: null, flagReason: null, flagReviewedAt: null, flagReviewedName: null, ...o });
  const P = (userId: string, name: string, kind: "student" | "parent" | "staff" | "office", lastReadAt: string | null = null) => ({ userId, name, kind, lastReadAt });
  const direct = { conv: conv(), people: [P("tch", "Ms Teacher", "staff"), P("par", "Pat Parent", "parent")] };
  assert.equal(convTitle(direct, "tch", "School office"), "Pat Parent");
  assert.equal(convTag(direct, "tch"), "parent");
  assert.equal(matchesFilter(direct, "tch", "parent"), true);
  assert.equal(matchesFilter(direct, "tch", "student"), false);
  assert.equal(matchesFilter(direct, "tch", "staff"), false);
  const office = { conv: conv({ kind: "office", createdBy: "par", aboutStudentId: "stu" }), people: [P("par", "Pat Parent", "parent"), P("off", "Olive", "office")] };
  assert.equal(convTitle(office, "par", "School office"), "School office", "the parent writes to the office");
  assert.equal(convTitle(office, "off", "School office"), "Pat Parent", "the office sees who wrote");
  assert.equal(convTag(office, "off"), "office");
  assert.equal(matchesFilter(office, "off", "office"), true);
  assert.equal(matchesFilter(office, "par", "all", "stu"), true);
  assert.equal(matchesFilter(office, "par", "all", "other-child"), false);
  assert.equal(convTag({ ...direct, conv: conv({ flaggedAt: "x" }) }, "tch"), "flagged");
  assert.equal(asFilter("nonsense"), "all");
  const msgs = [
    { id: "1", senderId: "tch", senderName: "T", asOffice: false, body: "a", createdAt: "2026-11-29T15:00:00Z" },
    { id: "2", senderId: "par", senderName: "P", asOffice: false, body: "b", createdAt: "2026-11-30T04:30:00Z" }, // 11:30 pm the 29th in New York
    { id: "3", senderId: "tch", senderName: "T", asOffice: false, body: "c", createdAt: "2026-11-30T15:00:00Z" },
  ];
  assert.deepEqual(withDays(msgs).map((x) => ("day" in x ? x.day : x.msg.id)), ["2026-11-29", "1", "2", "2026-11-30", "3"]);
  assert.equal(relDay("2026-11-30", "2026-11-30"), "today");
  assert.equal(relDay("2026-11-29", "2026-11-30"), "yesterday");
  assert.equal(relDay("2026-11-20", "2026-11-30"), "2026-11-20");
  assert.equal(readUpTo(msgs, [P("tch", "T", "staff"), P("par", "P", "parent", "2026-11-30T15:00:01Z")], "tch"), "3");
  assert.equal(readUpTo(msgs, [P("tch", "T", "staff"), P("par", "P", "parent", "2026-11-30T10:00:00Z")], "tch"), null);
  assert.equal(snippet("a\n\n b   c"), "a b c");
});
