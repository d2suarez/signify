import { getDb } from "./db";
import type { Key } from "./i18n";

/**
 * The school's activity log (migration 047, audit 2026-12-02): who deleted,
 * downloaded, exported, previewed or changed a school setting, and when.
 * School admins read it at /school/activity. Kept three years (retention.js).
 *
 * Writing it never blocks what it records: a failed write is a console.error
 * naming the action and the detail's field names only (never their values),
 * and the caller carries on.
 *
 * Message flags and reviews are not here: they have their own log
 * (message_views, migration 046).
 */

export const AUDIT_ACTIONS = [
  "assignment.delete", "folder.delete", "material.delete", "material.restore", "import.undo", "practice.clear",
  "work.download", "work.zip", "work.photos", "grades.export", "gradebook.export", "attendance.export",
  "preview.start",
  "settings.periods", "settings.bell", "settings.scales", "settings.late", "settings.plans", "settings.widgets", "settings.standards",
  "lti.tool.add", "lti.tool.change", "lti.tool.remove", "lti.platform.add", "lti.platform.remove", "lti.platform.unlink",
  "answerkey.add", "answerkey.remove", "quiz.key", "assignment.lock", "assignment.unlock",
  "lockdown.on", "lockdown.off", "lockdown.allow", "lockdown.require",
  "settings.closing", "period.close", "period.reopen", "period.reclose", "period.ask", "period.answer", "final.change",
] as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** The words for each action (every one has Spanish too). */
export const ACTION_WORD: Record<AuditAction, Key> = {
  "assignment.delete": "actAssignmentDelete", "folder.delete": "actFolderDelete", "material.delete": "actMaterialDelete",
  "material.restore": "actMaterialRestore", "import.undo": "actImportUndo", "practice.clear": "actPracticeClear",
  "work.download": "actWorkDownload", "work.zip": "actWorkZip", "work.photos": "actWorkPhotos",
  "grades.export": "actGradesExport", "gradebook.export": "actGradebookExport", "attendance.export": "actAttendanceExport",
  "preview.start": "actPreviewStart",
  "settings.periods": "actSettingsPeriods", "settings.bell": "actSettingsBell", "settings.scales": "actSettingsScales",
  "settings.late": "actSettingsLate", "settings.plans": "actSettingsPlans", "settings.widgets": "actSettingsWidgets", "settings.standards": "actSettingsStandards",
  "lti.tool.add": "actLtiToolAdd", "lti.tool.change": "actLtiToolChange", "lti.tool.remove": "actLtiToolRemove",
  "lti.platform.add": "actLtiPlatformAdd", "lti.platform.remove": "actLtiPlatformRemove", "lti.platform.unlink": "actLtiPlatformUnlink",
  "answerkey.add": "actAnswerKeyAdd", "answerkey.remove": "actAnswerKeyRemove", "quiz.key": "actQuizKey",
  "assignment.lock": "actAssignmentLock", "assignment.unlock": "actAssignmentUnlock",
  "lockdown.on": "actLockdownOn", "lockdown.off": "actLockdownOff", "lockdown.allow": "actLockdownAllow", "lockdown.require": "actLockdownRequire",
  "settings.closing": "actSettingsClosing", "period.close": "actPeriodClose", "period.reopen": "actPeriodReopen", "period.reclose": "actPeriodReclose",
  "period.ask": "actPeriodAsk", "period.answer": "actPeriodAnswer", "final.change": "actFinalChange",
};

export const isAuditAction = (v: unknown): v is AuditAction => AUDIT_ACTIONS.includes(v as AuditAction);

export type AuditActor = { tenantId: string; id: string; name: string };
export type AuditTarget = { type: string; id: string };
export type AuditDetail = Record<string, unknown>;
export type AuditEntry = {
  id: string; at: string; actorId: string; actorName: string; action: string;
  targetType: string; targetId: string; detail: AuditDetail;
};

/** The detail kept: at most 32,000 characters of JSON; anything bigger keeps its field names only. */
export const DETAIL_MAX = 32_000;

export function cleanDetail(detail: AuditDetail = {}): AuditDetail {
  let json: string;
  try { json = JSON.stringify(detail ?? {}); } catch { return { unreadable: true }; }
  if (json.length <= DETAIL_MAX) return JSON.parse(json);
  return { truncated: true, fields: Object.keys(detail).slice(0, 50) };
}

/**
 * Records one action. Never throws. `onceWithin` (minutes): skip it when the
 * same person already has the same action on the same target that recently
 * (a preview is logged when it starts, not on every page of it).
 */
export async function audit(actor: AuditActor, action: AuditAction, target: AuditTarget, detail: AuditDetail = {}, opts: { onceWithin?: number } = {}): Promise<void> {
  try {
    const db = await getDb();
    const args = [actor.tenantId, actor.id, String(actor.name ?? "").slice(0, 200), action,
      String(target.type).slice(0, 40), String(target.id ?? "").slice(0, 200), JSON.stringify(cleanDetail(detail))];
    if (opts.onceWithin) {
      await db.query(
        `INSERT INTO audit_log (tenant_id, actor_id, actor_name, action, target_type, target_id, detail)
         SELECT $1, $2, $3, $4, $5, $6, $7::jsonb
          WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE tenant_id = $1 AND actor_id = $2 AND action = $4 AND target_type = $5
                              AND target_id = $6 AND at > now() - make_interval(mins => $8::int))`,
        [...args, Math.round(opts.onceWithin)]);
    } else {
      await db.query(
        "INSERT INTO audit_log (tenant_id, actor_id, actor_name, action, target_type, target_id, detail) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)",
        args);
    }
  } catch (e) {
    console.error("learning: activity log write failed:", action, "fields:", Object.keys(detail ?? {}).join(",") || "-", "code:", (e as { code?: string }).code ?? "-");
  }
}

