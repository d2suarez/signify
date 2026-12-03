// Types for retention.js (plain CommonJS, loaded by server.js).
type Rows = Record<string, unknown>[];
type RetentionDb = { query(text: string, params?: unknown[]): Promise<Rows> };
type Log = { log: (...a: unknown[]) => void; error: (...a: unknown[]) => void };
export const WINDOWS: { eventText: string; reviewLog: string; activity: string };
export const STEPS: { table: string; how: string; sql: string }[];
export function sweep(db: RetentionDb, opts?: { now?: Date; log?: Log }): Promise<Record<string, number | null>>;
export function maybeSweep(db: RetentionDb, opts?: { now?: number; log?: Log }): Promise<Record<string, number | null> | null>;
export function start(db: RetentionDb, log?: Log): NodeJS.Timeout;
export function _resetForTests(): void;
