// ===================================================================
// Signify ID — email
//
// The one place in the fleet that sends email. It sends through Resend's HTTPS
// API (Railway blocks outbound SMTP on this plan), from a sending-only
// subdomain (notify.signify.one) whose SPF, DKIM and DMARC records prove the
// mail is really ours. Other apps never hold the key: they ask ID to send
// (POST /api/v1/notify), so there is one key, one log and one switch.
//
// Every attempt is logged in email_log, including the ones that were not sent
// and why: who, what subject, and the outcome. A failure the service might
// get over (unreachable, busy, broken on its side) is tried again, up to five
// tries over about 8.5 hours; the message is held only for that wait and
// cleared once it is sent or given up on. Super admins are emailed about
// emails given up on (alertFailures), and the Email page lists them.
//
// Sending never throws into the caller. An email is a courtesy on top of the
// real work (adding a person, approving a request); a provider outage must
// not undo it or turn it into an error page.
//
// Safety rails, in the order send() checks them:
//   - Email is switched off unless a super admin turns it on (platform setting).
//   - No RESEND_API_KEY means nothing is sent, and the log says so.
//   - Addresses that cannot belong to a real person (practice.invalid, .test,
//     example.com and friends) and mock people are never mailed.
//   - Students are not mailed unless the setting allows it. Off by default:
//     emailing students is the school's decision, not a technical one.
//   - A daily cap below Resend's free-tier limit of 100. Alerts keep a few
//     slots back so a burst of welcome emails cannot hide a request alert.
// ===================================================================

const db = require('./db');
const { config } = require('./config');

const RESEND_URL = 'https://api.resend.com/emails';
const KEEP_DAYS = 90;

const env = () => ({
  apiKey: process.env.RESEND_API_KEY || '',
  from: process.env.MAIL_FROM || 'Signify.one <no-reply@notify.signify.one>',
  dailyCap: Number(process.env.MAIL_DAILY_CAP || 90),
});
// Slots kept back for alerts to administrators.
const ALERT_RESERVE = 10;

const DEFAULTS = {
  enabled: false,
  welcome: true,          // welcome email when an admin adds someone, or approves a request
  alert_requests: true,   // tell admins when someone asks for an account
  alert_reports: true,    // tell admins when someone reports a problem
  alert_failures: true,   // tell admins when an email is given up on
  alert_to: [],           // empty = every super admin
  students: false,        // may students be emailed at all
  apps: [],               // client_ids allowed to ask ID to send
};

// Domains that can never belong to a real inbox. practice.invalid is where
// mock people live; the rest are reserved for examples and testing (RFC 2606).
const NEVER_DOMAINS = /(\.invalid|\.test|\.example|\.localhost|@localhost|@example\.(com|org|net))$/i;

const isAddress = (s) => /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(String(s || ''));

// ---------- settings ----------

async function settings() {
  const row = await db.one("SELECT value FROM platform_settings WHERE key = 'email'");
  return { ...DEFAULTS, ...(row ? row.value : {}) };
}

// Only known keys, each narrowed to its type. Returns the stored result.
async function saveSettings(input, actorId) {
  const cur = await settings();
  const b = input || {};
  const next = { ...cur };
  for (const k of ['enabled', 'welcome', 'alert_requests', 'alert_reports', 'alert_failures', 'students']) {
    if (k in b) next[k] = !!b[k];
  }
  if ('alert_to' in b) {
    const list = (Array.isArray(b.alert_to) ? b.alert_to : String(b.alert_to || '').split(/[\s,;]+/))
      .map((s) => String(s).trim().toLowerCase()).filter(Boolean);
    const bad = list.filter((s) => !isAddress(s));
    if (bad.length) return { ok: false, error: `Not an email address: ${bad[0]}` };
    next.alert_to = [...new Set(list)].slice(0, 10);
  }
  if ('apps' in b) {
    const ids = (Array.isArray(b.apps) ? b.apps : []).map(String);
    const known = ids.length
      ? (await db.many('SELECT client_id FROM apps WHERE client_id = ANY($1::text[])', [ids])).map((r) => r.client_id)
      : [];
    next.apps = known;
  }
  await db.query(
    `INSERT INTO platform_settings (key, value, updated_at, updated_by) VALUES ('email', $1, now(), $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = EXCLUDED.updated_by`,
    [JSON.stringify(next), actorId || null]);
  return { ok: true, settings: next };
}

