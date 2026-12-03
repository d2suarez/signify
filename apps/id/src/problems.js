// ===================================================================
// Signify ID — the record of its own failures
//
// The places where ID can fail quietly (an audit write, an email, the nightly
// backup and its off-site copy, the hourly maintenance job) already print to
// the server log. Nobody reads that, so each one also calls record() here, and
// the console's Problems page counts them for platform admins.
//
// No personal details: callers pass field names and error text, never an
// email address or a name. No outside error-tracking service either: that
// would be a new company handling the data, which the privacy policy rules
// out without a new version.
// ===================================================================

const db = require('./db');

const SOURCES = ['audit', 'email', 'backup', 'offsite', 'maintenance'];
const KEEP_DAYS = 30;
const MAX_MESSAGE = 500;

// Never throws. If the database is the thing that is broken, the server log
// (which every caller writes to first) is all there is.
async function record(source, message) {
  try {
    await db.query('INSERT INTO problems (source, message) VALUES ($1, $2)',
      [String(source).slice(0, 40), String(message || 'unknown error').slice(0, MAX_MESSAGE)]);
  } catch (e) {
    console.error(`Could not record a problem [${source}]:`, e.message);
  }
}

// Counts for the last 24 hours and 7 days, overall and per source, and the
// latest few messages.
async function summary({ limit = 20 } = {}) {
  const rows = await db.many(
    `SELECT source,
            COUNT(*) FILTER (WHERE ts > now() - interval '24 hours')::int AS day,
            COUNT(*) FILTER (WHERE ts > now() - interval '7 days')::int AS week
       FROM problems
      WHERE ts > now() - interval '7 days'
      GROUP BY source`);
  const bySource = {};
  for (const s of SOURCES) bySource[s] = { day: 0, week: 0 };
  for (const r of rows) bySource[r.source] = { day: Number(r.day), week: Number(r.week) };
  const latest = await db.many(
    'SELECT id, ts, source, message FROM problems ORDER BY ts DESC, id DESC LIMIT $1',
    [Math.min(Number(limit) || 20, 100)]);
  const total = (k) => Object.values(bySource).reduce((n, s) => n + s[k], 0);
  return { day: total('day'), week: total('week'), bySource, latest, keepDays: KEEP_DAYS };
}

async function purgeOld(days = KEEP_DAYS) {
  const { rowCount } = await db.query(
    "DELETE FROM problems WHERE ts < now() - make_interval(days => $1)", [days]);
  return rowCount;
}

module.exports = { record, summary, purgeOld, SOURCES, KEEP_DAYS };
