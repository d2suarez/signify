/**
 * Where a comment sits in a student's text (migration 053). Pure: the
 * server, the grading screen and the student's page all use the same rules,
 * so a comment is on the same words for everyone or on none.
 */

export type Anchor = { quote: string; start: number; end: number; before: string; after: string };
export const SIDE = 32;
export const MAX_QUOTE = 2000;

/** A stretch of the text without the spaces around it, or null when nothing is left. */
export function trimSpan(text: string, start: number, end: number): { start: number; end: number } | null {
  let a = Math.max(0, Math.min(start, end)), b = Math.min(text.length, Math.max(start, end));
  while (a < b && /\s/.test(text[a])) a++;
  while (b > a && /\s/.test(text[b - 1])) b--;
  return a < b ? { start: a, end: b } : null;
}

export function makeAnchor(text: string, start: number, end: number): Anchor | null {
  const s = trimSpan(text, start, end);
  if (!s || s.end - s.start > MAX_QUOTE) return null;
  return { quote: text.slice(s.start, s.end), ...s, before: text.slice(Math.max(0, s.start - SIDE), s.start), after: text.slice(s.end, s.end + SIDE) };
}

/**
 * Where those words are in the text as it is now. At the same place when
 * the words and both sides are the same; otherwise only where exactly one
 * place has the words with a whole side unchanged. Null = the text has
 * changed there: the comment is about earlier text.
 */
export function placeAnchor(text: string, a: Anchor): { start: number; end: number } | null {
  const before = (at: number) => text.slice(Math.max(0, at - SIDE), at) === a.before;
  const after = (at: number) => text.slice(at + a.quote.length, at + a.quote.length + SIDE) === a.after;
  if (!a.quote) return null;
  if (text.startsWith(a.quote, a.start) && before(a.start) && after(a.start)) return { start: a.start, end: a.start + a.quote.length };
  const found: number[] = [];
  for (let at = text.indexOf(a.quote); at >= 0 && found.length < 2; at = text.indexOf(a.quote, at + 1)) {
    // An empty side (the very start or end) proves nothing by itself.
    if ((a.before && before(at)) || (a.after && after(at))) found.push(at);
  }
  return found.length === 1 ? { start: found[0], end: found[0] + a.quote.length } : null;
}

export type Placed<C> = C & { n: number; at: { start: number; end: number } | null };

/** Comments numbered in the order they come in the text, those about earlier text last. */
export function placeAll<C extends Anchor>(text: string, comments: C[]): Placed<C>[] {
  return comments.map((c) => ({ c, at: placeAnchor(text, c) }))
    .sort((x, y) => (x.at?.start ?? Infinity) - (y.at?.start ?? Infinity) || (x.at?.end ?? 0) - (y.at?.end ?? 0) || 0)
    .map(({ c, at }, i) => ({ ...c, n: i + 1, at }));
}

/** A stretch of text (starting `from` characters in) cut wherever a comment starts or ends. */
export function cutText<C extends { at: { start: number; end: number } | null }>(text: string, from: number, placed: C[]): { text: string; on: C[]; ends: C[] }[] {
  const to = from + text.length;
  const here = placed.filter((p) => p.at && p.at.start < to && p.at.end > from);
  const cuts = [...new Set([from, to, ...here.flatMap((p) => [p.at!.start, p.at!.end])])].filter((x) => x >= from && x <= to).sort((a, b) => a - b);
  return cuts.slice(0, -1).map((a, i) => {
    const b = cuts[i + 1];
    return { text: text.slice(a - from, b - from), on: here.filter((p) => p.at!.start <= a && p.at!.end >= b), ends: here.filter((p) => p.at!.end === b) };
  });
}