function status() {
  const e = env();
  return { keySet: !!e.apiKey, from: e.from, dailyCap: e.dailyCap };
}

// ---------- the transport ----------

// Replaceable in tests. Returns { id } or throws.
let transport = async function resend(message, idempotencyKey) {
  const res = await fetch(RESEND_URL, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${env().apiKey}`,
      'content-type': 'application/json',
      'idempotency-key': idempotencyKey,
    },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(String(body.message || body.name || `Resend answered ${res.status}`).slice(0, 300));
    err.status = res.status;
    throw err;
  }
  return { id: body.id || null };
};
function setTransport(fn) { transport = fn; }

// ---------- message bodies ----------

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// One plain layout for everything: a heading, paragraphs, one button. No
// images or tracking pixels, nothing loaded from anywhere.
function render({ heading, paragraphs = [], button = null, footer = '' }) {
  const text = [heading, '', ...paragraphs.flatMap((p) => [p, '']),
    button ? `${button.label}: ${button.url}` : '', '', footer].join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f5f3ee;font-family:Arial,Helvetica,sans-serif;color:#1a1a1a">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:8px;padding:28px;border:1px solid #e4e0d6">
<p style="margin:0 0 18px;font-size:13px;letter-spacing:.04em;color:#1D4ED8;font-weight:bold">SIGNIFY.ONE</p>
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3">${esc(heading)}</h1>
${paragraphs.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.5">${esc(p)}</p>`).join('\n')}
${button ? `<p style="margin:22px 0 6px"><a href="${esc(button.url)}" style="display:inline-block;background:#1D4ED8;color:#ffffff;text-decoration:none;padding:11px 18px;border-radius:6px;font-weight:bold;font-size:15px">${esc(button.label)}</a></p>` : ''}
</div>
${footer ? `<p style="max-width:520px;margin:14px auto 0;font-size:12px;line-height:1.5;color:#6b6b6b">${esc(footer)}</p>` : ''}
</body></html>`;
  return { text, html };
}

const AUTOMATIC = 'This message was sent automatically by Signify.one. Replies to it are not read.';

// ---------- who may be mailed ----------

async function recipientFor(userId) {
  return db.one(
    `SELECT u.id, u.email, u.display_name, u.is_mock, u.status, u.deleted_at,
            EXISTS (SELECT 1 FROM memberships m JOIN roles r ON r.id = m.role_id
                     WHERE m.user_id = u.id AND r.key = 'student') AS is_student
       FROM users u WHERE u.id = $1`, [userId]);
}

async function countToday() {
  const r = await db.one(
    `SELECT COUNT(*)::int AS n FROM email_log
      WHERE status IN ('sent', 'sending', 'retrying') AND created_at >= date_trunc('day', now())`);
  return r.n;
}

// ---------- sending ----------

/**
 * Sends one email, or records why it did not. Never throws.
 *   to        an address, or omit and give userId
 *   userId    the person it is about/for; their address is looked up and the
 *             student, mock and status rules apply
 *   kind      'welcome' | 'approved' | 'alert.request' | 'alert.report' | 'test' | 'app'
 *   subject, heading, paragraphs, button, footer  (see render)
 * Resolves to { status: 'sent'|'retrying'|'failed'|'skipped', reason?, id? }.
 * 'retrying' means the first try failed and it is queued to be tried again.
 */
async function send(msg) {
  try {
    return await sendInner(msg);
  } catch (e) {
    console.error(`Email [${msg && msg.kind}] crashed:`, e.message);
    problem(`Email [${msg && msg.kind}] crashed: ${e.message}`);
    return { status: 'failed', reason: 'Something went wrong preparing the email.' };
  }
}

async function sendInner(msg) {
  const s = await settings();
  const e = env();
  const subject = String(msg.subject || '').replace(/[\r\n]+/g, ' ').slice(0, 150);
  const kind = String(msg.kind || 'other');
  const isAlert = kind.startsWith('alert.');

  let to = msg.to ? String(msg.to).trim().toLowerCase() : '';
  let userId = msg.userId || null;
  let skip = null;

  if (userId) {
    const u = await recipientFor(userId);
    if (!u) skip = 'No such person.';
    else {
      to = to || u.email;
      if (u.is_mock) skip = 'A practice person, never emailed.';
      else if (u.deleted_at || u.status === 'blocked' || u.status === 'suspended') skip = 'That account is not active.';
      else if (u.is_student && !s.students && kind !== 'test') skip = 'Students are not emailed (Email settings).';
    }
  }

  if (!skip && !isAddress(to)) skip = 'No usable email address.';
  if (!skip && NEVER_DOMAINS.test(to)) skip = 'A practice or example address, never emailed.';
  if (!skip && !s.enabled && kind !== 'test') skip = 'Email is switched off (Email settings).';
  if (!skip && !e.apiKey) skip = 'No Resend key is set (RESEND_API_KEY).';
  if (!skip) {
    const n = await countToday();
    const cap = isAlert || kind === 'test' ? e.dailyCap : e.dailyCap - ALERT_RESERVE;
    if (n >= cap) skip = `Daily limit reached (${n} today).`;
  }

  if (skip) {
    const row = await db.one(
      `INSERT INTO email_log (kind, user_id, to_email, subject, tenant_id, app_id, status, reason)
       VALUES ($1,$2,$3,$4,$5,$6,'skipped',$7) RETURNING id`,
      [kind, userId, to || '(none)', subject, msg.tenantId || null, msg.appId || null, skip]);
    return { status: 'skipped', reason: skip, id: row.id };
  }

  // The message is rendered once and held with the log row only until it is
  // delivered or given up on, so a retry sends exactly what the first try did.
  const body = render(msg);
  const message = { from: e.from, to: [to], subject, text: body.text, html: body.html };
  const log = await db.one(
    `INSERT INTO email_log (kind, user_id, to_email, subject, tenant_id, app_id, status, payload)
     VALUES ($1,$2,$3,$4,$5,$6,'sending',$7) RETURNING id, attempts`,
    [kind, userId, to, subject, msg.tenantId || null, msg.appId || null, JSON.stringify(message)]);
  return attempt(log.id, message, 0, kind);
}

// Failures also go to the console's Problems page (problems.js). Resend's error
// text can quote the address it refused, so addresses are taken out first.
const noAddresses = (t) => String(t || '').replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[address]');
function problem(text) { require('./problems').record('email', noAddresses(text)); }

// ---------- trying, and trying again ----------

// After the first try: 5 minutes, 30 minutes, 2 hours, 6 hours. Five tries in
// all, over about 8.5 hours, then it is given up on and the super admins hear.
const BACKOFF_MINUTES = [5, 30, 120, 360];
const MAX_ATTEMPTS = BACKOFF_MINUTES.length + 1;

// Worth trying again: the service was unreachable, too slow, busy (429) or
// broken on its side (5xx). Not worth it: Resend refused the email itself (a
// bad key, an unverified domain, an address it will not send to), which will
// fail the same way every time.
const transient = (err) => !err.status || err.status === 429 || err.status >= 500;

async function attempt(id, message, attemptsBefore, kind) {
  const attempts = attemptsBefore + 1;
  try {
    // The log id is the idempotency key on every try: if a "failed" try
    // actually reached Resend, the retry is recognised and not sent twice.
    const out = await transport({ ...message, headers: { 'X-Entity-Ref-ID': id } }, id);
    await db.query(
      `UPDATE email_log SET status = 'sent', provider_id = $2, attempts = $3, payload = NULL,
              next_attempt_at = NULL, reason = NULL WHERE id = $1`,
      [id, out && out.id ? String(out.id) : null, attempts]);
    return { status: 'sent', id };
  } catch (err) {
    const reason = String(err.message || 'The email service refused it.').slice(0, 300);
    if (transient(err) && attempts < MAX_ATTEMPTS) {
      const wait = BACKOFF_MINUTES[attempts - 1];
      await db.query(
        `UPDATE email_log SET status = 'retrying', attempts = $3, reason = $2,
                next_attempt_at = now() + ($4 || ' minutes')::interval WHERE id = $1`,
        [id, reason, attempts, wait]);
      console.error(`Email [${kind}] failed, trying again in ${wait} min:`, reason);
      problem(`Email [${kind}] failed, trying again in ${wait} min: ${reason}`);
      return { status: 'retrying', reason, id };
    }
    await db.query(
      `UPDATE email_log SET status = 'failed', attempts = $3, reason = $2, payload = NULL,
              next_attempt_at = NULL WHERE id = $1`,
      [id, reason, attempts]);
    console.error(`Email [${kind}] failed for good after ${attempts} tries:`, reason);
    problem(`Email [${kind}] failed for good after ${attempts} tries: ${reason}`);
    return { status: 'failed', reason, id };
  }
}

/**
 * Sends whatever is due to be tried again. Each row is claimed (set back to
 * 'sending') before it is tried, so two sweeps can never send one twice. A
 * row left 'sending' for 15 minutes means the server stopped mid-send; it is
 * tried again rather than lost.
 */
async function processRetries() {
  await db.query(
    `UPDATE email_log SET status = 'retrying', next_attempt_at = now()
      WHERE status = 'sending' AND payload IS NOT NULL AND created_at < now() - interval '15 minutes'
        AND (next_attempt_at IS NULL OR next_attempt_at < now() - interval '15 minutes')`);
  const due = await db.many(
    `UPDATE email_log SET status = 'sending', next_attempt_at = now()
      WHERE id IN (SELECT id FROM email_log WHERE status = 'retrying' AND next_attempt_at <= now()
                    ORDER BY next_attempt_at LIMIT 20)
      RETURNING id, kind, attempts, payload`);
  if (!due.length) return 0;

  const s = await settings();
  const e = env();
  for (const row of due) {
    // Switched off, or the key taken away, since the first try: stop here.
    const stop = !e.apiKey ? 'No Resend key is set (RESEND_API_KEY).'
      : !s.enabled && row.kind !== 'test' ? 'Email was switched off before it could be sent again.' : null;
    if (stop || !row.payload) {
      await db.query(
        `UPDATE email_log SET status = 'failed', reason = $2, payload = NULL, next_attempt_at = NULL WHERE id = $1`,
        [row.id, stop || 'Nothing left to send.']);
      continue;
    }
    await attempt(row.id, { ...row.payload, from: e.from }, row.attempts, row.kind);
  }
  return due.length;
}

/**
 * Tells the super admins about emails given up on. One email covers every
 * failure not yet reported, at most one an hour, with no names or addresses:
 * just how many, and a link to the Email page. A failure alert that itself
 * fails is not reported again, so this can never feed itself.
 *
 * The obvious limit: if Resend itself is down or the key is wrong, this alert
 * cannot get through either. That is why the Email page (and its count) is the
 * real record; the alert is only the nudge.
 */
async function alertFailures() {
  const s = await settings();
  if (!s.enabled || !s.alert_failures) return null;
  const pending = await db.many(
    `SELECT id FROM email_log
      WHERE status = 'failed' AND alerted_at IS NULL AND kind <> 'alert.failed'
        AND created_at > now() - interval '2 days'`);
  if (!pending.length) return null;
  const lastAlert = await db.one(
    `SELECT 1 FROM email_log WHERE kind = 'alert.failed' AND created_at > now() - interval '1 hour' LIMIT 1`);
  if (lastAlert) return null;

  await db.query('UPDATE email_log SET alerted_at = now() WHERE id = ANY($1::uuid[])', [pending.map((r) => r.id)]);
  const n = pending.length;
  return alert('alert.failed', {
    subject: n === 1 ? 'An email from Signify.one could not be sent' : `${n} emails from Signify.one could not be sent`,
    heading: n === 1 ? 'An email could not be sent' : `${n} emails could not be sent`,
    paragraphs: [
      `Signify ID tried ${MAX_ATTEMPTS} times over about 8 hours (or the email service refused outright), then gave up.`,
      'The Email page shows which ones and why.',
    ],
    path: '#email',
  });
}

async function failedRecently() {
  const r = await db.one(
    `SELECT COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
            COUNT(*) FILTER (WHERE status = 'retrying')::int AS retrying
       FROM email_log WHERE created_at > now() - interval '7 days'`);
  return r;
}

let timer = null;
function start() {
  if (timer) return timer;
  timer = setInterval(() => {
    processRetries()
      .then(() => alertFailures())
      .catch((e) => { console.error('Email retry sweep failed:', e.message); problem(`Email retry sweep failed: ${e.message}`); });
  }, 60_000);
  timer.unref?.();
  return timer;
}

// ---------- the messages ID sends itself ----------

const signInUrl = () => `${config.issuer}/`;

/** Welcome: an administrator added this person, or approved their request. */
async function welcome({ userId, tenantId, schoolName, appUrl = null, approved = false }) {
  const s = await settings();
  if (!s.welcome) return { status: 'skipped', reason: 'Welcome emails are switched off (Email settings).' };
  const u = await recipientFor(userId);
  if (!u) return { status: 'skipped', reason: 'No such person.' };
  const name = String(u.display_name || '').trim();
  const first = name && !name.includes('@') ? name.split(/\s+/)[0] : '';
  const where = schoolName ? ` at ${schoolName}` : '';
  return send({
    kind: approved ? 'approved' : 'welcome',
    userId, tenantId,
    subject: approved ? 'Your Signify.one account is ready' : 'Welcome to Signify.one',
    heading: first ? `Welcome, ${first}` : 'Welcome to Signify.one',
    paragraphs: [
      approved
        ? `Your request for a Signify.one account${where} has been approved.`
        : `You now have a Signify.one account${where}.`,
      `Sign in with the Google account for ${u.email}. There is no separate password to remember.`,
    ],
    button: { label: 'Sign in to Signify.one', url: appUrl || signInUrl() },
    footer: AUTOMATIC,
  });
}

async function alertRecipients(s) {
  if (s.alert_to && s.alert_to.length) return s.alert_to.map((to) => ({ to }));
  const admins = await db.many(
    `SELECT u.id, u.email FROM platform_admins pa JOIN users u ON u.id = pa.user_id
      WHERE u.deleted_at IS NULL ORDER BY u.email`);
  return admins.map((a) => ({ to: a.email, userId: a.id }));
}

// Alerts carry no personal details: a link to the console is the whole
// message, so nothing about the person asking travels through the mail.
// At most 10 an hour, so a flood of requests cannot become a flood of mail.
async function alert(kind, { subject, heading, paragraphs, path }) {
  const s = await settings();
  const flag = kind === 'alert.request' ? s.alert_requests : kind === 'alert.report' ? s.alert_reports
    : kind === 'alert.failed' ? s.alert_failures : true;
  if (!flag || !s.enabled) return [];
  const recent = await db.one(
    `SELECT COUNT(*)::int AS n FROM email_log
      WHERE kind LIKE 'alert.%' AND created_at > now() - interval '1 hour' AND status <> 'skipped'`);
  if (recent.n >= 10) return [];
  const out = [];
  for (const r of await alertRecipients(s)) {
    out.push(await send({
      kind, to: r.to, userId: r.userId || null, subject, heading, paragraphs,
      button: { label: 'Open Signify ID', url: `${config.issuer}/admin${path || ''}` },
      footer: 'You get these because you look after Signify ID. Turn them off on the Email page.',
    }));
  }
  return out;
}

const alertNewRequest = () => alert('alert.request', {
  subject: 'Someone asked for a Signify.one account',
  heading: 'A new account request',
  paragraphs: ['Someone signed in without a school and asked for an account. It is waiting on the Requests page.'],
  path: '#requests',
});

const alertNewReport = ({ ref, appName }) => alert('alert.report', {
  subject: `New problem report${appName ? ` from ${appName}` : ''}`,
  heading: 'A new problem report',
  paragraphs: [`Someone reported a problem${appName ? ` in ${appName}` : ''}${ref ? ` (reference ${ref})` : ''}. It is waiting on the Reports page.`],
  path: '#reports',
});

async function sendTest(toEmail, actorId) {
  return send({
    kind: 'test', to: toEmail, userId: actorId || null,
    subject: 'Signify.one test email',
    heading: 'It works',
    paragraphs: ['This is a test email from Signify ID. If you are reading it, sending is set up correctly.'],
    footer: AUTOMATIC,
  });
}

// ---------- the log ----------

function recent(limit = 100) {
  return db.many(
    `SELECT l.id, l.created_at, l.kind, l.to_email, l.subject, l.status, l.reason,
            l.attempts, l.next_attempt_at, a.name AS app_name
       FROM email_log l LEFT JOIN apps a ON a.id = l.app_id
      ORDER BY l.created_at DESC LIMIT $1`, [Math.min(Number(limit) || 100, 500)]);
}

async function purgeOld(days = KEEP_DAYS) {
  const { rowCount } = await db.query(
    `DELETE FROM email_log WHERE created_at < now() - ($1 || ' days')::interval`, [days]);
  return rowCount;
}

module.exports = {
  DEFAULTS, KEEP_DAYS, NEVER_DOMAINS,
  settings, saveSettings, status, send, setTransport, render,
  welcome, alertNewRequest, alertNewReport, sendTest, recent, purgeOld, countToday,
  processRetries, alertFailures, failedRecently, start, BACKOFF_MINUTES, MAX_ATTEMPTS,
};
