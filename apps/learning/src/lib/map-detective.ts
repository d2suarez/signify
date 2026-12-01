/**
 * Map Detective: a connections assignment on Classroom Atlas
 * (maps.signify.one). The same assignment exists three ways: Atlas's
 * printable worksheet and its Schoology assignment (both in
 * classroom-atlas/js/detective.js), and this one, a normal Learning
 * assignment made from the Create menu with these instructions and rubric
 * already filled in. Keep STEPS, RUBRIC and LEVELS worded exactly as
 * detective.js words them.
 *
 * Pure: no database. Students write their answers in the usual hand-in and
 * paste their own Atlas share link; the grading screen offers "Open map" for
 * any Atlas link it finds in the work (atlasLinksIn).
 */

import type { PostDoc, Inline } from "./post-doc";
import { DOC_LIMITS } from "./post-doc";
import type { Rubric } from "./rubric";
import { newId } from "./blocks";

export const ATLAS_ORIGIN = "https://maps.signify.one";
export const ATLAS_HOME = `${ATLAS_ORIGIN}/`;

/** Same words as detective.js STEPS ("{min}" = how many layers). */
export const MD_STEPS: [string, string][] = [
  ["Choose", "Turn on at least {min} layers: at least one serious (economy, climate, people, earth) and one fun (food, sports, music). Write why you picked them."],
  ["Notice", "Record three things you see. Name a real place for each one."],
  ["Claim", "Write one sentence about how two of your layers are connected."],
  ["Evidence", "List places that support your claim, and one place that does not fit."],
  ["Other explanation", "Name a third thing that could cause both patterns (people, money, climate, history). Turn on a layer to test it if you can."],
  ["Hand in", "Copy a map link (Share button) so your teacher can open exactly what you saw."],
];

/** Same words as detective.js RUBRIC: each part's strong work. */
export const MD_RUBRIC: [string, string][] = [
  ["Observation", "Three specific things noticed, each tied to a real place."],
  ["Claim", "One clear sentence connecting two layers, worded as a pattern, not a proven cause."],
  ["Evidence", "Several supporting places and one honest counter-example."],
  ["Other explanation", "A sensible third factor, tested with another layer where possible."],
];

/** detective.js LEVELS: index = points (0-3). */
export const MD_LEVELS = ["Not yet", "Beginning", "Good", "Strong"];

export const MD_MIN = { least: 2, most: 6, start: 3 };

/** How many layers to ask for: 2-6, 3 when unclear. */
export function cleanMin(v: unknown): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= MD_MIN.least && n <= MD_MIN.most ? n : MD_MIN.start;
}

/**
 * A link that opens Classroom Atlas: blank → the plain map; an Atlas
 * address (its share links are `https://maps.signify.one/#m=<base64url>`)
 * → that address, so the map opens with the same layers and view; anything
 * else → null (the Create page says it is not an Atlas link).
 */
export function atlasLink(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return ATLAS_HOME;
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`); } catch { return null; }
  if (u.hostname !== "maps.signify.one" || (u.protocol !== "https:" && u.protocol !== "http:")) return null;
  const hash = /^#m=([A-Za-z0-9_-]+)$/.exec(u.hash);
  const out = hash ? `${ATLAS_ORIGIN}/#m=${hash[1]}` : ATLAS_HOME;
  return out.length <= DOC_LIMITS.href ? out : null;
}

/** Atlas links in a student's work, in order, each once (at most 5). */
export function atlasLinksIn(body: string | null | undefined): string[] {
  const found = String(body ?? "").match(/(?:https?:\/\/)?maps\.signify\.one\/?(?:#m=[A-Za-z0-9_-]+)?/g) ?? [];
  const out: string[] = [];
  for (const f of found) {
    const l = atlasLink(f);
    if (l && !out.includes(l)) out.push(l);
    if (out.length >= 5) break;
  }
  return out;
}

/** The instructions, as a rich-instructions document. */
export function mapDetectiveDoc(opts: { min?: unknown; link?: string } = {}): PostDoc {
  const min = cleanMin(opts.min);
  const link = opts.link || ATLAS_HOME;
  const shared = link !== ATLAS_HOME;
  const p = (...content: Inline[]) => ({ type: "p" as const, content });
  return {
    v: 1,
    nodes: [
      p({ text: "Look for connections between map layers on Classroom Atlas, then make a claim and back it up." }),
      p({ text: "Open the map", href: link, b: true }, { text: shared ? " (it opens with the layers your teacher picked)" : " (maps.signify.one)" }),
      { type: "h", content: [{ text: "Steps" }] },
      { type: "ol", items: MD_STEPS.map(([name, ask]) => [{ text: `${name}: `, b: true }, { text: ask.replace("{min}", String(min)) }]) },
      { type: "quote", content: [
        { text: "Remember: ", b: true },
        { text: "two things in the same place is a correlation, not proof that one causes the other. Almost everything clusters where people live, so check your pattern against population." },
      ] },
      { type: "h", content: [{ text: "What to hand in" }] },
      p({ text: "Write your answers below, one heading per step (Choose, Notice, Claim, Evidence, Other explanation). Last, paste your map link from the Share button, then hand in." }),
      { type: "h", content: [{ text: "Scoring" }] },
      p({ text: `Each part scores 0 to 3 (${MD_LEVELS.map((l, i) => `${l} ${i}`).join(", ")}). Total out of ${MD_RUBRIC.length * 3}.` }),
      { type: "ul", items: MD_RUBRIC.map(([name, strong]) => [{ text: `${name}: `, b: true }, { text: strong }]) },
    ],
  };
}

/** The four-part rubric, 0-3 points each (Strong 3 … Not yet 0). */
export function mapDetectiveRubric(): Rubric {
  return {
    criteria: MD_RUBRIC.map(([title, description]) => ({
      id: newId(), title, description,
      levels: MD_LEVELS.map((l, points) => ({ id: newId(), title: l, points, description: "" })).reverse(),
    })),
  };
}
