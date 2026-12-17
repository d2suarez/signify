import { getDb } from "./db";
import { autoCloses, normalizeClosing } from "./closing-rules";
import { todayIn } from "./planner";
import { SCHOOL_TZ } from "./school-grading";

/**
 * Closing what is due at the moment someone looks (closing.ts `settle`). The
 * server's own timer is slow on purpose (instrumentation.ts), so a class
 * whose extra days ran out, or a period past its grace days, may still be
 * waiting: `buildGradebook` asks here before it reads, and so do the pages
 * that read closed periods or finals without it or before it. One query when
 * nothing is due. Never call this inside a transaction.
 */

/** Is anything waiting to close in this school? Reads only. */
export async function closingDue(tenantId: string, today = todayIn(SCHOOL_TZ)): Promise<boolean> {
  const db = await getDb();
  // A row per class whose time ran out, and per ended period not closed yet where the school closes them by itself.
  const rows = await db.query(
    `SELECT true AS reopening, NULL AS ends_on, NULL AS set_on, NULL::jsonb AS value
       FROM period_reopenings WHERE tenant_id = $1 AND closed_at IS NULL AND until <= now()
     UNION ALL
     SELECT false, p.ends_on::text, p.dates_set_on::text, s.value
       FROM school_settings s JOIN grading_periods p ON p.tenant_id = s.tenant_id
      WHERE s.tenant_id = $1 AND s.key = 'closing' AND s.value->>'auto' = 'true' AND p.ends_on < $2::date
        AND NOT EXISTS (SELECT 1 FROM period_closes c WHERE c.period_id = p.id)`,
    [tenantId, today]);
  return rows.some((r) => r.reopening || autoCloses({ endsOn: String(r.ends_on) }, r.set_on ? String(r.set_on) : null, normalizeClosing(r.value), today));
}

/** Pages ask for several classes at once: one closing per school at a time. */
const running = new Map<string, Promise<void>>();

/** Closes what is due, so what is read next is the saved final. A failure is logged and the page still shows. */
export async function settleIfDue(tenantId: string, today?: string): Promise<void> {
  const busy = running.get(tenantId);
  if (busy) return busy;
  const run = (async () => {
    try {
      if (!(await closingDue(tenantId, today))) return;
      const { settle } = await import("./closing");
      await settle(tenantId, today);
    } catch (e) {
      console.error("learning: closing what was due failed, code:", (e as { code?: string }).code ?? "-");
    }
  })();
  running.set(tenantId, run);
  try { await run; } finally { running.delete(tenantId); }
}
