import { getDb, type Queryable } from "./db";
import type { Assignment } from "./assignments";
import type { Category, Grade } from "./grades";
import type { GradeBand } from "./grade-scale";
import type { CoursePolicy, LatePolicies } from "./late-policy";
import type { GradingMode, Standard } from "./standards";
import type { StandardsSettings } from "./standards-math";
import { jsonOf, listCloses, openNow, type Reopening } from "./period-lock";

/**
 * Reading what closing a grading period saved (migration 049; closing.ts
 * writes it). The gradebook uses this for every screen that shows a closed
 * period's grade, so they can't disagree. Nothing here returns who changed a
 * final or why: that is `finalHistory` in closing.ts, for the class's
 * teachers and school admins only.
 */

/** Everything a class's finals were worked out with. */
export type CloseSettings = {
  mode: GradingMode;
  weighted: boolean;
  categories: Category[];
  band: GradeBand;
  bandFrom: "teacher" | "grades" | "first";
  late: LatePolicies;
  /** The band late rules went by, when not `band` (closed before 2026-12-17: always the same one). */
  lateBand?: string;
  coursePolicy: CoursePolicy | null;
  standardsSettings: StandardsSettings;
  standards: Standard[];
};

/** Work with no due date, and its grades, as they stood at closing. */
export type FrozenWork = { assignments: Assignment[]; grades: Grade[] };

export type ClassClose = {
  periodId: string; startsOn: string; endsOn: string; version: number;
  settings: CloseSettings; undated: FrozenWork; closedAt: string;
};

export type FinalKind = "close" | "reclose" | "override";
export type FinalDetail = {
  byCategory: Record<string, number | null>;
  counted: number;
  dropped: string[];
  /** A standards class: each standard's level, and their average. */
  standards?: { summaries: Record<string, { level: number | null; scores: number }>; average: number | null };
};
export type Final = { kind: FinalKind; version: number; percent: number | null; letter: string; gpa: number | null; detail: FinalDetail; at: string };

const day = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
const iso = (v: unknown) => new Date(v as string).toISOString();

export function toFinal(r: Record<string, unknown>): Final {
  const d = jsonOf<Partial<FinalDetail>>(r.detail) ?? {};
  return {
    kind: r.kind as FinalKind, version: Number(r.version),
    percent: r.percent == null ? null : Number(r.percent), letter: String(r.letter), gpa: r.gpa == null ? null : Number(r.gpa),
    detail: { ...d, byCategory: d.byCategory ?? {}, counted: d.counted ?? 0, dropped: d.dropped ?? [] }, at: iso(r.changed_at),
  };
}

/** The newest saved settings of every period this class has closed. */
export async function classCloses(tenantId: string, courseId: string, q?: Queryable): Promise<ClassClose[]> {
  const db = q ?? await getDb();
  const rows = await db.query(
    `SELECT DISTINCT ON (c.period_id) c.*, p.starts_on, p.ends_on
       FROM period_class_closes c JOIN grading_periods p ON p.id = c.period_id
      WHERE c.tenant_id = $1 AND c.course_id = $2 ORDER BY c.period_id, c.version DESC`,
    [tenantId, courseId]);
  return rows.map((r) => ({
    periodId: String(r.period_id), startsOn: day(r.starts_on), endsOn: day(r.ends_on), version: Number(r.version),
    settings: jsonOf<CloseSettings>(r.settings), undated: jsonOf<FrozenWork>(r.undated), closedAt: iso(r.closed_at),
  }));
}

/** Every student's final (the newest version) in one class and closed period. */
export async function finalsOf(tenantId: string, courseId: string, periodId: string, q?: Queryable): Promise<Map<string, Final>> {
  const db = q ?? await getDb();
  const rows = await db.query(
    `SELECT DISTINCT ON (student_id) student_id, kind, version, percent, letter, gpa, detail, changed_at FROM period_finals
      WHERE tenant_id = $1 AND course_id = $2 AND period_id = $3 ORDER BY student_id, version DESC`,
    [tenantId, courseId, periodId]);
  return new Map(rows.map((r) => [String(r.student_id), toFinal(r)]));
}

/** What the gradebook needs to know about closed periods for one class. */
export type CloseState = {
  /** Newest saved settings per closed period of this class. */
  closes: ClassClose[];
  /** This class's own, for the period being shown; null when it had nothing to save. */
  own: ClassClose | null;
  /** The period being shown is closed, since when; null = open, or the whole year. */
  closedAt: string | null;
  /** The class is open again for it. */
  reopened: Reopening | null;
  reopenings: Reopening[];
  finals: Map<string, Final>;
};

export async function closeState(tenantId: string, courseId: string, periodId: string | null, q?: Queryable): Promise<CloseState | null> {
  const db = q ?? await getDb();
  const closed = await listCloses(tenantId, db);
  if (!closed.size) return null;
  const close = periodId ? closed.get(periodId) ?? null : null;
  const closes = await classCloses(tenantId, courseId, db);
  const reopenings = await openNow(tenantId, courseId, db);
  return {
    closes, reopenings,
    own: closes.find((c) => c.periodId === periodId) ?? null,
    closedAt: close?.at ?? null,
    reopened: close ? reopenings.find((r) => r.periodIds.includes(periodId!)) ?? null : null,
    finals: close ? await finalsOf(tenantId, courseId, periodId!, db) : new Map(),
  };
}
