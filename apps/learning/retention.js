'use strict';
// The daily retention sweep (audit 2026-12-02). Plain CommonJS, started by
// server.js next to the off-site backup (dbbackup.js), on Postgres only.
//
// What Learning keeps, and for how long (also in CLAUDE.md and on
// /school/activity):
//   writing_events.body, quiz_events.body  1 year   (the text is cleared; kind, time and counts stay)
//   message_views, post_edits              2 years  (rows deleted)
//   audit_log                              3 years  (rows deleted)
//   grade_history, attendance_history      kept     (the education record)
//
// Each step runs on its own: one failing (say, before migration 047 has run)
// never stops the others. Logs counts and table names only.

const WINDOWS = {
  eventText: '1 year',
  reviewLog: '2 years',
  activity: '3 years',
};

const STEPS = [
  { table: 'writing_events', how: 'cleared', sql: `UPDATE writing_events SET body = '' WHERE body <> '' AND at < $1::timestamptz - interval '${WINDOWS.eventText}'` },
  { table: 'quiz_events', how: 'cleared', sql: `UPDATE quiz_events SET body = '' WHERE body <> '' AND at < $1::timestamptz - interval '${WINDOWS.eventText}'` },
  { table: 'message_views', how: 'deleted', sql: `DELETE FROM message_views WHERE at < $1::timestamptz - interval '${WINDOWS.reviewLog}'` },
  { table: 'post_edits', how: 'deleted', sql: `DELETE FROM post_edits WHERE edited_at < $1::timestamptz - interval '${WINDOWS.reviewLog}'` },
  { table: 'audit_log', how: 'deleted', sql: `DELETE FROM audit_log WHERE at < $1::timestamptz - interval '${WINDOWS.activity}'` },
];

/** Runs every step once; `db.query(sql, params)` returns rows. Returns how many rows each step changed (null = failed). */
async function sweep(db, { now = new Date(), log = console } = {}) {
  const out = {};
  for (const s of STEPS) {
    try {
      const rows = await db.query(`WITH done AS (${s.sql} RETURNING 1) SELECT count(*)::int AS n FROM done`, [now.toISOString()]);
      out[s.table] = Number(rows[0] && rows[0].n) || 0;
    } catch (e) {
      out[s.table] = null;
      log.error(`learning: retention sweep failed on ${s.table} (code ${(e && e.code) || '-'})`);
    }
  }
  const said = STEPS.map((s) => `${s.table} ${out[s.table] == null ? 'failed' : `${out[s.table]} ${s.how}`}`).join(', ');
  log.log(`learning: retention sweep: ${said}`);
  return out;
}

const DAY = 24 * 60 * 60 * 1000;
let last = 0;

/** Sweeps when a day has passed since the last sweep in this process. */
async function maybeSweep(db, { now = Date.now(), log = console } = {}) {
  if (now - last < DAY) return null;
  last = now;
  return sweep(db, { now: new Date(now), log });
}

/** Checked hourly; the first sweep five minutes after boot (migrations run on the first request). */
function start(db, log = console) {
  const tick = () => { maybeSweep(db, { log }).catch((e) => log.error(`learning: retention sweep failed (code ${(e && e.code) || '-'})`)); };
  const first = setTimeout(tick, 5 * 60 * 1000);
  first.unref?.();
  const t = setInterval(tick, 60 * 60 * 1000);
  t.unref?.();
  return t;
}

function _resetForTests() { last = 0; }

module.exports = { WINDOWS, STEPS, sweep, maybeSweep, start, _resetForTests };
