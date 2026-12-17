import type { Key } from "./i18n";

/**
 * The pages of Signify ID's console a school admin needs beside Learning's
 * School settings: who holds which role, the school's rooms, and which tools
 * each role gets (ID opens /admin#<page>). Each shows only to someone ID
 * would let use it, from the `core:` permissions in their token; ID checks
 * again itself.
 */
export type IdLink = { href: string; word: Key; sub: Key };

const PAGES: { page: string; needs: string; word: Key; sub: Key }[] = [
  { page: "roles", needs: "core:manage_roles", word: "idRoles", sub: "idRolesSub" },
  { page: "features", needs: "core:manage_roles", word: "idTools", sub: "idToolsSub" },
  { page: "places", needs: "core:manage_places", word: "idPlaces", sub: "idPlacesSub" },
];

export function idLinks(issuer: string | undefined, who: { role: string | null; perms: Record<string, string> }): IdLink[] {
  const base = (issuer ?? "").replace(/\/+$/, "");
  if (!base) return [];
  const may = (p: string) => who.role === "super_admin" || who.perms[p] === "tenant" || who.perms[p] === "global";
  return PAGES.filter((p) => may(p.needs)).map((p) => ({ href: `${base}/admin#${p.page}`, word: p.word, sub: p.sub }));
}
