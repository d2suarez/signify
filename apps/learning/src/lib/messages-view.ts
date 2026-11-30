import type { InboxItem, ConvPerson, Msg } from "./messages";

/**
 * What the Messages page says about each conversation (redesign Phase 5,
 * canvas NewTeacherMessages / NewParentMessages / NewStudentMessages /
 * NewAdminMessages). Pure, so tests can check it.
 */

export type Tag = "student" | "parent" | "staff" | "office" | "flagged";
export type Filter = "all" | "student" | "parent" | "staff" | "office" | "flagged";

/** The other people in it (an office conversation: "School office" to the person who wrote, the writer to the office). */
export function othersOf(item: Pick<InboxItem, "conv" | "people">, me: string): ConvPerson[] {
  return item.people.filter((p) => p.userId !== me && p.kind !== "office");
}

export function isOfficeSide(item: Pick<InboxItem, "conv" | "people">, me: string): boolean {
  return item.conv.kind === "office" && !item.people.some((p) => p.userId === me && p.kind !== "office");
}

/** The name shown for a conversation; `office` is the word for "School office". */
export function convTitle(item: Pick<InboxItem, "conv" | "people">, me: string, office: string): string {
  if (item.conv.kind === "office" && !isOfficeSide(item, me)) return office;
  const names = othersOf(item, me).map((p) => p.name);
  return names.length ? names.join(", ") : office;
}

/** The tag a staff member sees on each row. */
export function convTag(item: Pick<InboxItem, "conv" | "people">, me: string): Tag {
  if (item.conv.flaggedAt && !item.conv.flagReviewedAt) return "flagged";
  if (item.conv.kind === "office") return "office";
  const kinds = othersOf(item, me).map((p) => p.kind);
  if (kinds.includes("student")) return "student";
  if (kinds.includes("parent")) return "parent";
  return "staff";
}

export function matchesFilter(item: Pick<InboxItem, "conv" | "people">, me: string, f: Filter, child?: string | null): boolean {
  if (child && item.conv.aboutStudentId !== child) return false;
  if (f === "all") return true;
  if (f === "flagged") return !!item.conv.flaggedAt;
  if (f === "office") return item.conv.kind === "office";
  const kinds = othersOf(item, me).map((p) => p.kind);
  if (item.conv.kind === "office") return false;
  return f === "staff" ? !kinds.includes("student") && !kinds.includes("parent") : kinds.includes(f);
}

export function asFilter(s: unknown): Filter {
  return s === "student" || s === "parent" || s === "staff" || s === "office" || s === "flagged" ? s : "all";
}

/** The school's calendar day of a moment ('YYYY-MM-DD'). */
export function dayOf(at: string | Date, tz = "America/New_York"): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
}

/** Messages with a day line before each new day. */
export function withDays(msgs: Msg[], tz = "America/New_York"): ({ day: string } | { msg: Msg })[] {
  const out: ({ day: string } | { msg: Msg })[] = [];
  let last = "";
  for (const m of msgs) {
    const d = dayOf(m.createdAt, tz);
    if (d !== last) { out.push({ day: d }); last = d; }
    out.push({ msg: m });
  }
  return out;
}

/** "today" | "yesterday" | the day itself, for labels. */
export function relDay(day: string, today: string): "today" | "yesterday" | string {
  if (day === today) return "today";
  const t = new Date(`${today}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() - 1);
  return day === t.toISOString().slice(0, 10) ? "yesterday" : day;
}

/** My newest message that someone else has read since ("Read" under it). */
export function readUpTo(msgs: Msg[], people: ConvPerson[], me: string): string | null {
  const mine = [...msgs].reverse().find((m) => m.senderId === me);
  if (!mine) return null;
  const at = new Date(mine.createdAt).getTime();
  const seen = people.some((p) => p.userId !== me && p.lastReadAt && new Date(p.lastReadAt).getTime() >= at);
  return seen ? mine.id : null;
}

/** A one-line preview of a message. */
export function snippet(body: string, n = 90): string {
  const s = body.replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}
