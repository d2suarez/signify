/**
 * At server start:
 * - grading periods (closing.ts): every minute, classes whose extra days ran
 *   out close again, and periods close by themselves in schools that turned
 *   that on. Nothing a person may do waits for this: a class whose time ran
 *   out is locked at once (period-lock.ts).
 * - grades still waiting to go to Schoology (from before a restart or
 *   deploy) are picked up again. Production only (DATABASE_URL); locally the
 *   sender starts with the first grade save.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { settleAll } = await import("./lib/closing");
  const run = async () => {
    try { await settleAll(); } catch (e) { console.error("learning: closing grading periods failed, code:", (e as { code?: string }).code ?? "-"); }
    setTimeout(run, 60_000).unref?.();
  };
  setTimeout(run, 15_000).unref?.();

  if (!process.env.DATABASE_URL) return;
  // Only while LTI tool mode is on (src/lib/lti-switch.ts); off since 2026-11-23.
  const { ltiToolMode } = await import("./lib/lti-switch");
  if (!ltiToolMode()) return;
  const { kickScores } = await import("./lib/lti-ags");
  setTimeout(kickScores, 30_000).unref?.();
}
