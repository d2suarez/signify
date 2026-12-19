// ===================================================================
// Signify Learning — server
//
// Next.js renders every page. This Express layer in front of it does two
// things Next cannot:
//
//   1. Sign-in, through Signify ID, with the same signify-auth.js every app
//      in the fleet carries unchanged. The person it works out is handed to
//      Next on x-signify-user, and the token valid for this request on
//      x-signify-token; any copy a browser sends of either is deleted first.
//
//   2. Live lessons, over socket.io. A teacher presents; every student's
//      screen follows. State lives in memory (one process for now; see
//      live.js for what changes when there are several).
// ===================================================================

'use strict';

const http = require('http');
const crypto = require('crypto');
const express = require('express');
const compression = require('compression');
const next = require('next');
const signify = require('./signify-auth');
const live = require('./live');
const lockdown = require('./lockdown-pass');

const PORT = parseInt(process.env.PORT || '3000', 10);
const PRODUCTION = !!process.env.RAILWAY_ENVIRONMENT || process.env.NODE_ENV === 'production';
const DEV = process.env.NEXT_DEV === '1';
const CANONICAL_HOST = process.env.CANONICAL_HOST || '';
const USER_HEADER = 'x-signify-user';
const TOKEN_HEADER = 'x-signify-token';

// Live tickets are signed by Next (src/lib/live-ticket.ts) and checked here.
// Both run in this one process, so a secret made at boot is enough; a fixed
// one can be set for when there are several processes.
process.env.LEARNING_LIVE_SECRET ||= crypto.randomBytes(32).toString('hex');

// Lockdown passes (lockdown-pass.js) must outlive a deploy in the middle of an
// exam, so their key comes from the service's own lasting secret.
process.env.LEARNING_LOCKDOWN_SECRET ||= process.env.SIGNIFY_COOKIE_SECRET
  ? crypto.createHmac('sha256', process.env.SIGNIFY_COOKIE_SECRET).update('learning-lockdown-pass').digest('hex')
  : crypto.randomBytes(32).toString('hex');

// Who teaches a course and who learns in it come from class membership in
// Signify ID, not from roles. This one is for somebody who sets the school's
// grading policy without being a school admin (src/lib/roles.ts). It is not
// marked `admin`: that would let only a Signify super admin ever give it, and
// make the person's account one their own school can't manage.
const PERMISSIONS = [
  {
    key: 'learning:manage_grading_policy',
    label: 'Manage grading policy',
    description: 'Signify Learning: set the school\'s grading policy, such as its grading plans, letter scales, late-work rules and standards. Needs whole-school reach. Does not close grading periods, change finals or open any other school setting.',
  },
];

// ---------- local development ----------
// Signing in needs the identity service, a Google client and https. This is
// how the app gets worked on without any of that. It refuses to exist in a
// hosted environment.
const DEV_PEOPLE = {
  teacher: { id: 'dev-teacher-0000', email: 'dev.teacher@example.school', name: 'Dev Teacher', role: 'teacher', roleLabel: 'Teacher' },
  admin: { id: 'dev-admin-0000', email: 'dev.admin@example.school', name: 'Dev Admin', role: 'admin', roleLabel: 'Admin',
    perms: { 'core:manage_roles': 'tenant', 'core:manage_places': 'tenant' } },
  // Not an admin, but the school lets them manage its grading policy.
  registrar: { id: 'dev-registrar-0000', email: 'dev.registrar@example.school', name: 'Dev Registrar', role: 'registrar', roleLabel: 'Registrar',
    perms: { 'core:view_directory': 'tenant', 'learning:manage_grading_policy': 'tenant' } },
  student: { id: 'dev-student-0000', email: 'dev.student@example.school', name: 'Dev Student', role: 'student', roleLabel: 'Student' },
  guardian: { id: 'dev-guardian-0000', email: 'dev.parent@example.com', name: 'Dev Parent', role: 'guardian', roleLabel: 'Parent or guardian' },
};
const DEV_DEFAULT = process.env.LEARNING_DEV_USER || '';
if (DEV_DEFAULT && PRODUCTION) {
  throw new Error('LEARNING_DEV_USER is set in a hosted environment. Refusing to start.');
}
if (DEV_DEFAULT) console.warn(`\n  ⚠  LEARNING_DEV_USER is on: every request is signed in as a made-up ${DEV_DEFAULT}. Switch with /dev/as/<teacher|admin|registrar|student|guardian>.\n`);

