import type { Dict } from "./i18n";

const KEYS = ["dupOne", "dupMade", "dupMadeMany", "dupOpen", "dupSent", "dupNothing", "dupFailed", "dupBusy", "dupHere", "dupTo", "dupHint", "dupTicked", "dupTickedTo"] as const;
export type DupWords = Pick<Dict, (typeof KEYS)[number]>;

/** Only the Duplicate buttons' words, so a page with many rows doesn't send the whole dictionary to each. */
export const dupWords = (d: Dict): DupWords => Object.fromEntries(KEYS.map((k) => [k, d[k]])) as DupWords;
