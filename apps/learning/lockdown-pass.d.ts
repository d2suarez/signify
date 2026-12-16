// Types for lockdown-pass.js (plain CommonJS, also loaded by server.js).
export type PassUser = Record<string, unknown> & { id: string };
export type PassClass = { id: string; name: string; role?: string | null } & Record<string, unknown>;
export type Pass = { assignment: string; user: PassUser; class: PassClass };
export const COOKIE: string;
export const HOURS: number;
export function signPass(pass: Pass, ua: string, secret?: string): string;
export function readPass(value: unknown, ua: string, secret?: string): (Pass & { exp: number }) | null;
export function passFrom(cookieHeader: string | undefined, ua: string): (Pass & { exp: number }) | null;
export function passAllows(pass: Pick<Pass, "assignment">, pathname: string, method: string): boolean;
export function cookie(value: string, secure: boolean): string;