function devUser(cookieHeader) {
  const m = /(?:^|;\s*)sl_dev_as=(\w+)/.exec(cookieHeader || '');
  const key = (m && DEV_PEOPLE[m[1]]) ? m[1] : (DEV_PEOPLE[DEV_DEFAULT] ? DEV_DEFAULT : 'teacher');
  return {
    perms: {}, ...DEV_PEOPLE[key], picture: '', isSuper: false, isMinor: false,
    tenant: 'dev-school', tenantId: 'dev-school', tenantName: 'Development School', sessionId: 'dev-session',
    // An NAD school, like Richmond; LEARNING_DEV_AFFILIATIONS= (empty) to try a school that isn't.
    tenantAffiliations: String(process.env.LEARNING_DEV_AFFILIATIONS ?? 'nad').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

// ---------- who may use it, while it is being tried out ----------
// LEARNING_ONLY is a comma-separated list of email addresses. When it is set,
// only those people get past sign-in; everyone else sees a "not open yet"
// page. Signify ID can only switch an app on for a whole school, so this is
// how a deployment stays with its testers until the school is ready.
const ONLY = new Set(String(process.env.LEARNING_ONLY || '')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
function mayUse(user) {
  return !ONLY.size || (!!user && ONLY.has(String(user.email || '').toLowerCase()));
}
const NOT_OPEN = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Signify Learning</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f3f2f2;color:#201e1d;font:16px/1.5 system-ui,sans-serif}main{max-width:30rem;padding:24px}h1{font-size:28px;margin:0 0 8px}a{color:#1f4fd1}@media(prefers-color-scheme:dark){body{background:#161514;color:#f3f2f2}a{color:#8fb0ff}}</style></head>
<body><main><h1>Not open yet</h1><p>Signify Learning is still being tried out and isn't open to your account. <a href="/auth/logout">Sign out</a></p></main></body></html>`;

// ---------- the app ----------

async function main() {
  const nextApp = next({ dev: DEV, dir: __dirname, port: PORT });
  const handle = nextApp.getRequestHandler();
  await nextApp.prepare();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(compression());

  // Never believe a browser that claims to be somebody.
  app.use((req, res, nextFn) => {
    delete req.headers[USER_HEADER];
    delete req.headers[TOKEN_HEADER];
    req.headers['x-learning-path'] = req.originalUrl;
    nextFn();
  });

  app.use((req, res, nextFn) => {
    const proto = req.headers['x-forwarded-proto'];
    const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (CANONICAL_HOST && proto && host && host !== CANONICAL_HOST && req.path !== '/healthz') {
      return res.redirect(301, `https://${CANONICAL_HOST}${req.originalUrl}`);
    }
    nextFn();
  });

  // signify-auth renews an expired ID token by adding a Set-Cookie before
  // Next sees the request. A later setHeader('Set-Cookie') from Next would
  // REPLACE it, and the browser would keep a refresh token the identity
  // service has already spent, ending the session everywhere. So later
  // Set-Cookie writes are added to the ones already there.
  app.use((req, res, nextFn) => {
    const original = res.setHeader.bind(res);
    res.setHeader = (name, value) => {
      if (String(name).toLowerCase() === 'set-cookie') {
        const prev = res.getHeader('set-cookie');
        if (prev) value = [].concat(prev, value);
      }
      return original(name, value);
    };
    nextFn();
  });

  app.get('/healthz', (req, res) => res.json({ ok: true }));

  // Safe Exam Browser or a Chromebook kiosk with a lockdown pass: only that
  // assignment's pages, whoever else this browser could sign in as. Before
  // signify.mount, so the sign-in routes are closed to it too. The ways in and the
  // "finished" page always end an earlier pass: the next student on a shared
  // device must never carry on as the last one.
  app.use((req, res, nextFn) => {
    if (['/lockdown', '/lockdown/enter', '/lockdown/done'].includes(req.path)) {
      res.setHeader('Set-Cookie', lockdown.cookie('', PRODUCTION));
      return nextFn();
    }
    const pass = lockdown.passFrom(req.headers.cookie, req.headers['user-agent']);
    if (!pass) return nextFn();
    req.lockdownPass = pass;
    if (lockdown.passAllows(pass, req.path, req.method)) return nextFn();
    if (req.path.startsWith('/api/') || (req.method !== 'GET' && req.method !== 'HEAD')) return res.status(403).json({ error: 'lockdown' });
    res.redirect(302, `/assignments/${pass.assignment}`);
  });

  signify.mount(app, {
    permissions: PERMISSIONS,
    postLogoutUri: CANONICAL_HOST ? `https://${CANONICAL_HOST}/` : undefined,
  });
  app.use(signify.middleware);
  // The pass's student, whoever signify-auth found (there is no Signify token).
  app.use((req, res, nextFn) => {
    if (req.lockdownPass) {
      const { user, assignment, class: cls } = req.lockdownPass;
      req.user = { ...user, lockdown: { assignment, class: cls } };
      req.signifyToken = '';
    }
    nextFn();
  });

  if (DEV_DEFAULT) {
    app.get('/dev/as/:who', (req, res) => {
      const who = DEV_PEOPLE[req.params.who] ? req.params.who : 'teacher';
      res.setHeader('Set-Cookie', `sl_dev_as=${who}; Path=/; SameSite=Lax`);
      res.redirect(String(req.query.return || '/'));
    });
    app.use((req, res, nextFn) => { if (!req.user) req.user = devUser(req.headers.cookie); nextFn(); });
  }

  app.use((req, res, nextFn) => {
    if (req.user && !mayUse(req.user)) return res.status(403).type('html').send(NOT_OPEN);
    nextFn();
  });

  // Hand whoever this is to Next, then let Next render.
  app.use((req, res, nextFn) => {
    if (req.user) {
      req.headers[USER_HEADER] = Buffer.from(JSON.stringify(req.user)).toString('base64url');
      const tok = req.signifyToken || '';
      if (tok) req.headers[TOKEN_HEADER] = tok;
    }
    nextFn();
  });

  app.all('*', (req, res) => handle(req, res));

  const server = http.createServer(app);
  live.attach(server, {
    secret: process.env.LEARNING_LIVE_SECRET,
    // Who is on the other end of a socket: their Signify session from the
    // handshake cookie, or the made-up person in local development.
    async whoIs(cookieHeader) {
      const user = await signify.verifyCookieSession(cookieHeader);
      if (user) return mayUse(user) ? user : null;
      return DEV_DEFAULT ? devUser(cookieHeader) : null;
    },
  });

  server.listen(PORT, () => {
    console.log(`signify learning listening on :${PORT}${DEV ? ' (next dev)' : ''}`);
  });

  // The nightly off-site database backup (dbbackup.js); off without R2 settings
  // and on PGlite (local development has no DATABASE_URL).
  if (process.env.DATABASE_URL) {
    const dbbackup = require('./dbbackup');
    const { Pool } = require('pg');
    const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    dbbackup.start(dbbackup.pgDb(pool));
    // The daily retention sweep (retention.js): old pasted text, review logs, activity log.
    require('./retention').start(dbbackup.pgDb(pool));
  }
}

main().catch((e) => {
  console.error('signify learning failed to start —', e);
  process.exit(1);
});
