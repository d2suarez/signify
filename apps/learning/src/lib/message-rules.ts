import type { MessageContacts } from "./roster";

/**
 * Who may message whom (redesign Phase 5). Pure: the contacts come live from
 * Signify ID (roster.contactsFor), which applies the school's rules:
 *   students → only their own teachers (never another student, a parent or
 *              the office);
 *   parents  → their children's teachers and the office;
 *   staff    → their students, those students' parents, staff, the office.
 * Every send re-checks every other person in the conversation against the
 * sender's live contacts, so a teacher who stops teaching a student can no
 * longer write to them (or be written to).
 */

export type PersonKind = "student" | "parent" | "staff";
export type Person = { id: string; name: string; kind: PersonKind; sub: string; childId?: string };
export type ConvKind = "direct" | "office";
export type ConvShape = { kind: ConvKind; createdBy: string; people: { userId: string; kind: PersonKind | "office" }[] };

export const MAX_PEOPLE = 10;
export const MAX_BODY = 4000;

/** Everyone this person may write to, by id. */
export function reachable(c: MessageContacts): Map<string, Person> {
  const out = new Map<string, Person>();
  for (const t of c.teachers) {
    out.set(t.id, { id: t.id, name: t.display_name, kind: "staff", sub: [...new Set(t.classes.map((k) => k.name))].join(", "), childId: t.classes.find((k) => k.child_id)?.child_id });
  }
  for (const s of c.students) out.set(s.id, { id: s.id, name: s.display_name, kind: "student", sub: [...new Set(s.classes.map((k) => k.name))].join(", ") });
  for (const p of c.parents) {
    if (out.has(p.id)) continue;
    out.set(p.id, { id: p.id, name: p.display_name, kind: "parent", sub: p.children.map((k) => k.display_name).join(", "), childId: p.children[0]?.id });
  }
  for (const s of c.staff) if (!out.has(s.id)) out.set(s.id, { id: s.id, name: s.display_name, kind: "staff", sub: s.role_label || "" });
  return out;
}

export type StartProblem = "nobody" | "many" | "notAllowed" | "studentAlone";

/**
 * May this person start a conversation with these people? A conversation
 * that holds a student holds exactly that one student and staff, so a
 * student's words go only to their teachers (a teacher's "also tell the
 * parents" is a separate conversation with the parents).
 */
export function canStart(c: MessageContacts, me: string, ids: string[]): { ok: true; people: Person[] } | { ok: false; problem: StartProblem } {
  const want = [...new Set(ids.filter((id) => id && id !== me))];
  if (!want.length) return { ok: false, problem: "nobody" };
  if (want.length > MAX_PEOPLE) return { ok: false, problem: "many" };
  const can = reachable(c);
  const people: Person[] = [];
  for (const id of want) {
    const p = can.get(id);
    if (!p) return { ok: false, problem: "notAllowed" };
    people.push(p);
  }
  const students = people.filter((p) => p.kind === "student").length;
  if (students > 1 || (students === 1 && people.some((p) => p.kind === "parent"))) return { ok: false, problem: "studentAlone" };
  if (c.kind === "student" && people.length > 1) return { ok: false, problem: "studentAlone" };
  return { ok: true, people };
}

/** May this person write to the school office? (parents and staff; never students) */
export function canWriteOffice(c: MessageContacts): boolean {
  return c.kind !== "student" && c.office;
}

/** May this person read the conversation as one of its people (not as a reviewer)? */
export function canRead(c: MessageContacts, me: string, conv: ConvShape): boolean {
  if (conv.people.some((p) => p.userId === me && p.kind !== "office")) return true;
  return conv.kind === "office" && c.office_team;
}

/**
 * May this person send into the conversation now? Direct: they are in it and
 * may still reach every other person in it. Office: the person who wrote to
 * the office (while they still may), or anyone on the office team.
 */
