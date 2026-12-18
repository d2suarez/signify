import type { WorkFile } from "./hand-in-files";
import type { Dict } from "./i18n";

/**
 * A comment's place on a handed-in photo or PDF page (migration 055). Pure:
 * the server, the grading screen and the student's page share these rules.
 */

/** x and y are fractions of the picture's or page's width and height; page is null for a photo. */
export type Pin = { fileId: string; fileName: string; page: number | null; x: number; y: number };
export type PinPlace = Omit<Pin, "fileName">;

/** Which files can be commented on in place (Word and the like only download). */
export const takesPins = (f: Pick<WorkFile, "kind">) => f.kind === "image" || f.kind === "pdf";
export const clampPin = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 10_000) / 10_000;

/** What the browser sent, or null when it isn't a place on one of these files. */
export function readPin(raw: unknown, files: WorkFile[]): Pin | null {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const f = files.find((x) => x.id === p.fileId);
  if (!f || !takesPins(f)) return null;
  const { x, y } = p, page = p.page ?? null;
  if (typeof x !== "number" || typeof y !== "number" || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return null;
  if (f.kind === "pdf" ? !(Number.isInteger(page) && (page as number) >= 1 && (page as number) <= 5000) : page !== null) return null;
  return { fileId: f.id, fileName: f.name, page: page as number | null, x: clampPin(x), y: clampPin(y) };
}

export type PlacedPin<C> = C & { pin: Pin; n: number; /** Its file is still one of these. */ here: boolean };

/** Comments on files numbered from `first`, in the files' order and down each page; those on files no longer handed in come last. */
export function placePins<C extends { pin: Pin | null }>(files: Pick<WorkFile, "id">[], comments: C[], first = 1): PlacedPin<C>[] {
  const order = new Map(files.map((f, i) => [f.id, i]));
  const at = (c: C) => order.get(c.pin!.fileId) ?? Infinity;
  return comments.filter((c) => c.pin)
    .sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)) || (a.pin!.page ?? 0) - (b.pin!.page ?? 0) || a.pin!.y - b.pin!.y || a.pin!.x - b.pin!.x)
    .map((c, i) => ({ ...c, pin: c.pin!, n: first + i, here: order.has(c.pin!.fileId) }));
}

/** Where a comment is, in words: "On essay.jpg", "On page 2 of essay.pdf", "On an earlier file: essay.jpg". */
export function pinWhere(pin: Pick<Pin, "fileName" | "page">, d: Pick<Dict, "wcOnFile" | "wcOnPage" | "wcEarlierFile">, here = true): string {
  return (!here ? d.wcEarlierFile : pin.page ? d.wcOnPage.replace("{n}", String(pin.page)) : d.wcOnFile).replace("{file}", () => pin.fileName);
}
