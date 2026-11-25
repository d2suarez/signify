/**
 * The school's bell schedule (redesign Phase 4n, migration 045). Pure rules
 * here; the database is in bell-store.ts. Times are 'HH:MM' on the school's
 * clock (America/New_York), so "now" is compared as school time too.
 */
export type BellPeriod = { id: string; name: string; startsAt: string; endsAt: string; position: number };
export type BellInput = { id?: unknown; name?: unknown; startsAt?: unknown; endsAt?: unknown };
export type BellProblem = "name" | "time" | "order" | "overlap" | "many";

export const BELL_LIMITS = { periods: 20, name: 40 };
const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** Clean a list typed by an admin: trimmed names, valid times, start before end, no overlaps. Sorted by start. */
export function checkBell(input: BellInput[]): { ok: true; periods: { id: string | null; name: string; startsAt: string; endsAt: string }[] } | { ok: false; problem: BellProblem; row: number } {
  if (input.length > BELL_LIMITS.periods) return { ok: false, problem: "many", row: BELL_LIMITS.periods };
  const out = [];
  for (let i = 0; i < input.length; i++) {
    const r = input[i];
    const name = String(r.name ?? "").trim().slice(0, BELL_LIMITS.name);
    const startsAt = String(r.startsAt ?? "").trim();
    const endsAt = String(r.endsAt ?? "").trim();
    if (!name && !startsAt && !endsAt) continue; // an empty row is no row
    if (!name) return { ok: false, problem: "name", row: i };
    if (!HHMM.test(startsAt) || !HHMM.test(endsAt)) return { ok: false, problem: "time", row: i };
    if (toMinutes(endsAt) <= toMinutes(startsAt)) return { ok: false, problem: "order", row: i };
    const id = typeof r.id === "string" && /^[0-9a-f-]{36}$/i.test(r.id) ? r.id : null;
    out.push({ id, name, startsAt, endsAt, row: i });
  }
  out.sort((a, b) => toMinutes(a.startsAt) - toMinutes(b.startsAt));
  for (let i = 1; i < out.length; i++) {
    if (toMinutes(out[i].startsAt) < toMinutes(out[i - 1].endsAt)) return { ok: false, problem: "overlap", row: out[i].row };
  }
  return { ok: true, periods: out.map(({ row: _row, ...p }) => p) };
}

/** School time now as 'HH:MM'. */
export function schoolClock(now = new Date(), timeZone = "America/New_York"): string {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const h = parts.find((p) => p.type === "hour")?.value ?? "00";
  const m = parts.find((p) => p.type === "minute")?.value ?? "00";
  return `${h === "24" ? "00" : h}:${m}`;
}

/** Where a class's period is relative to `clock`: on now, later today, or over. */
export function periodState(p: Pick<BellPeriod, "startsAt" | "endsAt">, clock: string): "now" | "later" | "over" {
  const t = toMinutes(clock);
  if (t < toMinutes(p.startsAt)) return "later";
  if (t < toMinutes(p.endsAt)) return "now";
  return "over";
}

/** "10:00" → "10:00" (en: "10:00 AM" style is left to the caller); a period's span for people. */
export function spanText(p: Pick<BellPeriod, "startsAt" | "endsAt">, lang: "en" | "es" = "en"): string {
  const fmt = (t: string) => {
    const h = Number(t.slice(0, 2)), m = t.slice(3, 5);
    if (lang === "es") return `${h}:${m}`;
    return `${((h + 11) % 12) + 1}:${m}${h < 12 ? " am" : " pm"}`;
  };
  return `${fmt(p.startsAt)}–${fmt(p.endsAt)}`;
}

/** The next of these classes to start after `clock` today, by its period (classes with no period are left out). */
export function nextByBell<T extends { period: Pick<BellPeriod, "startsAt" | "endsAt"> | null }>(items: T[], clock: string): T | null {
  return items
    .filter((x) => x.period && periodState(x.period, clock) === "later")
    .sort((a, b) => toMinutes(a.period!.startsAt) - toMinutes(b.period!.startsAt))[0] ?? null;
}