/** The actor for a signed-in person. */
export const actorOf = (me: { tenantId: string; id: string; name: string }): AuditActor => ({ tenantId: me.tenantId, id: me.id, name: me.name });

export const AUDIT_PAGE = 100;

/** The school's log, newest first, optionally one person's and/or one action's; `before` = an entry id (the next page). */
export async function listAudit(tenantId: string, f: { actor?: string; action?: string; before?: string; limit?: number } = {}): Promise<AuditEntry[]> {
  const db = await getDb();
  const before = f.before && /^\d{1,18}$/.test(f.before) ? f.before : null;
  const limit = Math.min(Math.max(1, f.limit ?? AUDIT_PAGE), 500);
  const rows = await db.query(
    `SELECT id, at, actor_id, actor_name, action, target_type, target_id, detail FROM audit_log
      WHERE tenant_id = $1 AND ($2::text IS NULL OR actor_id = $2) AND ($3::text IS NULL OR action = $3)
        AND ($4::bigint IS NULL OR id < $4::bigint)
      ORDER BY id DESC LIMIT $5`,
    [tenantId, f.actor || null, isAuditAction(f.action) ? f.action : null, before, limit]);
  return rows.map((r) => ({
    id: String(r.id), at: r.at instanceof Date ? r.at.toISOString() : String(r.at),
    actorId: String(r.actor_id), actorName: String(r.actor_name), action: String(r.action),
    targetType: String(r.target_type), targetId: String(r.target_id),
    detail: (r.detail && typeof r.detail === "object" ? r.detail : {}) as AuditDetail,
  }));
}

/** Everyone in the school's log (for the person filter), by their latest name. */
export async function auditPeople(tenantId: string): Promise<{ id: string; name: string }[]> {
  const db = await getDb();
  const rows = await db.query(
    `SELECT DISTINCT ON (actor_id) actor_id, actor_name FROM audit_log WHERE tenant_id = $1 ORDER BY actor_id, id DESC`,
    [tenantId]);
  return rows.map((r) => ({ id: String(r.actor_id), name: String(r.actor_name) || String(r.actor_id) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- What a deleted thing held, for the log ----------

/** Title of a unit, material or assignment in this school (for the log, before it goes). */
export async function titleOf(tenantId: string, kind: "units" | "class_resources" | "assignments", id: string): Promise<string> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return "";
  try {
    const db = await getDb();
    const [r] = await db.query(`SELECT title FROM ${kind} WHERE tenant_id = $1 AND id = $2`, [tenantId, id]);
    return r ? String(r.title) : "";
  } catch {
    return "";
  }
}

export type GradeSnap = { student: string; score: number | null; flag: string | null; released: boolean };

/** The grades an assignment holds, as a short snapshot for the log (at most 400). */
export async function gradesSnapshot(tenantId: string, assignmentId: string): Promise<GradeSnap[]> {
  if (!/^[0-9a-f-]{36}$/i.test(assignmentId)) return [];
  try {
    const db = await getDb();
    const rows = await db.query(
      `SELECT g.student_id, g.score, g.flag, a.grades_released FROM grades g JOIN assignments a ON a.id = g.assignment_id
        WHERE g.tenant_id = $1 AND g.assignment_id = $2 ORDER BY g.student_id LIMIT 400`,
      [tenantId, assignmentId]);
    return rows.map((r) => ({ student: String(r.student_id), score: r.score == null ? null : Number(r.score), flag: (r.flag ?? null) as string | null, released: !!r.grades_released }));
  } catch {
    return [];
  }
}

/** A course's assignments with their titles and grades (Clear everything in a practice course). */
export async function courseGradesSnapshot(tenantId: string, courseId: string): Promise<{ id: string; title: string; grades: GradeSnap[] }[]> {
  try {
    const db = await getDb();
    const rows = await db.query("SELECT id, title FROM assignments WHERE tenant_id = $1 AND course_id = $2 ORDER BY created_at LIMIT 200", [tenantId, courseId]);
    const out = [];
    for (const r of rows) out.push({ id: String(r.id), title: String(r.title), grades: await gradesSnapshot(tenantId, String(r.id)) });
    return out;
  } catch {
    return [];
  }
}

// ---------- Showing an entry ----------

const SHOWN_FIELDS = ["title", "name", "course", "class", "student", "period", "from", "to", "role", "op", "files", "students", "rows", "closesAt", "version", "restored", "periods", "set", "kind", "lessons", "assignments", "units", "kept", "refill", "regraded"] as const;

/** A short "field: value" line from an entry's detail (arrays as counts; grades as "n grades"). */
export function detailLine(detail: AuditDetail): string {
  const parts: string[] = [];
  for (const k of SHOWN_FIELDS) {
    const v = detail[k];
    // title / name (or course when there is neither) is shown as what the entry is about, not here.
    if (v == null || v === "" || k === "title" || k === "name" || (k === "course" && detail.title == null && detail.name == null)) continue;
    if (Array.isArray(v)) parts.push(`${k}: ${v.length}`);
    else if (typeof v === "object") continue;
    else parts.push(`${k}: ${String(v).slice(0, 80)}`);
  }
  if (Array.isArray(detail.grades)) parts.push(`grades: ${detail.grades.length}`);
  if (Array.isArray(detail.assignmentsHeld)) {
    const n = (detail.assignmentsHeld as { grades?: unknown[] }[]).reduce((s, a) => s + (Array.isArray(a.grades) ? a.grades.length : 0), 0);
    parts.push(`assignments: ${detail.assignmentsHeld.length}, grades: ${n}`);
  }
  return parts.join(" · ");
}