export function canSend(c: MessageContacts, me: string, conv: ConvShape): boolean {
  if (conv.kind === "office") {
    if (c.office_team) return true;
    return conv.createdBy === me && canWriteOffice(c);
  }
  if (!conv.people.some((p) => p.userId === me && p.kind !== "office")) return false;
  const can = reachable(c);
  return conv.people.every((p) => p.userId === me || p.kind === "office" || can.has(p.userId));
}

/** Who to pick from in "New message", grouped the way the boards show it. */
export type PickGroup = { key: string; title: string; titleWord: "pgTeachersOf" | "pgYourTeachers" | "pgStudents" | "pgParents" | "pgStaff"; people: Person[] };

export function pickGroups(c: MessageContacts, childNames: Map<string, string> = new Map()): PickGroup[] {
  const can = reachable(c);
  const groups: PickGroup[] = [];
  if (c.kind === "student") {
    groups.push({ key: "teachers", title: "", titleWord: "pgYourTeachers", people: c.teachers.map((t) => can.get(t.id)!) });
  } else if (c.kind === "parent") {
    // one group per child: "<child>'s teachers"
    const byChild = new Map<string, Person[]>();
    for (const t of c.teachers) {
      for (const k of t.classes) {
        const child = k.child_id || "";
        const list = byChild.get(child) ?? [];
        const have = list.find((p) => p.id === t.id);
        if (have) { if (!have.sub.split(", ").includes(k.name)) have.sub += `, ${k.name}`; }
        else list.push({ id: t.id, name: t.display_name, kind: "staff", sub: k.name, childId: child || undefined });
        byChild.set(child, list);
      }
    }
    for (const [child, people] of byChild) groups.push({ key: `child:${child}`, title: childNames.get(child) || "", titleWord: "pgTeachersOf", people });
  } else if (c.kind === "staff") {
    if (c.students.length) groups.push({ key: "students", title: "", titleWord: "pgStudents", people: c.students.map((s) => can.get(s.id)!) });
    if (c.parents.length) groups.push({ key: "parents", title: "", titleWord: "pgParents", people: c.parents.map((p) => can.get(p.id)!).filter((p) => p.kind === "parent") });
    if (c.staff.length) groups.push({ key: "staff", title: "", titleWord: "pgStaff", people: c.staff.map((s) => can.get(s.id)!) });
  }
  return groups.filter((g) => g.people.length);
}

/** A message body as it is kept: trimmed, at most MAX_BODY characters, null when empty. */
export function cleanBody(raw: unknown): string | null {
  const s = String(raw ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim();
  if (!s) return null;
  return s.length > MAX_BODY ? s.slice(0, MAX_BODY) : s;
}

export type ReplyWithin = "same" | "day" | "two";
export type MessageHours = { replyWithin: ReplyWithin; quietFrom: string; quietTo: string; quietWeekends: boolean };
export const DEFAULT_HOURS: MessageHours = { replyWithin: "day", quietFrom: "18:00", quietTo: "07:00", quietWeekends: true };

/** Checks a "Your message hours" form; null when something is off. */
export function checkHours(raw: { replyWithin?: unknown; quietFrom?: unknown; quietTo?: unknown; quietWeekends?: unknown }): MessageHours | null {
  const rw = String(raw.replyWithin ?? "");
  const hm = /^([01]\d|2[0-3]):[0-5]\d$/;
  const from = String(raw.quietFrom ?? ""), to = String(raw.quietTo ?? "");
  if (!["same", "day", "two"].includes(rw) || !hm.test(from) || !hm.test(to)) return null;
  return { replyWithin: rw as ReplyWithin, quietFrom: from, quietTo: to, quietWeekends: !!raw.quietWeekends && raw.quietWeekends !== "0" && raw.quietWeekends !== "false" };
}

/** "6:00 pm" from "18:00" (English) or "18:00" (Spanish keeps the 24-hour clock). */
export function clockText(hm: string, lang: "en" | "es"): string {
  if (lang === "es") return hm;
  const [h, m] = hm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
