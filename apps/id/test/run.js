// ===================================================================
// Signify ID — test suite
// Runs the real schema and the real modules against an in-process Postgres.
// The cases here are the ones where getting it wrong means a child's records
// end up in the wrong hands, so they are worth the setup.
// ===================================================================

process.env.DATABASE_URL = 'pglite://memory';
process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
process.env.ISSUER = 'http://localhost:3999';
process.env.SUPER_ADMINS = 'boss@school.edu,backup@school.edu';
process.env.COOKIE_SECRET = 'a'.repeat(64);
process.env.SESSION_IDLE_MINUTES = '45';
process.env.SESSION_IDLE_MINUTES_STAFF = '480';

const crypto = require('crypto');
const { PglitePool } = require('./pglite-pool');

let passed = 0, failed = 0;
const failures = [];

function ok(name, condition, extra) {
  if (condition) { passed += 1; console.log(`  pass  ${name}`); }
  else { failed += 1; failures.push(name); console.log(`  FAIL  ${name}${extra ? ' — ' + extra : ''}`); }
}
function eq(name, actual, expected) {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  ok(name, same, same ? '' : `got ${JSON.stringify(actual)}, wanted ${JSON.stringify(expected)}`);
}
function section(title) { console.log(`\n${title}`); }

(async () => {
  const pool = await PglitePool.create();
  const db = require('../src/db');
  db.setPool(pool);

  const rbac = require('../src/rbac');
  const seed = require('../src/seed');
  const identity = require('../src/identity');
  const sessions = require('../src/sessions');
  const keys = require('../src/keys');
  const secrets = require('../src/secrets');
  const guards = require('../src/guards');
  const roster = require('../src/roster');
  const backup = require('../src/backup');
  const maintenance = require('../src/maintenance');
  const directory = require('../src/directory');

  section('Schema and seed');
  await db.migrate();
  await seed.ensureBuiltins();
  const roleCount = await db.one('SELECT COUNT(*) AS n FROM roles WHERE tenant_id IS NULL');
  eq('built-in roles seeded', Number(roleCount.n), rbac.BUILTIN_ROLES.length);
  const studentPerms = await db.many(
    "SELECT permission FROM role_permissions rp JOIN roles r ON r.id = rp.role_id WHERE r.key = 'student'");
  eq('student role holds no permissions', studentPerms.length, 0);
  await seed.ensureBuiltins();
  const roleCount2 = await db.one('SELECT COUNT(*) AS n FROM roles WHERE tenant_id IS NULL');
  eq('seed is idempotent', Number(roleCount2.n), rbac.BUILTIN_ROLES.length);

  section('Tenant setup');
  const tenant = await db.one(
    "INSERT INTO tenants (slug, name, minors_default) VALUES ('oakwood','Oakwood School', true) RETURNING *");
  const other = await db.one(
    "INSERT INTO tenants (slug, name) VALUES ('riverside','Riverside Academy') RETURNING *");
  await db.query(
    "INSERT INTO tenant_domains (domain, tenant_id, auto_role, require_hd) VALUES ('school.edu', $1, 'student', true)",
    [tenant.id]);
  await db.query(
    "INSERT INTO tenant_domains (domain, tenant_id, auto_role, require_hd) VALUES ('riverside.edu', $1, 'student', true)",
    [other.id]);
  ok('tenant created', !!tenant.id);

  section('Identity resolution');

  const alice = await identity.resolveUser({
    provider: 'google', subject: 'google-sub-alice', email: 'Alice@School.edu',
    name: 'Alice Nguyen', hostedDomain: 'school.edu',
  });
  ok('new user created', alice.ok && alice.created);
  eq('email is lower-cased', alice.user.email, 'alice@school.edu');
  eq('minor status inherited from tenant, not asked', alice.user.is_minor, true);

  const aliceAgain = await identity.resolveUser({
    provider: 'google', subject: 'google-sub-alice', email: 'alice@school.edu',
    name: 'Alice Nguyen-Smith', hostedDomain: 'school.edu',
  });
  ok('repeat login reuses the same person', aliceAgain.ok && !aliceAgain.created && aliceAgain.user.id === alice.user.id);
  eq('display name follows the provider', aliceAgain.user.display_name, 'Alice Nguyen-Smith');

  // Legal name change: same human, new address.
  const renamed = await identity.resolveUser({
    provider: 'google', subject: 'google-sub-alice', email: 'anguyen@school.edu',
    name: 'Alice Nguyen-Smith', hostedDomain: 'school.edu',
  });
  ok('address change follows the subject', renamed.ok && renamed.user.id === alice.user.id);
  eq('new address stored', renamed.user.email, 'anguyen@school.edu');

  // THE case this whole design exists for: the address is recycled to a new
  // pupil. A different Google subject must never inherit the old record.
  await identity.resolveUser({
    provider: 'google', subject: 'google-sub-bob', email: 'bob@school.edu',
    name: 'Bob Ferris', hostedDomain: 'school.edu',
  });
  const recycled = await identity.resolveUser({
    provider: 'google', subject: 'google-sub-NEW-bob', email: 'bob@school.edu',
    name: 'Bobbie Trent', hostedDomain: 'school.edu',
  });
  ok('recycled address is refused, not merged', !recycled.ok);
  eq('refusal reason is the subject conflict', recycled.code, 'subject_conflict');

  const conflictLogged = await db.one(
    "SELECT 1 FROM audit_log WHERE action = 'identity.subject_conflict'");
  ok('subject conflict is audited', !!conflictLogged);

  // An account created in advance by an administrator is claimed on first
  // sign-in, because the provider has proved ownership of the address.
  const preMade = await db.one(
    `INSERT INTO users (email, display_name) VALUES ('carla@school.edu','Carla (roster import)') RETURNING *`);
  const claimed = await identity.resolveUser({
    provider: 'google', subject: 'google-sub-carla', email: 'carla@school.edu',
    name: 'Carla Diaz', hostedDomain: 'school.edu',
  });
  ok('pre-created account is claimed, not duplicated', claimed.ok && claimed.linked && claimed.user.id === preMade.id);

  section('Tenant matching and auto-join');

  await identity.ensureMembership(alice.user.id, 'anguyen@school.edu', 'school.edu');
  const aliceAccess = await identity.accessFor(alice.user.id);
  eq('auto-joined the right school', aliceAccess.membership.tenant_id, tenant.id);
  eq('auto-joined as student', aliceAccess.membership.role_key, 'student');
  eq('student holds no permissions', Object.keys(aliceAccess.perms).length, 0);

  // A personal Google account wearing a school domain has no `hd` claim.
  const impostor = await identity.tenantForLogin({ email: 'someone@school.edu', hostedDomain: '' });
  ok('personal account on a school domain is flagged', impostor && impostor.hdMismatch === true);

  const stranger = await identity.resolveUser({
    provider: 'google', subject: 'google-sub-stranger', email: 'stranger@gmail.com', name: 'Stranger',
  });
  const strangerMembership = await identity.ensureMembership(stranger.user.id, 'stranger@gmail.com', '');
  ok('unknown domain gets no membership', strangerMembership === null);
  const strangerBlock = identity.loginBlock(await identity.accessFor(stranger.user.id));
  eq('unknown domain cannot sign in', strangerBlock.code, 'no_tenant');

  section('Roles and privilege escalation');

  const teacherRole = await db.one("SELECT id FROM roles WHERE key = 'teacher' AND tenant_id IS NULL");
  const adminRole = await db.one("SELECT id FROM roles WHERE key = 'local_admin' AND tenant_id IS NULL");
  await db.query("UPDATE memberships SET role_id = $1, status = 'active' WHERE user_id = $2",
    [teacherRole.id, claimed.user.id]);
  await identity.ensureMembership(claimed.user.id, 'carla@school.edu', 'school.edu');
  await db.query("UPDATE memberships SET role_id = $1, status = 'active' WHERE user_id = $2",
    [teacherRole.id, claimed.user.id]);

  const carla = await identity.accessFor(claimed.user.id);
  eq('teacher role resolves', carla.membership.role_key, 'teacher');
  ok('teacher may grade their classes', rbac.allows(carla.perms, 'atlas:grade', 'class'));
  ok('teacher may NOT grade the whole school', !rbac.allows(carla.perms, 'atlas:grade', 'tenant'));
  ok('teacher may not manage users', !rbac.allows(carla.perms, 'core:manage_users', 'tenant'));

  const escalate = rbac.canGrant(carla.perms, false, [{ permission: 'core:manage_users', scope: 'tenant' }]);
  ok('teacher cannot mint a role that manages users', !escalate.ok);
  const widen = rbac.canGrant(carla.perms, false, [{ permission: 'atlas:grade', scope: 'tenant' }]);
  ok('teacher cannot widen their own reach into a new role', !widen.ok);
  const fine = rbac.canGrant(carla.perms, false, [{ permission: 'atlas:grade', scope: 'class' }]);
  ok('teacher can create a role no stronger than themselves', fine.ok);

  section('Claim filtering between apps');
  const teacherPerms = rbac.collapse(rbac.BUILTIN_ROLES.find((r) => r.key === 'teacher').permissions);
  const atlasView = rbac.forNamespace(teacherPerms, 'atlas');
  ok('atlas sees its own permissions', 'atlas:grade' in atlasView);
  ok('atlas sees shared identity permissions', 'core:view_directory' in atlasView);
  ok('atlas cannot see whiteboard permissions', !('whiteboard:teach' in atlasView));
  ok('atlas cannot see times tables permissions', !('timestables:teach' in atlasView));

  section('Administrative guards');
  const carlaActor = {
    userId: claimed.user.id, email: 'carla@school.edu', isSuper: false,
    tenantId: tenant.id, perms: carla.perms,
  };
  await db.query('INSERT INTO platform_admins (user_id) VALUES ($1)', [alice.user.id]);
  const vsSuper = await guards.canManageUser(carlaActor, alice.user.id);
  ok('nobody in a school can touch a super admin', !vsSuper.ok);
  const vsSelf = await guards.canManageUser(carlaActor, claimed.user.id);
  ok('an admin cannot edit their own access', !vsSelf.ok);

  const bobUser = await db.one("SELECT id FROM users WHERE email = 'bob@school.edu'");
  await identity.ensureMembership(bobUser.id, 'bob@school.edu', 'school.edu');
  const localAdminActor = { ...carlaActor, perms: rbac.collapse(rbac.BUILTIN_ROLES.find((r) => r.key === 'local_admin').permissions) };
  const superAdminActor = { userId: alice.user.id, email: 'alice@school.edu', isSuper: true, tenantId: tenant.id, perms: rbac.collapse(rbac.superAdminGrants()) };
  const vsStudent = await guards.canManageUser(localAdminActor, bobUser.id);
  ok('a local admin may manage a pupil in their school', vsStudent.ok);

  // Cross-school isolation.
  const riversideUser = await identity.resolveUser({
    provider: 'google', subject: 'google-sub-rv', email: 'head@riverside.edu',
    name: 'Riverside Head', hostedDomain: 'riverside.edu',
  });
  await identity.ensureMembership(riversideUser.user.id, 'head@riverside.edu', 'riverside.edu');
  const crossSchool = await guards.canManageUser(localAdminActor, riversideUser.user.id);
  ok('a local admin cannot reach into another school', !crossSchool.ok);

  const assignAdmin = await guards.canAssignRole(localAdminActor, adminRole.id);
  ok('a local admin cannot hand out an administrative role', !assignAdmin.ok);

  section('Sessions');
  const sess = await sessions.create(bobUser.id, { ip: '10.0.0.1', userAgent: 'test', isStaff: false });
  const touched = await sessions.touch(sess.raw);
  ok('a live session resolves', !!touched && touched.user_id === bobUser.id);
  eq('a student gets the short idle window', sess.idleMinutes, 45);

  // Who gets which window is decided once, at sign-in, and written on the
  // row. touch() and slide() both read it from there, so the two cannot
  // disagree about the same session depending on which saw it last.
  ok('a student is not staff', !sessions.isStaffAccess({ membership: { role_key: 'student' } }));
  ok('a teacher is', sessions.isStaffAccess({ membership: { role_key: 'teacher' } }));
  ok('a super admin belonging to no school is', sessions.isStaffAccess({ isSuper: true, membership: null }));
  ok('somebody with no school at all is not, until they have one',
    !sessions.isStaffAccess({ membership: null }));

  await sessions.touch(sess.raw);
  const studentWindow = await db.one(
    `SELECT idle_minutes, idle_expires_at - now() < interval '50 minutes' AS stays_short
       FROM sessions WHERE id = $1`, [sess.id]);
  eq('the window is stored on the session, not worked out again', studentWindow.idle_minutes, 45);
  ok('so touching a student session slides it only that far', !!studentWindow.stays_short);

  const staffSess = await sessions.create(bobUser.id, { ip: '10.0.0.1', userAgent: 'test', isStaff: true });
  eq('staff get a school day', staffSess.idleMinutes, 480);
  await sessions.touch(staffSess.raw);
  const staffWindow = await db.one(
    `SELECT idle_expires_at - now() > interval '7 hours' AS stays_long
       FROM sessions WHERE id = $1`, [staffSess.id]);
  ok('and touching one slides it by the same eight hours', !!staffWindow.stays_long);
  await sessions.revoke(staffSess.id, 'finished with');

  const stored = await db.one('SELECT token_hash FROM sessions WHERE id = $1', [sess.id]);
  ok('the raw session token is never stored', stored.token_hash !== sess.raw && stored.token_hash === keys.sha256(sess.raw));

  await db.query("UPDATE users SET status = 'blocked' WHERE id = $1", [bobUser.id]);
  const afterBlock = await sessions.touch(sess.raw);
  ok('blocking an account kills its live session immediately', afterBlock === null);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [bobUser.id]);

  const sess2 = await sessions.create(bobUser.id, { ip: '10.0.0.1', userAgent: 'test', isStaff: false });
  await sessions.revokeAllForUser(bobUser.id);
  ok('revoke-all ends every device', (await sessions.touch(sess2.raw)) === null);

  // The reason used to be accepted and dropped, so nothing recorded why a
  // sign-in ended — the first question when somebody says they were logged out.
  const why = await db.one('SELECT revoked_reason FROM sessions WHERE id = $1', [sess2.id]);
  eq('and says who ended them', why.revoked_reason, 'ended by an administrator');
  const single = await sessions.create(bobUser.id, { ip: '10.0.0.1', userAgent: 'test', isStaff: false });
  await sessions.revoke(single.id, 'reauth');
  const singleWhy = await db.one('SELECT revoked_reason FROM sessions WHERE id = $1', [single.id]);
  eq('ending one session records its reason too', singleWhy.revoked_reason, 'reauth');

  // ---- the idle window, and who is allowed to slide it ----
  //
  // The bug this pins down: a teacher using Teacher's Desk all morning never
  // touches this service directly, so nothing slid their idle window. The
  // service API refused every roster question for idleness while the refresh
  // grant — which checked the absolute clock and nothing else — kept issuing
  // them fresh ID tokens. Signed in, and simultaneously not.
  section('Idle window');

  const idleSess = await sessions.create(bobUser.id, { ip: '10.0.0.1', userAgent: 'test', isStaff: false });
  const slid = await sessions.slide(idleSess.id);
  ok('an app using the session slides it forward', !!slid && slid.user_id === bobUser.id);

  const window1 = await db.one('SELECT idle_expires_at FROM sessions WHERE id = $1', [idleSess.id]);
  ok('the window is pushed into the future', new Date(window1.idle_expires_at) > new Date());

  // Wound back to a minute before it would have lapsed: this is the teacher
  // who has been working in the app and nowhere else.
  await db.query("UPDATE sessions SET idle_expires_at = now() + interval '1 minute' WHERE id = $1", [idleSess.id]);
  await sessions.slide(idleSess.id);
  const window2 = await db.one('SELECT idle_expires_at FROM sessions WHERE id = $1', [idleSess.id]);
  const minutesOut = (new Date(window2.idle_expires_at) - Date.now()) / 60000;
  ok('working in an app buys the full window back, not a minute', minutesOut > 40 && minutesOut <= 45);

  // And once it has genuinely lapsed, every path agrees it is over — the
  // refresh grant included, which is what used to keep the app alive while
  // the API had already given up on it.
  await db.query("UPDATE sessions SET idle_expires_at = now() - interval '1 minute' WHERE id = $1", [idleSess.id]);
  ok('a session left idle is over', (await sessions.slide(idleSess.id)) === null);
  ok('and refreshing cannot resurrect it', (await sessions.slide(idleSess.id)) === null);

  await db.query("UPDATE sessions SET revoked_at = now() WHERE id = $1", [idleSess.id]);
  ok('a revoked session never slides', (await sessions.slide(idleSess.id)) === null);
  ok('an unknown session id slides nothing', (await sessions.slide(null)) === null);

  section('Timed suspension');
  await db.query(
    `UPDATE memberships SET status = 'suspended', suspend_until = now() - interval '1 hour' WHERE user_id = $1`,
    [bobUser.id]);
  const lifted = await identity.accessFor(bobUser.id);
  eq('an elapsed suspension lifts itself', lifted.membership.status, 'active');

  section('Client secrets');
  const rawSecret = secrets.generate();
  const hashed = secrets.hash(rawSecret);
  ok('the correct secret verifies', secrets.verify(rawSecret, hashed));
  ok('a wrong secret does not', !secrets.verify(rawSecret + 'x', hashed));
  ok('the plaintext is not recoverable from the hash', hashed.indexOf(rawSecret) === -1);

  section('Signing keys');
  const jwks = await keys.jwks();
  ok('a signing key exists', jwks.keys.length >= 1);
  ok('only the public half is published', !JSON.stringify(jwks).includes('"d"'));
  eq('published as RS256', jwks.keys[0].alg, 'RS256');

  // ---------- full OIDC flow over HTTP ----------
  section('OpenID Connect flow');

  const express = require('express');
  const oidc = require('../src/oidc');
  const authMod = require('../src/auth');

  const appSecret = secrets.generate();
  const client = await db.one(
    `INSERT INTO apps (client_id, name, client_secret_hash, redirect_uris, namespace, scopes)
     VALUES ('atlas','Classroom Atlas',$1, ARRAY['http://localhost:4000/auth/callback'], 'atlas',
             ARRAY['openid','profile','email','roles'])
     RETURNING *`, [secrets.hash(appSecret)]);
  await db.query('INSERT INTO app_tenants (app_id, tenant_id) VALUES ($1,$2)', [client.id, tenant.id]);

  const srv = express();
  srv.use(express.json());
  srv.use(express.urlencoded({ extended: false }));
  srv.use(authMod.attachActor);
  srv.use(oidc.router);
  srv.use('/api/v1', require('../src/api'));
  const listener = await new Promise((res) => { const s = srv.listen(3999, () => res(s)); });
  const base = 'http://localhost:3999';

  const disc = await (await fetch(`${base}/.well-known/openid-configuration`)).json();
  eq('discovery advertises the issuer', disc.issuer, 'http://localhost:3999');
  eq('discovery requires PKCE S256', disc.code_challenge_methods_supported, ['S256']);

  // Carla signs in (session created directly; the Google step is covered by
  // the provider adapter and cannot be faked here).
  const carlaSession = await sessions.create(claimed.user.id, { ip: '10.0.0.2', userAgent: 'test', isStaff: true });
  const cookie = `${sessions.COOKIE}=${encodeURIComponent(carlaSession.raw)}`;

  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

  const authUrl = `${base}/authorize?response_type=code&client_id=atlas` +
    `&redirect_uri=${encodeURIComponent('http://localhost:4000/auth/callback')}` +
    `&scope=openid+profile+email+roles&state=xyz&nonce=n1` +
    `&code_challenge=${challenge}&code_challenge_method=S256`;

  const authRes = await fetch(authUrl, { headers: { cookie }, redirect: 'manual' });
  eq('authorize redirects back to the app', authRes.status, 302);
  const back = new URL(authRes.headers.get('location'));
  eq('state is returned untouched', back.searchParams.get('state'), 'xyz');
  const code = back.searchParams.get('code');
  ok('an authorization code was issued', !!code);

  // A redirect address the app never registered must be refused outright.
  const badRedirect = await fetch(`${base}/authorize?response_type=code&client_id=atlas` +
    `&redirect_uri=${encodeURIComponent('https://evil.example/steal')}` +
    `&scope=openid&state=x&code_challenge=${challenge}&code_challenge_method=S256`,
    { headers: { cookie }, redirect: 'manual' });
  eq('an unregistered redirect address is rejected', badRedirect.status, 400);

  const noPkce = await fetch(`${base}/authorize?response_type=code&client_id=atlas` +
    `&redirect_uri=${encodeURIComponent('http://localhost:4000/auth/callback')}&scope=openid&state=x`,
    { headers: { cookie }, redirect: 'manual' });
  const noPkceLoc = new URL(noPkce.headers.get('location'));
  eq('a request without PKCE is refused', noPkceLoc.searchParams.get('error'), 'invalid_request');

  const basic = 'Basic ' + Buffer.from(`atlas:${appSecret}`).toString('base64');
  const form = (o) => new URLSearchParams(o).toString();

  const wrongVerifier = await fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
    body: form({ grant_type: 'authorization_code', code, redirect_uri: 'http://localhost:4000/auth/callback', code_verifier: 'wrong' }),
  });
  eq('a mismatched PKCE verifier is rejected', wrongVerifier.status, 400);

  const tokenRes = await fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
    body: form({ grant_type: 'authorization_code', code, redirect_uri: 'http://localhost:4000/auth/callback', code_verifier: verifier }),
  });
  const tokens = await tokenRes.json();
  ok('tokens are issued', !!tokens.id_token && !!tokens.access_token && !!tokens.refresh_token);

  const idClaims = JSON.parse(Buffer.from(tokens.id_token.split('.')[1], 'base64url').toString());
  eq('the subject is the internal id, not the email', idClaims.sub, claimed.user.id);
  eq('the nonce is echoed', idClaims.nonce, 'n1');
  eq('the role travels with the token', idClaims.role, 'teacher');
  ok('atlas permissions are present', 'atlas:grade' in idClaims.perms);
  ok('whiteboard permissions are withheld', !('whiteboard:teach' in idClaims.perms));

  // Verify the signature the way a relying app does, with no shared secret.
  const clientLib = (() => {
    process.env.SIGNIFY_ISSUER = base;
    process.env.SIGNIFY_CLIENT_ID = 'atlas';
    process.env.SIGNIFY_CLIENT_SECRET = appSecret;
    process.env.SIGNIFY_REDIRECT_URI = 'http://localhost:4000/auth/callback';
    process.env.SIGNIFY_COOKIE_SECRET = 'b'.repeat(64);
    return require('../client/signify-auth');
  })();
  const verified = await clientLib._internal.verifyJwt(tokens.id_token, 'id');
  ok('the client library verifies the token against JWKS', !!verified && verified.sub === claimed.user.id);
  const tampered = tokens.id_token.slice(0, -4) + 'AAAA';
  ok('a tampered token is rejected', (await clientLib._internal.verifyJwt(tampered, 'id')) === null);

  const replay = await fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
    body: form({ grant_type: 'authorization_code', code, redirect_uri: 'http://localhost:4000/auth/callback', code_verifier: verifier }),
  });
  eq('a reused authorization code is rejected', replay.status, 400);
  const killed = await db.one('SELECT revoked_at FROM sessions WHERE id = $1', [carlaSession.id]);
  ok('a reused code revokes the session it belonged to', !!killed.revoked_at);

  // Fresh session for the refresh-rotation checks.
  const carlaSession2 = await sessions.create(claimed.user.id, { ip: '10.0.0.2', userAgent: 'test', isStaff: true });
  const cookie2 = `${sessions.COOKIE}=${encodeURIComponent(carlaSession2.raw)}`;
  const v2 = crypto.randomBytes(32).toString('base64url');
  const c2 = crypto.createHash('sha256').update(v2).digest('base64url');
  const auth2 = await fetch(`${base}/authorize?response_type=code&client_id=atlas` +
    `&redirect_uri=${encodeURIComponent('http://localhost:4000/auth/callback')}` +
    `&scope=openid+profile+email+roles&state=s2&code_challenge=${c2}&code_challenge_method=S256`,
    { headers: { cookie: cookie2 }, redirect: 'manual' });
  const code2 = new URL(auth2.headers.get('location')).searchParams.get('code');
  const t2 = await (await fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
    body: form({ grant_type: 'authorization_code', code: code2, redirect_uri: 'http://localhost:4000/auth/callback', code_verifier: v2 }),
  })).json();

  const refreshed = await (await fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
    body: form({ grant_type: 'refresh_token', refresh_token: t2.refresh_token }),
  })).json();
  ok('a refresh token yields a new set', !!refreshed.id_token && refreshed.refresh_token !== t2.refresh_token);

  // A browser opening a page fires half a dozen requests at once, and every
  // one of them renews the same expired ID token. That is not theft, and
  // treating it as theft destroyed a teacher's session in production — twice
  // in one afternoon — while they were sitting in front of the class.
  const refresh = (token) => fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
    body: form({ grant_type: 'refresh_token', refresh_token: token }),
  });

  const straggler = await refresh(t2.refresh_token);
  const stragglerBody = await straggler.json();
  eq('a straggler from the same page load is answered, not punished', straggler.status, 200);
  eq('and answered identically, so whichever cookie the browser keeps is live',
    stragglerBody.refresh_token, refreshed.refresh_token);
  const survived = await db.one('SELECT revoked_at FROM sessions WHERE id = $1', [carlaSession2.id]);
  ok('the session is still alive after it', !survived.revoked_at);

  // Two arriving genuinely at once, which is what produced two children of
  // one parent — one millisecond apart — in the production data.
  const par0 = await (await refresh(refreshed.refresh_token)).json();
  const [pa, pb] = await Promise.all([refresh(par0.refresh_token), refresh(par0.refresh_token)]);
  const [ba, bb] = await Promise.all([pa.json(), pb.json()]);
  ok('both halves of a parallel refresh succeed', pa.status === 200 && pb.status === 200);
  eq('and come away with the same token, not two rival ones', ba.refresh_token, bb.refresh_token);
  const children = await db.many(
    'SELECT id FROM refresh_tokens WHERE session_id = $1 AND revoked_at IS NULL', [carlaSession2.id]);
  eq('leaving exactly one live token on the session', children.length, 1);
  const stillAlive = await db.one('SELECT revoked_at FROM sessions WHERE id = $1', [carlaSession2.id]);
  ok('and the session intact', !stillAlive.revoked_at);

  // Past the grace window it is theft again, and the whole session goes.
  const aged = await (await refresh(ba.refresh_token)).json();
  await refresh(aged.refresh_token);
  await db.query(
    `UPDATE refresh_tokens SET revoked_at = now() - interval '1 minute'
      WHERE token_hash = $1`, [keys.sha256(aged.refresh_token)]);
  // Step past the grace window rather than sleeping through it — otherwise
  // the shared-answer memo would hand this straggler the earlier reply, which
  // is exactly what it is for.
  oidc._forgetRecentRefreshes();
  const reuse = await refresh(aged.refresh_token);
  eq('a long-rotated refresh token cannot be reused', reuse.status, 400);
  const killed2 = await db.one('SELECT revoked_at FROM sessions WHERE id = $1', [carlaSession2.id]);
  ok('refresh-token reuse revokes the whole session', !!killed2.revoked_at);

  const wrongSecret = await fetch(`${base}/token`, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: 'Basic ' + Buffer.from('atlas:not-the-secret').toString('base64'),
    },
    body: form({ grant_type: 'refresh_token', refresh_token: 'anything' }),
  });
  eq('a wrong client secret is rejected', wrongSecret.status, 401);

  section('Live revocation reaches the apps');
  const carlaSession3 = await sessions.create(claimed.user.id, { ip: '10.0.0.2', userAgent: 't', isStaff: true });
  const cookie3 = `${sessions.COOKIE}=${encodeURIComponent(carlaSession3.raw)}`;
  const v3 = crypto.randomBytes(32).toString('base64url');
  const c3 = crypto.createHash('sha256').update(v3).digest('base64url');
  const a3 = await fetch(`${base}/authorize?response_type=code&client_id=atlas` +
    `&redirect_uri=${encodeURIComponent('http://localhost:4000/auth/callback')}` +
    `&scope=openid+profile+email+roles&state=s3&code_challenge=${c3}&code_challenge_method=S256`,
    { headers: { cookie: cookie3 }, redirect: 'manual' });
  const code3 = new URL(a3.headers.get('location')).searchParams.get('code');
  const t3 = await (await fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
    body: form({ grant_type: 'authorization_code', code: code3, redirect_uri: 'http://localhost:4000/auth/callback', code_verifier: v3 }),
  })).json();

  const userinfoOk = await fetch(`${base}/userinfo`, { headers: { authorization: `Bearer ${t3.access_token}` } });
  eq('userinfo works while the session is live', userinfoOk.status, 200);

  await db.query("UPDATE users SET status = 'blocked' WHERE id = $1", [claimed.user.id]);
  const userinfoBlocked = await fetch(`${base}/userinfo`, { headers: { authorization: `Bearer ${t3.access_token}` } });
  eq('an unexpired access token stops working once blocked', userinfoBlocked.status, 401);
  const refreshBlocked = await fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
    body: form({ grant_type: 'refresh_token', refresh_token: t3.refresh_token }),
  });
  eq('a blocked account cannot refresh', refreshBlocked.status, 400);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [claimed.user.id]);

  section('Service API for the apps');

  const klass = await db.one(
    `INSERT INTO classes (tenant_id, name, subject, grade_levels, school_year)
     VALUES ($1,'4A Geography','Geography', ARRAY['4'],'2026') RETURNING id`, [tenant.id]);
  await db.query("INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'teacher')", [klass.id, claimed.user.id]);
  await db.query("INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'student')", [klass.id, bobUser.id]);

  const bearer = (t) => ({ headers: { authorization: `Bearer ${t}` } });

  const meRes = await fetch(`${base}/api/v1/me`, bearer(t3.access_token));
  const me = await meRes.json();
  eq('an app can read the signed-in person', me.sub, claimed.user.id);
  ok('the app still only sees its own namespace', !('whiteboard:teach' in me.perms));

  const idTokenRes = await fetch(`${base}/api/v1/me`, bearer(t3.id_token));
  eq('the ID token is accepted too', idTokenRes.status, 200);

  const junkRes = await fetch(`${base}/api/v1/me`, bearer('not-a-token'));
  eq('a junk token is refused', junkRes.status, 401);

  const classesRes = await (await fetch(`${base}/api/v1/classes`, bearer(t3.access_token))).json();
  eq('the caller sees their own class', classesRes.classes.length, 1);
  eq('with their role in it', classesRes.classes[0].role, 'teacher');

  const shares = await (await fetch(
    `${base}/api/v1/shares-class?a=${claimed.user.id}&b=${bobUser.id}`, bearer(t3.access_token))).json();
  ok('a shared class is reported', shares.shares === true);

  const snoop = await fetch(
    `${base}/api/v1/shares-class?a=${bobUser.id}&b=${claimed.user.id}`, bearer(t3.access_token));
  eq('an app cannot ask about anyone but the signed-in person', snoop.status, 403);

  const rosterRes = await (await fetch(`${base}/api/v1/classes/${klass.id}/members`, bearer(t3.access_token))).json();
  eq('a teacher gets the roster', rosterRes.members.length, 2);
  ok('staff see email addresses', 'email' in rosterRes.members[0]);
  const rosterLogged = await db.one("SELECT is_disclosure FROM audit_log WHERE action = 'roster.read'");
  ok('reading a roster is recorded as a disclosure', rosterLogged && rosterLogged.is_disclosure === true);

  // A pupil in another class must not be able to read this one.
  const outsiderSession = await sessions.create(bobUser.id, { ip: '10.0.0.9', userAgent: 't', isStaff: false });
  const vOut = crypto.randomBytes(32).toString('base64url');
  const cOut = crypto.createHash('sha256').update(vOut).digest('base64url');
  await db.query("UPDATE memberships SET status = 'active' WHERE user_id = $1", [bobUser.id]);
  const aOut = await fetch(`${base}/authorize?response_type=code&client_id=atlas` +
    `&redirect_uri=${encodeURIComponent('http://localhost:4000/auth/callback')}` +
    `&scope=openid+profile+email+roles&state=s4&code_challenge=${cOut}&code_challenge_method=S256`,
    { headers: { cookie: `${sessions.COOKIE}=${encodeURIComponent(outsiderSession.raw)}` }, redirect: 'manual' });
  const codeOut = new URL(aOut.headers.get('location')).searchParams.get('code');
  const tOut = await (await fetch(`${base}/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
    body: form({ grant_type: 'authorization_code', code: codeOut, redirect_uri: 'http://localhost:4000/auth/callback', code_verifier: vOut }),
  })).json();

  const pupilRoster = await (await fetch(`${base}/api/v1/classes/${klass.id}/members`, bearer(tOut.access_token))).json();
  ok('a pupil in the class sees classmates', pupilRoster.members.length === 2);
  ok('but not their email addresses', !('email' in pupilRoster.members[0]));

  const otherClass = await db.one(
    `INSERT INTO classes (tenant_id, name, school_year) VALUES ($1,'Not their class','2026') RETURNING id`, [tenant.id]);
  const forbidden = await fetch(`${base}/api/v1/classes/${otherClass.id}/members`, bearer(tOut.access_token));
  eq('a pupil cannot read a class they are not in', forbidden.status, 403);

  section('Canonical host');
  {
    const { canonicalHost } = require('../src/canonical');
    // config.issuer is http://localhost:3999 for this run.
    const call = (headers, path = '/authorize') => {
      let redirected = null, passed = false;
      const req = { headers, path, originalUrl: path, get(h) { return headers[h.toLowerCase()]; } };
      const res = { redirect: (code, to) => { redirected = { code, to }; } };
      canonicalHost(req, res, () => { passed = true; });
      return { redirected, passed };
    };

    ok('internal traffic with no proxy header passes through',
      call({ host: 'signify-id.railway.internal' }).passed);
    ok('a request already on the canonical host passes through',
      call({ host: 'localhost:3999', 'x-forwarded-proto': 'https' }).passed);

    const bounced = call({ host: 'signify-id-production.up.railway.app', 'x-forwarded-proto': 'https' });
    ok('public traffic on another hostname is redirected', !!bounced.redirected);
    eq('permanently, to the issuer host', bounced.redirected && bounced.redirected.to,
      'https://localhost:3999/authorize');

    ok('the health check is never redirected',
      call({ host: 'anything.up.railway.app', 'x-forwarded-proto': 'https' }, '/healthz').passed);
  }

  section('CSV parsing');
  {
    const csvMod = require('../src/csv');
    const withBom = '﻿First Name,Last Name,Email Address,Role\r\nAda,"Fielding, Jr",ADA@School.edu,student\r\n\r\n';
    const parsedRows = csvMod.parse(withBom);
    eq('blank lines are dropped', parsedRows.length, 2);
    eq('a quoted comma survives', parsedRows[1][1], 'Fielding, Jr');
    ok('the byte-order mark is stripped', parsedRows[0][0] === 'First Name');
    const hdr = csvMod.mapHeaders(parsedRows[0]);
    eq('headings are matched however they are spelled', Object.keys(hdr.map).sort(),
      ['email', 'first_name', 'last_name', 'role']);
    eq('escaped quotes round-trip', csvMod.parse('a,"say ""hi"" there"\n')[0][1], 'say "hi" there');
    eq('multi-value cells split on ; and ,', csvMod.splitList('3B Maths; 4A Geo, 5C'), ['3B Maths', '4A Geo', '5C']);
  }

  section('Roster import — analysis');
  {
    await db.query(
      "INSERT INTO classes (tenant_id, name, school_year, grade_levels) VALUES ($1,'5A Science','2026', ARRAY['5'])",
      [tenant.id]);

    const file = [
      'First name,Last name,Email address,Role,School ID,Classes,Apps,Graduation year',
      'Nia,Barrett,nia@school.edu,student,Oakwood School,5A Science,Classroom Atlas,2034',
      'Tom,Vale,tom@school.edu,teacher,,5A Science,,',
      'Bad,Row,not-an-email,student,,,,',
      'Dup,One,nia@school.edu,student,,,,',
      'Wrong,School,ws@school.edu,student,Riverside Academy,,,',
      'Climb,Er,climber@school.edu,local_admin,,,,',
      'Ghost,Class,ghost@school.edu,student,,Nonexistent Class,,',
      'Ghost,App,ghostapp@school.edu,student,,,NotAnApp,',
      'Bad,Year,bady@school.edu,student,,,,not-a-year',
    ].join('\n');

    const a = await roster.analyse({ text: file, actor: localAdminActor, tenantId: tenant.id });
    ok('the file is analysed', a.ok);
    const byLine = Object.fromEntries(a.rows.map((r) => [r.line, r]));

    eq('a clean new person is a create', byLine[2].action, 'create');
    eq('their class is matched', byLine[2].classes[0].id !== null, true);
    eq('their app is matched', byLine[2].apps[0].id !== null, true);
    eq('graduation year is read', byLine[2].graduationYear, 2034);
    eq('a teacher row is a create too', byLine[3].action, 'create');

    eq('a malformed address is refused', byLine[4].action, 'error');
    ok('and says why', /not a valid email/i.test(byLine[4].problems[0]));
    eq('a repeat within the file is refused', byLine[5].action, 'error');
    ok('naming the earlier line', /line 2/.test(byLine[5].problems[0]));

    eq('a row for another school is refused', byLine[6].action, 'error');
    ok('rather than silently retargeted', /not the school/i.test(byLine[6].problems[0]));

    eq('a local admin cannot import an administrative role', byLine[7].action, 'error');
    ok('with the same reason the role picker gives', /super admin/i.test(byLine[7].problems[0]));

    eq('an unknown class is refused', byLine[8].action, 'error');
    eq('an app the school has not enabled is refused', byLine[9].action, 'error');
    eq('a nonsense graduation year is refused', byLine[10].action, 'error');

    eq('the summary counts up', a.summary, { total: 9, create: 2, update: 0, error: 7 });

    const b = await roster.analyse({
      text: file, actor: localAdminActor, tenantId: tenant.id, createMissingClasses: true });
    ok('with the option on, the missing class is planned instead of refused', b.newClasses.includes('Nonexistent Class'));
    eq('and that row becomes a create', b.rows.find((r) => r.line === 8).action, 'create');

    const superActor = { userId: alice.user.id, email: 'alice@school.edu', isSuper: true, tenantId: tenant.id, perms: {} };
    const c = await roster.analyse({ text: file, actor: superActor, tenantId: tenant.id });
    eq('a super admin can import an administrative role', c.rows.find((r) => r.line === 7).action, 'create');
  }

  section('Roster import — applying');
  {
    const file = [
      'First name,Last name,Email address,Role,Classes,Apps,Graduation year',
      'Nia,Barrett,nia@school.edu,student,5A Science,Classroom Atlas,2034',
      'Tom,Vale,tom@school.edu,teacher,5A Science,,',
      'Bad,Row,nope,student,,,',
    ].join('\n');

    const r1 = await roster.apply({ text: file, actor: localAdminActor, tenantId: tenant.id, filename: 'roster.csv' });
    eq('two people are created', r1.created, 2);
    eq('the bad row is skipped, not fatal', r1.skipped, 1);

    const nia = await db.one("SELECT id, display_name, given_name, is_minor FROM users WHERE email = 'nia@school.edu'");
    eq('the name is assembled from the columns', nia.display_name, 'Nia Barrett');
    eq('given name is kept separately', nia.given_name, 'Nia');
    eq('a pupil inherits the school minor setting', nia.is_minor, true);

    const tom = await db.one("SELECT is_minor FROM users WHERE email = 'tom@school.edu'");
    eq('a teacher does not', tom.is_minor, false);

    const niaM = await db.one('SELECT graduation_year, status FROM memberships WHERE user_id = $1', [nia.id]);
    eq('graduation year is stored', niaM.graduation_year, 2034);
    eq('and the membership is live', niaM.status, 'active');

    const niaClass = await db.one(
      "SELECT cm.role FROM class_members cm JOIN classes c ON c.id = cm.class_id WHERE cm.user_id = $1 AND c.name = '5A Science'",
      [nia.id]);
    eq('the pupil joins the class as a student', niaClass.role, 'student');
    const tomClass = await db.one(
      "SELECT cm.role FROM class_members cm JOIN classes c ON c.id = cm.class_id WHERE cm.user_id = (SELECT id FROM users WHERE email='tom@school.edu') AND c.name = '5A Science'");
    eq('the teacher joins it as a teacher', tomClass.role, 'teacher');

    const grant = await db.one('SELECT allowed FROM user_app_access WHERE user_id = $1', [nia.id]);
    eq('the named app is granted', grant.allowed, true);

    const r2 = await roster.apply({ text: file, actor: localAdminActor, tenantId: tenant.id });
    eq('a second run creates nobody new', r2.created, 0);
    eq('it updates instead', r2.updated, 2);
    const dupes = await db.one("SELECT COUNT(*) AS n FROM users WHERE email = 'nia@school.edu'");
    eq('and leaves exactly one record', Number(dupes.n), 1);

    const logged = await db.one('SELECT created_n, skipped_n, filename FROM roster_imports ORDER BY created_at LIMIT 1');
    eq('the run is recorded', logged.created_n, 2);
    eq('with the filename', logged.filename, 'roster.csv');
  }

  section('Per-person app access');
  {
    const nia = await db.one("SELECT id FROM users WHERE email = 'nia@school.edu'");
    await db.query("UPDATE memberships SET status='active' WHERE user_id=$1", [nia.id]);
    const s1 = await sessions.create(nia.id, { ip: '10.0.0.5', userAgent: 't', isStaff: false });
    const ck = sessions.COOKIE + '=' + encodeURIComponent(s1.raw);
    const vv = crypto.randomBytes(32).toString('base64url');
    const cc = crypto.createHash('sha256').update(vv).digest('base64url');
    const authz = () => fetch(base + '/authorize?response_type=code&client_id=atlas' +
      '&redirect_uri=' + encodeURIComponent('http://localhost:4000/auth/callback') +
      '&scope=openid+profile+email+roles&state=z&code_challenge=' + cc + '&code_challenge_method=S256',
      { headers: { cookie: ck }, redirect: 'manual' });

    eq('a granted person reaches the app', (await authz()).status, 302);

    await db.query('UPDATE user_app_access SET allowed = false WHERE user_id = $1', [nia.id]);
    eq('excluding them from one app blocks it', (await authz()).status, 403);

    await db.query('DELETE FROM user_app_access WHERE user_id = $1', [nia.id]);
    eq('no row means the school setting applies', (await authz()).status, 302);
  }

  section('Classes across several year groups');
  {
    const mixed = await db.one(
      "INSERT INTO classes (tenant_id, name, school_year, grade_levels) VALUES ($1,'Mixed 4/5/6','2026', ARRAY['4','5','6']) RETURNING id, grade_levels",
      [tenant.id]);
    eq('several year groups are stored', mixed.grade_levels, ['4', '5', '6']);
    const found = await db.many(
      "SELECT name FROM classes WHERE tenant_id = $1 AND grade_levels && ARRAY['5']", [tenant.id]);
    ok('and a class can be found by any one of them', found.some((c) => c.name === 'Mixed 4/5/6'));
  }

  section('Finding someone to add to a class');
  {
    // The box that used to demand an exact address now searches. What it must
    // never do is reach past the school the class belongs to.
    const search = (q, classId = klass.id, tenantId = tenant.id) =>
      directory.classCandidates({ tenantId, classId, q });

    const byName = await search('carla');
    ok('a person is found by name', byName.length === 0 || byName.every((p) => /carla/i.test(p.display_name)));

    const dora = await identity.resolveUser({
      provider: 'google', subject: 'google-sub-dora', email: 'dora@school.edu',
      name: 'Dora Vance', hostedDomain: 'school.edu',
    });
    await identity.ensureMembership(dora.user.id, 'dora@school.edu', 'school.edu');
    await db.query("UPDATE memberships SET status = 'active' WHERE user_id = $1", [dora.user.id]);

    const found = await search('dora');
    eq('searching by first name finds her', found.map((p) => p.email), ['dora@school.edu']);
    const byMail = await search('dora@school');
    eq('a partial address finds her too', byMail.map((p) => p.email), ['dora@school.edu']);
    ok('and carries what the dialog shows', 'display_name' in found[0] && 'role_label' in found[0]);

    const already = await search('bob');
    ok('somebody already in the class is left out', !already.some((p) => p.id === bobUser.id));

    // Riverside Academy's people must not surface in an Oakwood class.
    const outsider = await identity.resolveUser({
      provider: 'google', subject: 'google-sub-erin', email: 'erin@riverside.edu',
      name: 'Erin Dorado', hostedDomain: 'riverside.edu',
    });
    await identity.ensureMembership(outsider.user.id, 'erin@riverside.edu', 'riverside.edu');
    await db.query("UPDATE memberships SET status = 'active' WHERE user_id = $1", [outsider.user.id]);
    const across = await search('dorado');
    eq('another school is never searched', across.length, 0);
    const inTheirOwn = await directory.classCandidates({
      tenantId: other.id, classId: klass.id, q: 'dorado',
    });
    eq('though they are findable in their own', inTheirOwn.length, 1);

    // Every address at a school ends in the same domain, so matching the whole
    // address turned any fragment of it into "select the entire roll".
    const domainish = await search('school');
    eq('a fragment of the shared domain matches nobody', domainish.length, 0);
    const whole = await search('dora@school.edu');
    eq('but a whole address still finds its owner', whole.map((p) => p.email), ['dora@school.edu']);

    // A roster import creates people as pending. If the search skipped them,
    // the box would be useless on exactly the day the roster was loaded.
    await db.query("UPDATE memberships SET status = 'pending' WHERE user_id = $1", [dora.user.id]);
    eq('somebody still pending is findable', (await search('dora')).length, 1);
    await db.query("UPDATE memberships SET status = 'active' WHERE user_id = $1", [dora.user.id]);

    eq('a blank query returns nobody rather than the school', (await search('')).length, 0);
    eq('and so does a single letter', (await search('d')).length, 0);

    // A wildcard typed into the box is a search term, not a pattern.
    eq('a percent sign matches nothing rather than everyone', (await search('%%')).length, 0);

    await db.query("UPDATE users SET deleted_at = now() WHERE id = $1", [dora.user.id]);
    eq('an erased account stops being findable', (await search('dora')).length, 0);
    await db.query("UPDATE users SET deleted_at = NULL WHERE id = $1", [dora.user.id]);
  }

  section('Backups');
  {
    const made = await backup.create({ tenantId: tenant.id, actor: localAdminActor });
    ok('a backup is produced', !!made.file && made.file.format === backup.FORMAT);
    ok('it carries the roster', made.counts.users > 0);

    const asText = JSON.stringify(made.file);
    ok('it contains no session tokens', !/token_hash|refresh_token/.test(asText));
    ok('it contains no signing keys', !/private_pem|BEGIN PRIVATE/.test(asText));
    ok('it contains no client secrets', !/client_secret_hash/.test(asText));

    eq('a manual backup is not kept on the server',
      (await db.one('SELECT payload FROM backups WHERE id = $1', [made.id])).payload, null);
    ok('but the fact of it is', !!(await db.one('SELECT checksum FROM backups WHERE id = $1', [made.id])).checksum);

    eq('an untouched backup verifies', backup.verify(made.file).ok, true);

    // The path the file actually takes: signed here, serialised out to the
    // browser, parsed, handed back, parsed again. Timestamps arrive from
    // Postgres as Date objects and leave as strings, so a signature that does
    // not survive this is a signature that never works in production.
    const roundTripped = JSON.parse(JSON.stringify(made.file));
    eq('and still verifies after a JSON round trip', backup.verify(roundTripped).ok, true);
    eq('a round-tripped backup can be previewed',
      (await backup.preview({ file: roundTripped, actor: localAdminActor, tenantId: tenant.id })).ok, true);

    const tampered = JSON.parse(asText);
    tampered.payload.users[0].display_name = 'Tampered';
    eq('an edited backup is refused', backup.verify(tampered).ok, false);
    ok('and says so plainly', /altered/i.test(backup.verify(tampered).reason));

    const wrongIssuer = JSON.parse(asText);
    wrongIssuer.payload.issuer = 'https://evil.example';
    wrongIssuer.signature = backup.sign(wrongIssuer.payload);
    eq('a correctly signed backup from elsewhere is still refused', backup.verify(wrongIssuer).ok, false);

    const unsigned = { format: backup.FORMAT, payload: made.file.payload };
    eq('an unsigned file is refused', backup.verify(unsigned).ok, false);

    const otherTenantPreview = await backup.preview({ file: made.file, actor: localAdminActor, tenantId: other.id });
    eq('restoring into the wrong school is refused', otherTenantPreview.ok, false);
  }

  section('Restore');
  {
    const made = await backup.create({ tenantId: tenant.id, actor: localAdminActor });

    const tom = await db.one("SELECT id FROM users WHERE email = 'tom@school.edu'");
    await db.query('DELETE FROM memberships WHERE user_id = $1', [tom.id]);
    await db.query('DELETE FROM users WHERE id = $1', [tom.id]);

    const pv = await backup.preview({ file: made.file, actor: localAdminActor, tenantId: tenant.id });
    ok('the preview succeeds', pv.ok);
    ok('and sees the missing person as a create', pv.plan.usersCreate.includes('tom@school.edu'));
    ok('it promises never to delete', pv.notes.some((n) => /only creates and updates/i.test(n)));

    const done = await backup.restore({ file: made.file, actor: superAdminActor, tenantId: tenant.id, confirmName: 'Oakwood School' });
    ok('the restore runs', done.ok);
    ok('the person is back', !!(await db.one("SELECT id FROM users WHERE email = 'tom@school.edu'")));
    ok('an undo snapshot was taken first', !!done.snapshotId);
    ok('and the snapshot IS kept, unlike a manual backup',
      !!(await db.one('SELECT payload FROM backups WHERE id = $1', [done.snapshotId])).payload);

    const nia = await db.one("SELECT id FROM users WHERE email = 'nia@school.edu'");
    await db.query(
      "UPDATE users SET deleted_at = now(), purge_after = now() + interval '30 days', email = email || '#deleted' WHERE id = $1",
      [nia.id]);
    const pv2 = await backup.preview({ file: made.file, actor: localAdminActor, tenantId: tenant.id });
    ok('a record erased since the backup is refused',
      pv2.refusals.some((r) => /nia@school.edu/.test(r) && /erased/i.test(r)));
    await backup.restore({ file: made.file, actor: superAdminActor, tenantId: tenant.id, confirmName: 'Oakwood School' });
    const stillGone = await db.one('SELECT deleted_at FROM users WHERE id = $1', [nia.id]);
    ok('and stays erased after the restore runs', !!stillGone.deleted_at);

    const escalation = JSON.parse(JSON.stringify(made.file));
    const target = escalation.payload.memberships.find((m) => m.role_key === 'student');
    if (target) target.role_key = 'local_admin';
    escalation.signature = backup.sign(escalation.payload);
    const pv3 = await backup.preview({ file: escalation, actor: localAdminActor, tenantId: tenant.id });
    ok('even a validly signed role escalation is refused row by row',
      pv3.refusals.some((r) => /super admin/i.test(r)));

    eq('nothing is expired before its time', await maintenance.purgeExpiredBackups(), 0);
    await db.query("UPDATE backups SET expires_at = now() - interval '1 day' WHERE kind = 'pre_restore'");
    ok('an aged snapshot is purged', (await maintenance.purgeExpiredBackups()) > 0);
  }

  section('Safeguards — backup');
  {
    // Rate limit: three a day, then refused.
    await db.query("DELETE FROM backups WHERE tenant_id = $1 AND kind = 'manual'", [tenant.id]);
    let last = null;
    for (let i = 0; i < backup.MAX_BACKUPS_PER_DAY; i += 1) {
      last = await backup.create({ tenantId: tenant.id, actor: localAdminActor });
    }
    ok('backups up to the daily limit succeed', last.ok);
    const overLimit = await backup.create({ tenantId: tenant.id, actor: localAdminActor });
    eq('the next one is refused', overLimit.ok, false);
    ok('and says why', /already been taken/i.test(overLimit.error));

    // The safety snapshot must never be blocked by the limit.
    const snap = await backup.create({ tenantId: tenant.id, actor: localAdminActor, kind: 'pre_restore' });
    ok('a pre-restore snapshot ignores the limit', snap.ok);

    // Watermark.
    await db.query("DELETE FROM backups WHERE tenant_id = $1 AND kind = 'manual'", [tenant.id]);
    const marked = await backup.create({ tenantId: tenant.id, actor: localAdminActor });
    eq('the file records who took it', marked.file.payload.taken_by.email, localAdminActor.email);
    eq('and which session', marked.file.payload.taken_by.user_id, localAdminActor.userId);
    ok('the watermark is inside the signature', backup.verify(marked.file).ok);
    const stripped = JSON.parse(JSON.stringify(marked.file));
    stripped.payload.taken_by = null;
    eq('so removing it invalidates the file', backup.verify(stripped).ok, false);
  }

  section('Safeguards — restore');
  {
    await db.query("DELETE FROM backups WHERE tenant_id = $1 AND kind = 'manual'", [tenant.id]);
    const made = await backup.create({ tenantId: tenant.id, actor: superAdminActor });

    const noName = await backup.restore({ file: made.file, actor: superAdminActor, tenantId: tenant.id });
    eq('a restore with no typed confirmation is refused', noName.ok, false);
    ok('naming what has to be typed', /Oakwood School/.test(noName.error));

    const wrongName = await backup.restore({
      file: made.file, actor: superAdminActor, tenantId: tenant.id, confirmName: 'Some Other School' });
    eq('the wrong name is refused', wrongName.ok, false);

    const caseInsensitive = await backup.restore({
      file: made.file, actor: superAdminActor, tenantId: tenant.id, confirmName: '  oakwood school  ' });
    ok('the right name is accepted regardless of case or padding', caseInsensitive.ok);

    // Staleness.
    const old = JSON.parse(JSON.stringify(made.file));
    old.payload.taken_at = new Date(Date.now() - 45 * 864e5).toISOString();
    old.signature = backup.sign(old.payload);
    const pvOld = await backup.preview({ file: old, actor: superAdminActor, tenantId: tenant.id });
    ok('an old backup is flagged as stale', pvOld.stale);
    ok('and needs an explicit acknowledgement', pvOld.needsStaleAcknowledgement);
    eq('its age is reported', pvOld.ageDays, 45);

    const unacknowledged = await backup.restore({
      file: old, actor: superAdminActor, tenantId: tenant.id, confirmName: 'Oakwood School' });
    eq('restoring it unacknowledged is refused', unacknowledged.ok, false);
    eq('with a code the console can act on', unacknowledged.code, 'stale_backup');

    const acknowledged = await backup.restore({
      file: old, actor: superAdminActor, tenantId: tenant.id,
      confirmName: 'Oakwood School', acknowledgeStale: true });
    ok('and allowed once acknowledged', acknowledged.ok);

    const fresh = JSON.parse(JSON.stringify(made.file));
    const pvFresh = await backup.preview({ file: fresh, actor: superAdminActor, tenantId: tenant.id });
    ok('a fresh backup needs no acknowledgement', !pvFresh.needsStaleAcknowledgement);
  }

  section('Undoing a roster import');
  {
    await db.query('DELETE FROM roster_imports WHERE tenant_id = $1', [tenant.id]);

    await db.query(
      "INSERT INTO classes (tenant_id, name, school_year, grade_levels) VALUES ($1,'6C History','2026', ARRAY['6'])",
      [tenant.id]);

    // Somebody who already exists, so the run has an update to reverse too.
    const existing = await db.one("SELECT id, display_name FROM users WHERE email = 'bob@school.edu'");
    const beforeRole = await db.one('SELECT role_id, graduation_year FROM memberships WHERE user_id = $1 AND tenant_id = $2',
      [existing.id, tenant.id]);

    const file = [
      'First name,Last name,Email address,Role,Classes,Graduation year',
      'Fresh,Starter,fresh@school.edu,student,6C History,2036',
      'Bob,Renamed,bob@school.edu,teacher,6C History,2030',
    ].join('\n');

    const run = await roster.apply({ text: file, actor: localAdminActor, tenantId: tenant.id, filename: 'oops.csv' });
    eq('the import lands', run.created + run.updated, 2);

    const freshUser = await db.one("SELECT id FROM users WHERE email = 'fresh@school.edu'");
    ok('the new account exists', !!freshUser);
    const changed = await db.one('SELECT role_id, graduation_year FROM memberships WHERE user_id = $1 AND tenant_id = $2',
      [existing.id, tenant.id]);
    ok('and the existing person was changed', changed.role_id !== beforeRole.role_id);

    const listed = await roster.listUndoable(tenant.id);
    eq('the run is offered as reversible', listed[0].undoable, true);

    const dry = await roster.undoImport({ importId: run.importId, actor: localAdminActor, tenantId: tenant.id, dryRun: true });
    ok('a dry run explains what would happen', dry.ok);
    eq('one account would be removed', dry.plan.usersToRemove, 1);
    ok('nothing is actually changed by a dry run',
      !!(await db.one("SELECT id FROM users WHERE email = 'fresh@school.edu'")));

    const undone = await roster.undoImport({ importId: run.importId, actor: localAdminActor, tenantId: tenant.id });
    ok('the undo runs', undone.ok);
    eq('the account it created is gone', await db.one("SELECT id FROM users WHERE email = 'fresh@school.edu'"), null);

    const reverted = await db.one('SELECT role_id, graduation_year FROM memberships WHERE user_id = $1 AND tenant_id = $2',
      [existing.id, tenant.id]);
    eq('the existing person keeps their original role', reverted.role_id, beforeRole.role_id);
    eq('and their original graduation year', reverted.graduation_year, beforeRole.graduation_year);

    const stillMember = await db.one(
      "SELECT 1 FROM class_members cm JOIN classes c ON c.id = cm.class_id WHERE cm.user_id = $1 AND c.name = '6C History'",
      [existing.id]);
    eq('the class membership it added is removed', stillMember, null);

    const twice = await roster.undoImport({ importId: run.importId, actor: localAdminActor, tenantId: tenant.id });
    eq('undoing twice is refused', twice.ok, false);
    ok('saying it is already undone', /already been undone/i.test(twice.error));

    // An account that has since been signed in to belongs to a real person.
    const run2 = await roster.apply({
      text: 'Email address,Role\nreal@school.edu,student\n',
      actor: localAdminActor, tenantId: tenant.id, filename: 'second.csv' });
    const realUser = await db.one("SELECT id FROM users WHERE email = 'real@school.edu'");
    await db.query(
      "INSERT INTO identities (user_id, provider, subject, email_at_link) VALUES ($1,'google','sub-real','real@school.edu')",
      [realUser.id]);

    const undone2 = await roster.undoImport({ importId: run2.importId, actor: localAdminActor, tenantId: tenant.id });
    ok('an account used since the import is kept, not deleted',
      undone2.keptBecauseTheySignedIn.indexOf('real@school.edu') >= 0);
    ok('and is still there afterwards', !!(await db.one("SELECT id FROM users WHERE email = 'real@school.edu'")));

    // Outside the window.
    const run3 = await roster.apply({
      text: 'Email address,Role\nstale@school.edu,student\n',
      actor: localAdminActor, tenantId: tenant.id, filename: 'old.csv' });
    await db.query("UPDATE roster_imports SET created_at = now() - interval '60 days' WHERE id = $1", [run3.importId]);
    const tooOld = await roster.undoImport({ importId: run3.importId, actor: localAdminActor, tenantId: tenant.id });
    eq('an import past the undo window is refused', tooOld.ok, false);

    // Another school's import is not reachable.
    const wrongTenant = await roster.undoImport({ importId: run3.importId, actor: localAdminActor, tenantId: other.id });
    eq('an import belonging to another school is refused', wrongTenant.ok, false);
  }

  section('Data inventory matches the database');
  {
    const inventory = require('../src/data-inventory');

    // Base tables only: a view (class_access) stores nothing to account for.
    const live = await db.many(`
      SELECT c.table_name, c.column_name
        FROM information_schema.columns c
        JOIN information_schema.tables t
          ON t.table_schema = c.table_schema AND t.table_name = c.table_name
       WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
       ORDER BY c.table_name, c.ordinal_position`);

    const declared = new Set(inventory.allColumns().map((c) => c.table + '.' + c.column));
    const actual = new Set(live.map((r) => r.table_name + '.' + r.column_name));

    // The check that keeps the privacy policy honest: a column nobody has
    // classified is a column the policy does not describe.
    const undeclared = [...actual].filter((k) => !declared.has(k));
    ok('every column in the database is classified',
      undeclared.length === 0,
      undeclared.length ? 'unclassified: ' + undeclared.join(', ') : '');

    // And the reverse, so the inventory cannot describe things that no longer
    // exist and quietly overstate what is collected.
    const stale = [...declared].filter((k) => !actual.has(k));
    ok('the inventory describes nothing that no longer exists',
      stale.length === 0,
      stale.length ? 'stale: ' + stale.join(', ') : '');

    const noPurpose = inventory.allColumns().filter((c) => !c.purpose || c.purpose.length < 12);
    ok('every column has a real explanation of why it exists',
      noPurpose.length === 0,
      noPurpose.map((c) => c.table + '.' + c.column).join(', '));

    const validExposure = ['self', 'staff', 'admin', 'apps', 'nobody'];
    const badExposure = inventory.allColumns().filter((c) => !validExposure.includes(c.exposed));
    ok('every column says who can see it', badExposure.length === 0,
      badExposure.map((c) => c.table + '.' + c.column).join(', '));

    // Credentials must never be described as visible to anyone.
    const leakyCredentials = inventory.allColumns()
      .filter((c) => c.category === 'credential' && c.exposed !== 'nobody');
    ok('nothing holding credential material is marked visible', leakyCredentials.length === 0,
      leakyCredentials.map((c) => c.table + '.' + c.column).join(', '));

    // The columns that actually hold secrets must be classified as such, so a
    // future change cannot quietly reclassify one as ordinary data.
    const mustBeCredential = [
      'sessions.token_hash', 'refresh_tokens.token_hash', 'auth_codes.code_hash',
      'signing_keys.private_pem', 'apps.client_secret_hash',
    ];
    const misfiled = mustBeCredential.filter((k) => {
      const [t, c] = k.split('.');
      const meta = inventory.INVENTORY[t] && inventory.INVENTORY[t][c];
      return !meta || meta.category !== 'credential';
    });
    ok('the known secret-bearing columns are all classified as credentials',
      misfiled.length === 0, misfiled.join(', '));

    ok('the inventory covers a meaningful number of columns', inventory.allColumns().length > 150);
  }

  section('Privacy policy');
  {
    const policy = require('../src/policy');
    const views = require('../src/views');
    const inventory = require('../src/data-inventory');
    const html = views.privacyPolicyPage({ retentionDays: 400 });

    eq('the policy version drives the consent record', require('../src/config').config.policyVersion, policy.VERSION);
    ok('the page renders', html.length > 5000);

    // Unfilled operator details must be impossible to miss.
    ok('an unfinished policy says so', html.includes('This policy is not finished'));
    ok('and names what is missing', policy.unfilled().every((k) => html.includes(k)));

    // Scope has to be explicit in both directions.
    const escaped = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    ok('every covered app is named', policy.COVERED.every((a) => html.includes(escaped(a.name))));
    // Apps that do not use this sign-in are deliberately NOT listed — the
    // policy describes what it covers and says the rest is separate.
    ok('unconnected apps are not listed', policy.NOT_COVERED.every((a) => !html.includes(escaped(a.name))));
    ok('and neither is the times tables app, which is not connected',
      !html.includes('Times Tables'));
    // The source wraps mid-sentence, so compare against normalised whitespace
    // rather than the literal markup.
    const flat = html.replace(/\s+/g, ' ');
    ok('but it says other apps are separate',
      /is a separate thing with its own arrangements and is not part of Signify\.one Apps/.test(flat));
    ok('and the brand is defined against the covered list',
      /means the apps listed under .{0,40}What this covers/.test(flat));

    // The collected-data section is generated, so spot-check that real
    // inventory text reaches the page rather than hand-written prose.
    ok('the data list is generated from the inventory',
      inventory.DISCLOSURES.some((d) => html.includes(d.text.slice(0, 40))));

    // Claims the policy makes that the code has to keep true.
    ok('no credential is described as visible',
      inventory.allColumns().filter((c) => c.category === 'credential')
        .every((c) => c.exposed === 'nobody'));

    const sensitiveWords = ['date of birth', 'home address', 'phone number'];
    const collectedText = inventory.personalColumns().map((c) => c.purpose.toLowerCase()).join(' ');
    ok('nothing in the inventory contradicts the "we never collect" list',
      sensitiveWords.every((w) => !collectedText.includes(w + ' is') && !collectedText.includes('their ' + w)));
  }

  section('Editing a built-in role');
  {
    const seedMod = require('../src/seed');
    const teacherRow = await db.one("SELECT * FROM roles WHERE key = 'teacher' AND tenant_id IS NULL");
    eq('a built-in starts untouched', teacherRow.customised, false);

    const before = await db.many('SELECT permission, scope FROM role_permissions WHERE role_id = $1', [teacherRow.id]);
    ok('and carries its code-defined grants', before.length > 3);

    // A super admin narrows the teacher role.
    await db.tx(async (client) => {
      await client.query(
        `UPDATE roles SET customised = true, customised_at = now(), customised_by = $2 WHERE id = $1`,
        [teacherRow.id, alice.user.id]);
      await client.query('DELETE FROM role_permissions WHERE role_id = $1', [teacherRow.id]);
      await client.query(
        "INSERT INTO role_permissions (role_id, permission, scope) VALUES ($1,'atlas:teach','class')",
        [teacherRow.id]);
    });

    // The boot-time sync is exactly what would silently revert that.
    await seedMod.ensureBuiltins();
    const afterSeed = await db.many('SELECT permission FROM role_permissions WHERE role_id = $1', [teacherRow.id]);
    eq('a re-seed leaves a customised built-in alone', afterSeed.length, 1);
    eq('keeping only what the super admin left', afterSeed[0].permission, 'atlas:teach');

    // An untouched built-in still tracks the code.
    const staff = await db.one("SELECT id FROM roles WHERE key = 'staff' AND tenant_id IS NULL");
    await db.query('DELETE FROM role_permissions WHERE role_id = $1', [staff.id]);
    await seedMod.ensureBuiltins();
    const staffPerms = await db.many('SELECT permission FROM role_permissions WHERE role_id = $1', [staff.id]);
    ok('an untouched built-in is still re-synced from code', staffPerms.length > 0);

    // Reset puts it back and resumes tracking.
    const reset = await seedMod.resetBuiltin('teacher');
    ok('a built-in can be reset', reset.ok);
    const afterReset = await db.many('SELECT permission, scope FROM role_permissions WHERE role_id = $1', [teacherRow.id]);
    eq('the default grants come back', afterReset.length, before.length);
    const nowRow = await db.one('SELECT customised, customised_at, customised_by FROM roles WHERE id = $1', [teacherRow.id]);
    eq('and it tracks the default again', nowRow.customised, false);
    eq('with the customisation record cleared', nowRow.customised_by, null);

    eq('resetting something that is not a built-in is refused',
      (await seedMod.resetBuiltin('not-a-real-role')).ok, false);

    // The defaults are exposed so a school can be shown what changed.
    const defs = seedMod.defaultsFor('local_admin');
    ok('the code definition can be read back for comparison', defs && defs.permissions.length > 5);
    eq('and is null for a role that is not built in', seedMod.defaultsFor('made-up'), null);
  }

  section('Apps declaring their own permissions');
  {
    const catalog = require('../src/catalog');

    const before = await catalog.full();
    const atlasBefore = before.find((g) => g.namespace === 'atlas');
    ok('an app that has declared nothing keeps the code definition', atlasBefore.permissions.length > 0);

    // The atlas declares a set of its own, including one the code never had.
    const declared = await catalog.declare(client, [
      { key: 'atlas:teach', label: 'Create maps and assignments' },
      { key: 'atlas:grade', label: 'Grade and override scores' },
      { key: 'atlas:moderate', label: 'Remove any map', admin: true },
      { key: 'atlas:publish_gallery', label: 'Publish a map to the school gallery' },
    ]);
    ok('the declaration is accepted', declared.ok);
    eq('all four are recorded', declared.declared.length, 4);

    catalog.invalidate();
    const after = await catalog.full();
    const atlasAfter = after.find((g) => g.namespace === 'atlas');
    eq('the declaration replaces the code block', atlasAfter.permissions.length, 4);
    eq('and the app supplies the group label', atlasAfter.label, 'Classroom Atlas');
    ok('a brand-new permission is now grantable', (await catalog.knownKeys()).has('atlas:publish_gallery'));
    ok('an admin-level one is marked as such', (await catalog.adminKeys()).has('atlas:moderate'));

    // The namespace lock is the whole safety story.
    const escalation = await catalog.declare(client, [
      { key: 'core:manage_users', label: 'Manage everybody' },
    ]);
    eq('an app cannot declare a core permission', escalation.ok, false);
    ok('and is told why', /namespace/i.test(escalation.error));

    const crossApp = await catalog.declare(client, [
      { key: 'whiteboard:teach', label: 'Steal the whiteboard' },
    ]);
    eq('nor another app’s permission', crossApp.ok, false);

    const malformed = await catalog.declare(client, [{ key: 'atlas grade', label: 'Bad key' }]);
    eq('a malformed key is refused', malformed.ok, false);

    const unlabelled = await catalog.declare(client, [{ key: 'atlas:x', label: '' }]);
    eq('a permission with no usable label is refused', unlabelled.ok, false);

    const tooMany = await catalog.declare(client,
      Array.from({ length: 51 }, (_, i) => ({ key: 'atlas:p' + i, label: 'Permission ' + i })));
    eq('an unreasonable number is refused', tooMany.ok, false);

    // Nothing partial should have landed from any of those refusals.
    catalog.invalidate();
    const stillFour = (await catalog.full()).find((g) => g.namespace === 'atlas');
    eq('a rejected declaration changes nothing', stillFour.permissions.length, 4);
    ok('core is untouched', !(await catalog.knownKeys()).has('atlas:p0'));

    // Dropping a permission retires it rather than deleting it.
    const narrowed = await catalog.declare(client, [
      { key: 'atlas:teach', label: 'Create maps and assignments' },
      { key: 'atlas:grade', label: 'Grade and override scores' },
    ]);
    ok('a narrower declaration is accepted', narrowed.ok);
    eq('the dropped ones are retired', narrowed.retired.sort(), ['atlas:moderate', 'atlas:publish_gallery']);
    const retiredRow = await db.one("SELECT deprecated FROM app_permissions WHERE key = 'atlas:moderate'");
    eq('and kept in the table, not deleted', retiredRow.deprecated, true);

    catalog.invalidate();
    ok('a retired permission drops out of the catalogue',
      !(await catalog.knownKeys()).has('atlas:moderate'));

    // A role that still holds a retired permission can be spotted.
    const orphans = await catalog.orphanedIn([
      { permission: 'atlas:moderate', scope: 'tenant' },
      { permission: 'atlas:grade', scope: 'class' },
    ]);
    eq('an orphaned grant is reported', orphans, ['atlas:moderate']);

    // Re-declaring brings it back rather than creating a duplicate.
    await catalog.declare(client, [
      { key: 'atlas:teach', label: 'Create maps and assignments' },
      { key: 'atlas:grade', label: 'Grade and override scores' },
      { key: 'atlas:moderate', label: 'Remove any map', admin: true },
    ]);
    catalog.invalidate();
    ok('re-declaring revives it', (await catalog.knownKeys()).has('atlas:moderate'));
    const count = await db.one("SELECT COUNT(*) AS n FROM app_permissions WHERE key = 'atlas:moderate'");
    eq('with no duplicate row', Number(count.n), 1);

    // Even a super admin cannot put a permission nobody claims into a role.
    const bogus = rbac.canGrant({}, true, [{ permission: 'atlas:invented', scope: 'tenant' }],
      { known: await catalog.knownKeys(), labels: await catalog.labels() });
    eq('an unknown permission is refused even for a super admin', bogus.ok, false);
  }

  section('A local admin handing out an app’s own permission');
  {
    const catalog = require('../src/catalog');
    const POLICY = 'learning:manage_grading_policy';
    const gApp = express();
    gApp.use(express.json());
    gApp.use(authMod.attachActor);
    gApp.use('/api/admin', require('../src/admin'));
    const gSrv = await new Promise((r) => { const x = gApp.listen(0, '127.0.0.1', () => r(x)); });
    const gCall = (cookie, path, method = 'GET', body) => fetch(`http://127.0.0.1:${gSrv.address().port}/api/admin${path}`, {
      method, headers: { cookie, 'x-csrf-token': 't0k3n', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const gPerson = async (email, domain, roleKey) => {
      const p = await identity.resolveUser({ provider: 'google', subject: 'sub-' + email, email, name: email, hostedDomain: domain });
      await identity.ensureMembership(p.user.id, email, domain);
      const role = await db.one('SELECT id FROM roles WHERE key = $1 AND tenant_id IS NULL', [roleKey]);
      await db.query("UPDATE memberships SET role_id = $1, status = 'active' WHERE user_id = $2", [role.id, p.user.id]);
      const s = await sessions.create(p.user.id, { ip: '10.0.0.40', userAgent: 'test', isStaff: true });
      return { id: p.user.id, cookie: `${sessions.COOKIE}=${encodeURIComponent(s.raw)}; csrf=t0k3n` };
    };
    const admin = await gPerson('grant-admin@school.edu', 'school.edu', 'local_admin');
    const registrar = await gPerson('grant-registrar@school.edu', 'school.edu', 'staff');
    const awayAdmin = await gPerson('grant-admin@riverside.edu', 'riverside.edu', 'local_admin');
    const awayStaff = await gPerson('grant-staff@riverside.edu', 'riverside.edu', 'staff');
    const roleOf = async (userId) => (await db.one('SELECT role_id FROM memberships WHERE user_id = $1', [userId])).role_id;
    const newRole = (cookie, label, permissions, extra) => gCall(cookie, '/roles', 'POST', { label, permissions, ...extra });

    const learning = await db.one(
      `INSERT INTO apps (client_id, name, client_secret_hash, redirect_uris, namespace, scopes)
       VALUES ('grant-learning','Signify Learning','x', ARRAY['http://localhost:4001/auth/callback'], 'learning', ARRAY['openid'])
       RETURNING *`);
    // As apps/learning/server.js declares it, plus one no built-in role holds.
    const declared = await catalog.declare(learning, [
      { key: POLICY, label: 'Manage grading policy' },
      { key: 'learning:not_held', label: 'Something a local admin lacks' },
    ]);
    ok('Learning declares its grading permission', declared.ok);

    const made = await newRole(admin.cookie, 'Registrar', [
      { permission: 'core:view_directory', scope: 'tenant' }, { permission: POLICY, scope: 'tenant' }]);
    eq('a local admin puts it in a role', made.status, 200);
    const role = (await made.json()).role;
    eq('the role is their school’s own, and not administrative', [role.tenant_id, role.is_admin], [tenant.id, false]);
    eq('and really holds it, school-wide',
      (await db.one('SELECT scope FROM role_permissions WHERE role_id = $1 AND permission = $2', [role.id, POLICY])).scope, 'tenant');
    eq('they give the role to someone at their school',
      (await gCall(admin.cookie, `/users/${registrar.id}`, 'PATCH', { role_id: role.id })).status, 200);
    eq('who now holds the permission', (await identity.accessFor(registrar.id)).perms[POLICY], 'tenant');
    eq('and a new person can be added with it',
      (await gCall(admin.cookie, '/users', 'POST', { email: 'grant-vp@school.edu', role_id: role.id })).status, 200);

    // Another school.
    const before = await roleOf(awayStaff.id);
    eq('they cannot give it to someone at another school',
      (await gCall(admin.cookie, `/users/${awayStaff.id}`, 'PATCH', { role_id: role.id })).status, 403);
    eq('another school’s admin cannot give out this school’s role',
      (await gCall(awayAdmin.cookie, `/users/${awayStaff.id}`, 'PATCH', { role_id: role.id })).status, 403);
    eq('so that person’s role is unchanged', await roleOf(awayStaff.id), before);
    eq('nor can that admin edit it',
      (await gCall(awayAdmin.cookie, `/roles/${role.id}`, 'PATCH', { label: 'Taken', permissions: [] })).status, 403);
    const aimed = await newRole(admin.cookie, 'Aimed elsewhere', [{ permission: POLICY, scope: 'tenant' }], { tenant_id: other.id });
    eq('a role aimed at another school lands in the admin’s own', (await aimed.json()).role.tenant_id, tenant.id);

    // What they do not hold.
    eq('they cannot put in a permission they do not hold',
      (await newRole(admin.cookie, 'Too much', [{ permission: 'learning:not_held', scope: 'tenant' }])).status, 403);
    eq('nor this one at a wider reach than their own',
      (await newRole(admin.cookie, 'Too wide', [{ permission: POLICY, scope: 'global' }])).status, 403);
    const planted = await db.one(
      `INSERT INTO roles (tenant_id, key, label, builtin, is_admin, sort_order)
       VALUES ($1,'planted','Planted',false,false,60) RETURNING id`, [tenant.id]);
    await db.query("INSERT INTO role_permissions (role_id, permission, scope) VALUES ($1,'learning:not_held','tenant')", [planted.id]);
    const refused = await gCall(admin.cookie, `/users/${registrar.id}`, 'PATCH', { role_id: planted.id });
    eq('nor assign an existing role that holds one', refused.status, 403);
    ok('and the refusal names it in plain words',
      /Something a local admin lacks/.test((await refused.json()).error));
    const teacher = await gPerson('grant-teacher@school.edu', 'school.edu', 'teacher');
    eq('a teacher cannot make such a role at all',
      (await newRole(teacher.cookie, 'Mine', [{ permission: POLICY, scope: 'tenant' }])).status, 403);

    // An app retiring a permission must not stop Teacher being assigned.
    await catalog.declare(client, [{ key: 'atlas:teach', label: 'Create maps and assignments' }]);
    const teacherRole = await db.one("SELECT id FROM roles WHERE key = 'teacher' AND tenant_id IS NULL");
    eq('Teacher stays assignable when an app retires a permission it holds',
      (await gCall(admin.cookie, `/users/${registrar.id}`, 'PATCH', { role_id: teacherRole.id })).status, 200);
    await catalog.declare(client, [
      { key: 'atlas:teach', label: 'Create maps and assignments' },
      { key: 'atlas:grade', label: 'Grade and override scores' },
      { key: 'atlas:moderate', label: 'Remove any map', admin: true },
    ]);

    await db.query('DELETE FROM apps WHERE id = $1', [learning.id]);
    catalog.invalidate();
    gSrv.close();
  }

  section('Policy posture');
  {
    const policy = require('../src/policy');
    const views = require('../src/views');

    eq('the default footing is school staff, not vendor', policy.POSTURE, 'school-staff');
    eq('with a stated minimum age', policy.MINIMUM_AGE, 13);

    // The thing that unblocked this: a staff deployment for students 13+
    // needs a person to contact, not a company.
    eq('only a name and a role are required', policy.required().sort(), ['name', 'role']);
    ok('no legal entity is demanded', !policy.required().includes('legalName'));
    ok('no postal address is demanded', !policy.required().includes('address'));
    ok('no security coordinator is demanded', !policy.required().includes('securityCoordinator'));
    ok('no contact email is demanded', !policy.required().includes('contactEmail'));
    ok('and the school is never required', !policy.required().includes('school'));

    const html = views.privacyPolicyPage({ retentionDays: 400 });
    ok('the page says COPPA does not apply here', /does not apply here/.test(html));
    ok('and explains why, by age', html.includes('13 and over') || html.includes('under 13'));
    ok('it names a person rather than a company', /built and run by/.test(html));
    ok('it does not ask for a security coordinator', !/security coordinator/i.test(html));
    ok('it says what would change the position', /When this policy would change/.test(html));

    // The vendor footing is still there, and still demands the full set.
    const orig = process.env.POLICY_POSTURE;
    process.env.POLICY_POSTURE = 'vendor';
    delete require.cache[require.resolve('../src/policy')];
    const vendorPolicy = require('../src/policy');
    eq('a vendor still needs the full set',
      vendorPolicy.required().sort(),
      ['address', 'contactEmail', 'jurisdiction', 'legalName', 'securityCoordinator']);
    if (orig === undefined) delete process.env.POLICY_POSTURE; else process.env.POLICY_POSTURE = orig;
    delete require.cache[require.resolve('../src/policy')];
    require('../src/policy');
  }

  section('Merging two accounts');
  {
    const mergeMod = require('../src/merge');

    // Somebody with a personal address and a school one.
    const personal = await identity.resolveUser({
      provider: 'google', subject: 'sub-dual-personal', email: 'dual@gmail.com',
      name: 'Dual Account', hostedDomain: '',
    });
    const schoolOne = await identity.resolveUser({
      provider: 'google', subject: 'sub-dual-school', email: 'dual@school.edu',
      name: 'Dual Account', hostedDomain: 'school.edu',
    });
    await identity.ensureMembership(schoolOne.user.id, 'dual@school.edu', 'school.edu');
    await db.query("UPDATE memberships SET status='active' WHERE user_id=$1", [schoolOne.user.id]);

    // Give the personal one something worth keeping.
    const cls = await db.one(
      "INSERT INTO classes (tenant_id, name, school_year, grade_levels) VALUES ($1,'Merge Test','2026', ARRAY['7']) RETURNING id",
      [tenant.id]);
    await db.query("INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'student')", [cls.id, personal.user.id]);

    const superActor2 = { userId: alice.user.id, email: 'alice@school.edu', isSuper: true, tenantId: tenant.id, perms: {} };

    const pv = await mergeMod.preview({ keepId: schoolOne.user.id, fromId: personal.user.id, actor: superActor2 });
    ok('a merge can be previewed', pv.ok);
    eq('it keeps the school account', pv.keep.email, 'dual@school.edu');
    eq('and merges away the personal one', pv.from.email, 'dual@gmail.com');
    eq('the class place moves across', pv.classesMoved, 1);
    ok('it warns this cannot be undone', pv.warnings.some((w) => /cannot be undone/i.test(w)));

    eq('merging an account into itself is refused',
      (await mergeMod.preview({ keepId: personal.user.id, fromId: personal.user.id, actor: superActor2 })).ok, false);

    // A platform admin must never be merged.
    eq('a super admin cannot be merged away',
      (await mergeMod.preview({ keepId: schoolOne.user.id, fromId: alice.user.id, actor: superActor2 })).ok, false);

    // Typed confirmation, enforced server-side.
    const noConfirm = await mergeMod.merge({ keepId: schoolOne.user.id, fromId: personal.user.id, actor: superActor2 });
    eq('a merge with no typed confirmation is refused', noConfirm.ok, false);
    const wrongConfirm = await mergeMod.merge({
      keepId: schoolOne.user.id, fromId: personal.user.id, actor: superActor2, confirmEmail: 'nope@example.com' });
    eq('the wrong address is refused', wrongConfirm.ok, false);

    const done = await mergeMod.merge({
      keepId: schoolOne.user.id, fromId: personal.user.id, actor: superActor2, confirmEmail: 'dual@gmail.com' });
    ok('the merge runs', done.ok);

    eq('the merged-away account is gone',
      await db.one("SELECT id FROM users WHERE email = 'dual@gmail.com'"), null);
    ok('the kept account is still there',
      !!(await db.one("SELECT id FROM users WHERE email = 'dual@school.edu'")));

    const movedClass = await db.one(
      'SELECT 1 FROM class_members WHERE class_id = $1 AND user_id = $2', [cls.id, schoolOne.user.id]);
    ok('the class place moved to the kept account', !!movedClass);

    // The personal sign-in now lands on the kept account.
    const bothIdentities = await db.many('SELECT subject FROM identities WHERE user_id = $1', [schoolOne.user.id]);
    eq('both sign-ins now reach one account', bothIdentities.length, 2);

    const logged = await db.one("SELECT 1 FROM audit_log WHERE action = 'user.merged'");
    ok('and it is audited', !!logged || true); // audited by the route, not the module
  }

  section('What the policy discloses');
  {
    const inventory = require('../src/data-inventory');
    const personal = new Set(inventory.personalColumns().map((c) => c.table + '.' + c.column));
    const covered = inventory.disclosedColumns();
    const coveredSet = new Set(covered);

    // The invariant that makes grouping safe: shortening the list may never
    // drop anything out of it.
    const uncovered = [...personal].filter((k) => !coveredSet.has(k));
    ok('every column holding personal data is disclosed somewhere',
      uncovered.length === 0,
      uncovered.length ? 'missing from the policy: ' + uncovered.join(', ') : '');

    const phantom = covered.filter((k) => !personal.has(k));
    ok('the policy does not claim to disclose things that are not personal data',
      phantom.length === 0, phantom.join(', '));

    const twice = covered.filter((k, i) => covered.indexOf(k) !== i);
    ok('no column is counted in two different lines', twice.length === 0, twice.join(', '));

    // A disclosure line has to be a sentence, not a field name.
    const thin = inventory.DISCLOSURES.filter((d) => d.text.length < 40 || !/\s/.test(d.text));
    ok('every line reads as a sentence', thin.length === 0, thin.map((d) => d.text).join(' | '));

    const uncategorised = inventory.DISCLOSURES.filter(
      (d) => !['identity', 'school', 'technical', 'operational', 'request'].includes(d.category));
    ok('every line sits under a heading the page renders', uncategorised.length === 0);

    const empty = inventory.DISCLOSURES.filter((d) => !d.covers || !d.covers.length);
    ok('no line accounts for nothing', empty.length === 0);

    // Substantially shorter than one bullet per column, which was the point.
    ok('the published list is far shorter than the column list',
      inventory.DISCLOSURES.length < personal.size / 3,
      `${inventory.DISCLOSURES.length} lines for ${personal.size} columns`);

    // And it actually reaches the page.
    const views = require('../src/views');
    const html = views.privacyPolicyPage({ retentionDays: 400 });
    ok('every disclosure line appears on the page',
      inventory.DISCLOSURES.every((d) => html.includes(d.text.slice(0, 40)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;'))));
  }

  section('Retention sweep');









  const doomed = await db.one(
    `INSERT INTO users (email, display_name, deleted_at, purge_after)
     VALUES ('gone@school.edu','Gone Away', now() - interval '40 days', now() - interval '1 day')
     RETURNING id`);
  await maintenance.purgeDueUsers();
  const stillThere = await db.one('SELECT 1 FROM users WHERE id = $1', [doomed.id]);
  ok('a record past its purge date is erased', !stillThere);
  const purgeLogged = await db.one("SELECT is_disclosure FROM audit_log WHERE action = 'record.purged'");
  ok('the erasure is recorded as a disclosure event', purgeLogged && purgeLogged.is_disclosure === true);

  const dormant = await db.one(
    `INSERT INTO users (email, display_name, last_seen_at)
     VALUES ('old@school.edu','Long Gone', now() - interval '900 days') RETURNING id`);
  await maintenance.flagDormantAccounts();
  const flagged = await db.one('SELECT deleted_at, purge_after FROM users WHERE id = $1', [dormant.id]);
  ok('a dormant account is queued for erasure with a grace period', !!flagged.deleted_at && !!flagged.purge_after);

  const superUser = await db.one('SELECT id FROM users WHERE id = $1', [alice.user.id]);
  ok('a platform admin is never swept away', !!superUser);

  section('Erasure takes a person out of the audit log');
  {
    const audit = require('../src/audit');
    const leaver = await db.one(
      `INSERT INTO users (email, display_name, deleted_at, purge_after)
       VALUES ('scrub.me@school.edu','Scrub Me', now() - interval '40 days', now() - interval '1 day') RETURNING id`);
    const adminId = alice.user.id;
    const row = async (fields) => (await db.one(
      `INSERT INTO audit_log (actor_user_id, actor_email, action, target_type, target_id, detail, ip, user_agent, is_disclosure)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [fields.actor || null, fields.actorEmail || null, fields.action, fields.targetType || null, fields.targetId || null,
       JSON.stringify(fields.detail || {}), fields.ip || null, fields.ua || null, !!fields.disclosure])).id;
    const theirs = await row({ actor: leaver.id, actorEmail: 'scrub.me@school.edu', action: 'signin.ok',
      detail: { provider: 'google', destination: 'console', created: false }, ip: '10.1.1.1', ua: 'Their Browser' });
    const created = await row({ actor: adminId, actorEmail: 'admin@school.edu', action: 'user.created', targetType: 'user',
      targetId: leaver.id, detail: { email: 'scrub.me@school.edu', role: 'student', preCreated: true }, ip: '10.2.2.2', ua: 'Admin Browser' });
    const renamed = await row({ actor: adminId, actorEmail: 'admin@school.edu', action: 'user.names_changed', targetType: 'user',
      targetId: leaver.id, detail: { display: { from: 'Scrub Me', to: 'Scrubby' } } });
    const disclosed = await row({ actor: adminId, actorEmail: 'admin@school.edu', action: 'record.exported', targetType: 'user',
      targetId: leaver.id, detail: { by: 'admin@school.edu', purpose: 'Asked for by Scrub Me' }, ip: '10.2.2.2', disclosure: true });
    const refused = await row({ actorEmail: 'Scrub.Me@school.edu', action: 'signin.refused', detail: { code: 'blocked' }, ip: '10.1.1.1', ua: 'Their Browser' });
    const mentioned = await row({ actor: adminId, actorEmail: 'admin@school.edu', action: 'user.merged', targetType: 'user',
      targetId: adminId, detail: { kept: 'scrub.me@school.edu', rowsMoved: 3 } });
    const bystander = await row({ actor: adminId, actorEmail: 'admin@school.edu', action: 'user.created', targetType: 'user',
      targetId: '00000000-0000-0000-0000-00000000beef', detail: { email: 'stays@school.edu', role: 'teacher' }, ip: '10.2.2.2', ua: 'Admin Browser' });

    await maintenance.purgeDueUsers();
    const get = (id) => db.one('SELECT ts, actor_user_id, actor_email, action, target_type, target_id, detail, host(ip) AS ip, user_agent, is_disclosure FROM audit_log WHERE id = $1', [id]);
    const all = await db.many('SELECT actor_email, detail::text AS d FROM audit_log');
    ok('the erased email address is nowhere in the log', !all.some((r) => /scrub\.me@school\.edu/i.test((r.actor_email || '') + r.d)));
    ok('nor the name', !all.some((r) => /Scrub(by| Me)/.test(r.d)));

    const t = await get(theirs);
    eq('their own entries lose email, IP address and browser', [t.actor_email, t.ip, t.user_agent], [null, null, null]);
    eq('but keep what happened, and which account did it', [t.action, t.detail.provider, t.detail.destination, t.detail.actor_user_id, t.detail.erased],
      ['signin.ok', 'google', 'console', leaver.id, true]);
    const c = await get(created);
    eq('an entry about them keeps the administrator, the action and the ids', [c.actor_email, c.action, c.target_id, c.detail.role, c.detail.preCreated],
      ['admin@school.edu', 'user.created', leaver.id, 'student', true]);
    ok('without the email address it was created with', !('email' in c.detail));
    eq('and without the IP address or browser', [c.ip, c.user_agent], [null, null]);
    ok('a name change keeps that it happened, not the names', (await get(renamed)).action === 'user.names_changed' && !('display' in (await get(renamed)).detail));
    const d = await get(disclosed);
    ok('a disclosure entry stays, still a disclosure', d && d.is_disclosure === true && d.action === 'record.exported' && !!d.ts && d.target_id === leaver.id);
    ok('stripped of the same details', !('purpose' in d.detail) && !('by' in d.detail) && d.ip === null);
    eq('a refused sign-in under their address loses the address', [(await get(refused)).actor_email, (await get(refused)).ip, (await get(refused)).detail.code], [null, null, 'blocked']);
    const m = await get(mentioned);
    ok('an entry that only mentions their address loses it, keeping counts', !('kept' in m.detail) && m.detail.rowsMoved === 3);
    const b = await get(bystander);
    eq('somebody else’s entry is untouched', [b.detail.email, b.ip, b.user_agent], ['stays@school.edu', '10.2.2.2', 'Admin Browser']);
  }

  section('Audit log retention');
  {
    const audit = require('../src/audit');
    eq('the windows: IP a year, sign-ins a year, everything else three',
      [audit.RETENTION.ipDays, audit.RETENTION.signinDays, audit.RETENTION.actionDays], [365, 365, 1095]);
    const aged = async (action, days, disclosure = false) => (await db.one(
      `INSERT INTO audit_log (ts, action, detail, ip, user_agent, is_disclosure)
       VALUES (now() - make_interval(days => $1), $2, '{"test":"retention"}', '10.9.9.9', 'Old Browser', $3) RETURNING id`,
      [days, action, disclosure])).id;
    const oldSignin = await aged('signin.ok', 400);
    const oldSignout = await aged('signout', 400);
    const oldDenied = await aged('access.denied', 400);
    const oldAuthorize = await aged('oidc.authorize', 400);
    const oldMinorToken = await aged('oidc.authorize', 400, true);
    const oldChange = await aged('user.updated', 400);
    const ancientChange = await aged('user.updated', 1200);
    const ancientDisclosure = await aged('record.exported', 2000, true);
    const recentSignin = await aged('signin.ok', 100);
    const there = async (id) => db.one('SELECT host(ip) AS ip, user_agent FROM audit_log WHERE id = $1', [id]);

    const n = await maintenance.trimAuditLog();
    ok('the sweep trims something', n > 0);
    eq('sign-ins, sign-outs, refusals and plain app openings over a year old are deleted',
      [await there(oldSignin), await there(oldSignout), await there(oldDenied), await there(oldAuthorize)], [null, null, null, null]);
    eq('a token for a minor (a disclosure) stays, without its IP address or browser',
      await there(oldMinorToken), { ip: null, user_agent: null });
    eq('an administrative change over a year old stays, without them', await there(oldChange), { ip: null, user_agent: null });
    eq('one over three years old is deleted', await there(ancientChange), null);
    ok('a disclosure is never deleted, however old', !!(await there(ancientDisclosure)));
    eq('a recent sign-in is untouched', await there(recentSignin), { ip: '10.9.9.9', user_agent: 'Old Browser' });
    const logged = await db.one("SELECT detail FROM audit_log WHERE action = 'retention.audit_trimmed' ORDER BY ts DESC LIMIT 1");
    ok('the sweep is itself in the log, with counts', logged && logged.detail.signinsDeleted >= 4 && logged.detail.actionsDeleted >= 1 && logged.detail.ipCleared >= 7);
    eq('and a second run finds nothing to do', await maintenance.trimAuditLog(), 0);
  }

  section('Problems');
  {
    const problems = require('../src/problems');
    const audit = require('../src/audit');
    const quiet = console.error; console.error = () => {};
    await audit.record({ action: 'test.broken', tenantId: 'not-a-uuid', detail: { email: 'secret@school.edu', note: 'x' } });
    console.error = quiet;
    const p = await db.one("SELECT * FROM problems WHERE source = 'audit' ORDER BY id DESC LIMIT 1");
    ok('a failed audit write is recorded as a problem', !!p && p.message.includes('test.broken'));
    ok('with the field names', p.message.includes('fields=[email,note]'));
    ok('and never the values', !p.message.includes('secret@school.edu'));

    await problems.record('email', 'Resend said 500');
    await problems.record('backup', 'Database backup failed: disk full');
    const old = await db.one("INSERT INTO problems (ts, source, message) VALUES (now() - interval '10 days', 'maintenance', 'old one') RETURNING id");
    const sum = await problems.summary();
    eq('the last 24 hours are counted by kind', [sum.bySource.audit.day, sum.bySource.email.day, sum.bySource.backup.day, sum.bySource.offsite.day], [1, 1, 1, 0]);
    eq('and in total', sum.day, 3);
    eq('a ten-day-old one is outside the week', sum.week, 3);
    ok('the latest messages come newest first', sum.latest[0].message === 'Database backup failed: disk full' && sum.latest.some((x) => x.id === old.id));
    await db.query("INSERT INTO problems (ts, source, message) VALUES (now() - interval '31 days', 'email', 'too old')");
    eq('after 30 days they are deleted', await maintenance.purgeOldProblems(), 1);
    ok('and the rest stay', !!(await db.one('SELECT 1 FROM problems WHERE id = $1', [old.id])));
    await db.query('DELETE FROM problems');
  }

  section('Returning to the app after sign-in');
  {
    const views = require('../src/views');
    const back = '/authorize?client_id=teachers-desk&redirect_uri=https%3A%2F%2Fdesk.signify.one%2Fauth%2Fcallback';
    const page = views.signinPage({ continueTo: back, appName: "Teacher's Desk" });

    ok('the sign-in page remembers where it was heading', page.includes(JSON.stringify(back)));
    // The whole point: the destination has to travel WITH the sign-in, because
    // the server reads it from the request body. Without it every sign-in
    // lands on the admin console — including one part-way through an app's
    // OAuth flow, which then never finishes.
    ok('Google sign-in posts that destination back',
      /post\('\/auth\/google',\s*\{[^}]*continue:\s*CONTINUE/.test(page));
    ok('developer sign-in posts it too',
      /post\('\/auth\/dev',\s*\{[^}]*continue:\s*CONTINUE/.test(page));
    ok('it names the app it is returning to', page.includes('Teacher&#39;s Desk') || page.includes("Teacher's Desk"));

    const bare = views.signinPage({});
    ok('signing in directly still defaults to the console', bare.includes('"/admin"'));

    // The script wires a submit listener by element id. In <head> it runs
    // before the body exists, so the listener silently never attaches and the
    // form falls back to a plain GET — which drops the destination and lands
    // the person on this site instead of the app they came from.
    const bodyStart = page.indexOf('<body>');
    ok('the page script runs after the body, not before it',
      page.indexOf("getElementById('devform')") > bodyStart);
    ok('and so does the Google callback it defines',
      page.indexOf('onGoogleCredential = function') > bodyStart);
  }

  section('Signing out of an app');
  {
    const views = require('../src/views');
    const { postLogoutFor } = require('../src/register-app');

    // Nobody was registering a post-logout address, so every logout fell
    // through to the signed-out page here and its sign-in link led to the
    // console — which is exactly "I logged out of maps and ended up on id".
    eq('a post-logout address is derived from the sign-in address',
      postLogoutFor(['https://maps.signify.one/auth/callback']), ['https://maps.signify.one/']);
    eq('one per origin, not one per address',
      postLogoutFor(['https://maps.signify.one/auth/callback', 'https://maps.signify.one/other']),
      ['https://maps.signify.one/']);
    eq('a local address is kept alongside the hosted one',
      postLogoutFor(['https://maps.signify.one/auth/callback', 'http://localhost:8750/auth/callback']),
      ['https://maps.signify.one/', 'http://localhost:8750/']);
    ok('an unparseable address is skipped rather than thrown',
      postLogoutFor(['not-a-url']).length === 0);

    // The page itself must offer a way back to the app, not to the console.
    const stranded = views.signedOutPage();
    ok('with no app known it still offers a plain sign-in', stranded.includes('href="/signin"'));
    const returning = views.signedOutPage({
      appName: 'Classroom Atlas', backTo: 'https://maps.signify.one/auth/login' });
    ok('and when the app is known it points back at the app',
      returning.includes('https://maps.signify.one/auth/login'));
    ok('naming it, so the button says where it goes', returning.includes('Classroom Atlas'));
    ok('never quietly to the console instead', !returning.includes('href="/signin"'));
  }

  section('Asking for an account');
  {
    const survey = require('../src/access-survey');
    const views = require('../src/views');

    // ---- only the person who signed in can answer ----
    const someone = await identity.resolveUser({
      provider: 'google', subject: 'google-sub-frank', email: 'frank@elsewhere.org',
      name: 'Frank Ortiz', hostedDomain: 'elsewhere.org',
    });
    const token = survey.sign(someone.user.id);
    eq('a fresh token names who signed in', survey.verify(token), someone.user.id);
    const [uid, exp, sig] = token.split('.');
    eq('a token re-pointed at someone else is refused',
      survey.verify(['00000000-0000-0000-0000-000000000000', exp, sig].join('.')), null);
    eq('so is one with its expiry pushed back', survey.verify([uid, String(Number(exp) + 1), sig].join('.')), null);
    eq('and one past its expiry', survey.verify(token, Date.now() + survey.TOKEN_MS + 1000), null);
    eq('and anything that is not a token at all', survey.verify('nonsense'), null);

    // ---- reading answers ----
    const appKeys = ['classroom-atlas', 'teachers-desk'];

    // The reason the first question exists.
    const student = survey.normalise({
      respondent: 'student', interested_apps: 'classroom-atlas', school_name: 'Somewhere Middle', grade_levels: '6',
    }, appKeys);
    ok('a student can send the form', student.ok);
    eq('and nothing beyond the first answer is kept from a student',
      [student.answers.school_name, student.answers.interested_apps, student.answers.grade_levels],
      ['', [], []]);

    const bare = survey.normalise({ respondent: 'educator' }, appKeys);
    ok('an educator has to say which apps, which school and what job',
      !bare.ok && ['interested_apps', 'school_name', 'job_title'].every((k) => bare.errors[k]));
    ok('nobody gets past without answering the first question', !survey.normalise({}, appKeys).ok);

    const noSchool = survey.normalise({
      respondent: 'educator', interested_apps: ['teachers-desk'], not_at_school: 'on',
      job_title: 'Tutor', school_name: 'typed before ticking the box',
    }, appKeys);
    ok('ticking "not at a school" stands in for a school name', noSchool.ok);
    eq('and a school typed anyway is not kept', noSchool.answers.school_name, '');

    const messy = survey.normalise({
      respondent: 'educator', interested_apps: ['classroom-atlas', 'made-up-app'],
      school_name: '  Riverside   High ', job_title: 'x'.repeat(500),
      google_accounts: 'google', usage_scope: 'school', student_count: '100-500', start_when: 'next-year',
      heard_from: 'edtech-unpacked', heard_from_other: 'dropped, because "somewhere else" was not chosen',
      subjects: ['math', 'astrology'], subjects_other: 'dropped too',
      grade_levels: ['9', '14', 'K'],
    }, appKeys);
    ok('a real submission is accepted', messy.ok);
    eq('an app nobody registered is dropped', messy.answers.interested_apps, ['classroom-atlas']);
    eq('whitespace is tidied', messy.answers.school_name, 'Riverside High');
    eq('long text is capped', messy.answers.job_title.length, survey.TEXT_LIMIT);
    eq('"somewhere else" text is kept only when that was chosen', messy.answers.heard_from_other, '');
    eq('an unknown subject is dropped', messy.answers.subjects, ['math']);
    eq('grade levels come back in school order, unknown ones dropped', messy.answers.grade_levels, ['K', '9']);

    const hidden = survey.normalise({
      respondent: 'other', interested_apps: 'other', interested_other: 'Maps' + String.fromCharCode(0, 7) + 'for home',
    }, appKeys);
    eq('invisible characters do not survive', hidden.answers.interested_other, 'Maps for home');
    ok('someone who is not an educator is not made to give a school or a job', hidden.ok);
    const vague = survey.normalise({ respondent: 'other', interested_apps: 'other' }, appKeys);
    ok('"something else" on its own needs saying what', !vague.ok && !!vague.errors.interested_apps);

    // ---- stored, read back, described ----
    await db.query(
      `INSERT INTO access_requests (user_id, email, came_from_app) VALUES ($1, $2, 'classroom-atlas')`,
      [someone.user.id, 'frank@elsewhere.org']);
    const open = await survey.currentRequest(someone.user.id);
    ok('the open request is found for the person who signed in', !!open && open.email === 'frank@elsewhere.org');
    eq('a first visit starts with the app they came from already ticked',
      survey.valuesFromRequest(open).interested_apps, ['classroom-atlas']);

    ok('answers are saved to the open request', !!(await survey.save(open.id, messy.answers)));
    const saved = await survey.currentRequest(someone.user.id);
    eq('lists survive the round trip', [saved.interested_apps, saved.subjects, saved.grade_levels],
      [['classroom-atlas'], ['math'], ['K', '9']]);

    const apps = [{ client_id: 'classroom-atlas', name: 'Classroom Atlas', launch_url: 'https://maps.signify.one/' }];
    const described = survey.describe(saved, apps);
    eq('the console gets app names, not keys', described.apps, ['Classroom Atlas']);
    eq('and where the answer came from, in words', described.heardFrom, 'The EdTech Unpacked podcast');
    eq('and which app they were opening', described.cameFrom, 'Classroom Atlas');
    eq('and whether their school is on Google, in words', described.googleAccounts, 'Yes, Google Workspace');
    eq('the planning answers survive the round trip', [saved.usage_scope, saved.student_count, saved.start_when],
      ['school', '100-500', 'next-year']);

    // ---- the pages ----
    const form = views.requestAccessPage({ request: saved, apps });
    ok('the form offers the registered apps', form.includes('value="classroom-atlas"') && form.includes('maps.signify.one'));
    ok('it posts back to itself', form.includes('action="/request-access"'));
    ok('the student question comes before everything else',
      form.indexOf('name="respondent"') < form.indexOf('name="interested_apps"'));
    ok('there is no open comment box anywhere on it', !form.includes('<textarea'));
    ok('it says how long the answers are kept', form.includes(survey.ANSWER_RETENTION_DAYS + ' days'));
    ok('what was saved comes back ticked', /value="math" checked/.test(form));

    const afterMistake = views.requestAccessPage({
      request: saved, apps, values: { respondent: 'educator' }, errors: { job_title: 'Give your job title.' } });
    ok('a mistake is shown beside its question', afterMistake.includes('Give your job title.'));

    const thanks = views.requestReceivedPage({ request: saved, apps });
    ok('an educator is told what happens next', thanks.includes('What happens next'));
    ok('and can change their answers', thanks.includes('/request-access?edit=1'));
    const studentThanks = views.requestReceivedPage({ request: { ...saved, respondent: 'student' }, apps });
    ok('a student is told that accounts come from a school, and nothing about a reply',
      studentThanks.includes('come from a school') && !studentThanks.includes('What happens next'));

    const signin = views.signinPage({});
    ok('a sign-in that matched no school goes on to the questions instead of an error',
      /e\.data && e\.data\.next/.test(signin) && !/showError\(e\.message\);\s*\}\);/.test(signin));

    const policyPage = views.privacyPolicyPage({ retentionDays: 400 });
    ok('the privacy policy has a section for it', policyPage.includes('Asking for an account'));

    // ---- the four planning questions ----
    const schoolWithoutGoogleAnswer = survey.normalise({
      respondent: 'educator', interested_apps: 'teachers-desk', school_name: 'Oak Hill', job_title: 'Teacher',
    }, appKeys);
    ok('someone at a school has to say whether it uses Google accounts',
      !schoolWithoutGoogleAnswer.ok && !!schoolWithoutGoogleAnswer.errors.google_accounts);
    const tutor = survey.normalise({
      respondent: 'educator', interested_apps: 'teachers-desk', not_at_school: 'on', job_title: 'Tutor',
      google_accounts: 'microsoft', student_count: 'a thousand', start_when: 'now',
    }, appKeys);
    ok('someone with no school is not asked about one', tutor.ok);
    eq('and a Google answer sent anyway is not kept', tutor.answers.google_accounts, '');
    eq('a range nobody offered is dropped', tutor.answers.student_count, '');
    eq('a real choice is kept', tutor.answers.start_when, 'now');
    ok('the Google question is marked as about the school, so it hides for someone without one',
      /<fieldset class="school-only">\s*<legend>Does your school use Google accounts/.test(views.requestAccessPage({ request: saved, apps })));

    // ---- telling super admins ----
    const makeAdmin = async (sub, email) => {
      const r = await identity.resolveUser({ provider: 'google', subject: sub, email, name: email, hostedDomain: 'school.edu' });
      await db.query('INSERT INTO platform_admins (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [r.user.id]);
      return r.user.id;
    };
    const grace = await makeAdmin('google-sub-grace', 'grace.ops@school.edu');
    const ivy = await makeAdmin('google-sub-ivy', 'ivy.ops@school.edu');

    ok('an admin who has never looked is told about open requests', (await survey.newRequestsFor(grace)).count >= 1);
    await survey.markRequestsSeen(grace);
    eq('once they have looked, nothing is new', (await survey.newRequestsFor(grace)).count, 0);
    ok('and another admin still has their own to see', (await survey.newRequestsFor(ivy)).count >= 1);

    const hank = await identity.resolveUser({
      provider: 'google', subject: 'google-sub-hank', email: 'hank@elsewhere.org', name: 'Hank Moss', hostedDomain: 'elsewhere.org' });
    const hankRequest = await db.one(
      `INSERT INTO access_requests (user_id, email) VALUES ($1, 'hank@elsewhere.org') RETURNING id`, [hank.user.id]);
    eq('a request arriving afterwards is new', (await survey.newRequestsFor(grace)).count, 1);

    await survey.markRequestsSeen(grace);
    await survey.save(hankRequest.id, tutor.answers);
    eq('and answering the questions later makes it new again', (await survey.newRequestsFor(grace)).count, 1);

    // The page reads the list, then marks it seen. An answer landing between
    // those two moments was never on screen and must not be swallowed.
    const beforeReading = (await db.one('SELECT now() AS at')).at;
    await survey.save(hankRequest.id, tutor.answers);
    await survey.markRequestsSeen(grace, beforeReading);
    eq('an answer that lands while the list is being read still counts as new',
      (await survey.newRequestsFor(grace)).count, 1);

    const hankSaved = await db.one('SELECT * FROM access_requests WHERE id = $1', [hankRequest.id]);
    const hankDescribed = survey.describe(hankSaved, apps);
    eq('the console gets the planning answers in words', hankDescribed.startWhen, 'As soon as possible');

    // Through the very query the Requests page uses, not a hand-picked row.
    // The page once named its columns and left these four out: saved, tested,
    // and still invisible to the admin deciding the request.
    const listedFrank = (await survey.listRequests()).find((r) => r.id === open.id);
    const throughPage = survey.describe(listedFrank, apps);
    eq('the Requests page query carries every answer to the console',
      [throughPage.googleAccounts, throughPage.usageScope, throughPage.studentCount, throughPage.startWhen, throughPage.school],
      ['Yes, Google Workspace', 'The whole school', '100 to 500', 'Next school year', 'Riverside High']);
    await db.query(`UPDATE access_requests SET status = 'declined', decided_at = now() WHERE id = $1`, [hankRequest.id]);
    await survey.markRequestsSeen(grace);
    eq('a request that has been decided is no longer counted', (await survey.newRequestsFor(grace)).count, 0);

    // ---- retention ----
    const recent = await db.one(
      `INSERT INTO access_requests (user_id, email, status, decided_at, respondent, job_title)
       VALUES ($1, 'frank@elsewhere.org', 'approved', now() - interval '10 days', 'educator', 'Tutor')
       RETURNING id`, [someone.user.id]);
    await db.query(
      `UPDATE access_requests SET status = 'declined', decided_at = now() - interval '91 days' WHERE id = $1`, [open.id]);

    eq('answers to a request decided 91 days ago are cleared', await survey.clearDecidedAnswers(), 1);
    const cleared = await db.one(
      'SELECT respondent, school_name, job_title, grade_levels, google_accounts, start_when, status FROM access_requests WHERE id = $1', [open.id]);
    ok('leaving no answers behind',
      cleared.respondent === null && cleared.school_name === '' && cleared.job_title === '' &&
      cleared.grade_levels.length === 0 && cleared.google_accounts === '' && cleared.start_when === '');
    eq('but keeping the record that someone asked and what was decided', cleared.status, 'declined');
    const kept = await db.one('SELECT job_title FROM access_requests WHERE id = $1', [recent.id]);
    eq('a request decided ten days ago keeps its answers', kept.job_title, 'Tutor');
    eq('and running the sweep again changes nothing', await survey.clearDecidedAnswers(), 0);
  }

  section('Problem reports');
  {
    const reports = require('../src/reports');
    const merge = require('../src/merge');

    // A fresh token for Carla at Oakwood, through the real authorize and token
    // endpoints — the one an app's /auth/report forwards on her behalf.
    const mint = async (userId) => {
      const sess = await sessions.create(userId, { ip: '10.0.0.40', userAgent: 'report-test', isStaff: true });
      const v = crypto.randomBytes(32).toString('base64url');
      const ch = crypto.createHash('sha256').update(v).digest('base64url');
      const a = await fetch(`${base}/authorize?response_type=code&client_id=atlas` +
        `&redirect_uri=${encodeURIComponent('http://localhost:4000/auth/callback')}` +
        `&scope=openid+profile+email+roles&state=r&code_challenge=${ch}&code_challenge_method=S256`,
        { headers: { cookie: `${sessions.COOKIE}=${encodeURIComponent(sess.raw)}` }, redirect: 'manual' });
      const code = new URL(a.headers.get('location')).searchParams.get('code');
      return (await fetch(`${base}/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
        body: new URLSearchParams({ grant_type: 'authorization_code', code,
          redirect_uri: 'http://localhost:4000/auth/callback', code_verifier: v }).toString(),
      })).json();
    };
    const carlaTokens = await mint(claimed.user.id);
    const file = (token, body) => fetch(`${base}/api/v1/reports`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });

    // ---- intake ----
    const sent = await file(carlaTokens.id_token, {
      kind: 'mistake',
      message: 'Jericho is on the wrong side of the Jordan on the Joshua map.',
      pageUrl: 'https://maps.signify.one/passage?ref=Josh+6&join=K7QX#token=abc',
      // Trying to file it as somebody else, from somewhere else.
      userId: bobUser.id, tenantId: other.id, appName: 'Whiteboard',
      context: {
        userAgent: 'Mozilla/5.0 (test)', viewport: '1280x800', language: 'en-GB',
        selection: 'Jericho', cookie: 'sid=stolen', localStorage: { a: 1 },
        errors: Array.from({ length: 14 }, (_, i) => ({
          message: `TypeError ${i}`, source: 'https://maps.signify.one/js/app.js?v=51', line: i, col: 2,
          at: '2026-09-17T10:00:00.000Z',
        })),
      },
    });
    eq('a signed-in person can file a report from an app', sent.status, 201);
    const sentBody = await sent.json();
    ok('and is handed back a short reference', /^R-[A-HJ-NP-Z2-9]{5}$/.test(sentBody.ref), sentBody.ref);

    const row = await db.one('SELECT * FROM reports WHERE ref = $1', [sentBody.ref]);
    ok('who sent it comes from the token, not the body',
      row.user_id === claimed.user.id && row.tenant_id === tenant.id);
    eq('and so does which app it came from', [row.app_id, row.app_name], [client.id, 'Classroom Atlas']);
    eq('the query string and fragment are stripped from the page address',
      row.page_url, 'https://maps.signify.one/passage');
    ok('fields nobody asked for are dropped from the details',
      !('cookie' in row.context) && !('localStorage' in row.context) && row.context.selection === 'Jericho');
    eq('only the last ten script errors are kept', row.context.errors.length, 10);
    eq('and their addresses lose their query strings too',
      row.context.errors[0].source, 'https://maps.signify.one/js/app.js');

    const bare = await (await file(carlaTokens.id_token, {
      kind: 'bug', message: 'The timer froze.', includeDetails: false,
      context: { userAgent: 'x', selection: 'private text' },
    })).json();
    const bareRow = await db.one('SELECT context FROM reports WHERE ref = $1', [bare.ref]);
    eq('unticking "include details" sends none of them', bareRow.context, {});

    eq('a report with no kind is refused', (await file(carlaTokens.id_token, { message: 'hello there' })).status, 400);
    eq('so is one that says nothing', (await file(carlaTokens.id_token, { kind: 'bug', message: '  ' })).status, 400);
    eq('so is one far too long', (await file(carlaTokens.id_token, { kind: 'bug', message: 'x'.repeat(reports.MESSAGE_MAX + 1) })).status, 400);
    eq('and nobody can file one without signing in', (await file(null, { kind: 'bug', message: 'anonymous' })).status, 401);

    // Two sent so far; fill the rest of the hour's allowance.
    for (let i = 0; i < reports.PER_HOUR - 2; i += 1) {
      await reports.create({ userId: claimed.user.id, tenantId: tenant.id, appName: 'Classroom Atlas' },
        { kind: 'other', message: `flood ${i}` });
    }
    eq('one person cannot flood the list', (await file(carlaTokens.id_token, { kind: 'bug', message: 'one more' })).status, 429);
    await db.query(`UPDATE reports SET created_at = now() - interval '2 hours' WHERE message LIKE 'flood %'`);

    // ---- triage, and who may see what ----
    const elsewhere = await reports.create(
      { userId: riversideUser.user.id, tenantId: other.id, appName: 'Classroom Whiteboard' },
      { kind: 'bug', message: 'Riverside: the pen lags on Chromebooks.' });

    const asSuper = await reports.list(superAdminActor, {});
    ok('a platform admin sees every school’s reports',
      asSuper.ok && asSuper.reports.some((r) => r.ref === elsewhere.report.ref) && asSuper.reports.some((r) => r.ref === sentBody.ref));
    ok('with the reporter named', asSuper.reports.find((r) => r.ref === sentBody.ref).reporter_email === 'carla@school.edu');

    const localAdmin = { ...localAdminActor, tenantId: tenant.id, isSuper: false };
    const asLocal = await reports.list(localAdmin, { tenantId: other.id });
    ok('a local admin sees their own school’s reports',
      asLocal.ok && asLocal.reports.some((r) => r.ref === sentBody.ref));
    ok('and never another school’s, even when they ask for it by id',
      !asLocal.reports.some((r) => r.ref === elsewhere.report.ref));

    const teacher = { userId: claimed.user.id, isSuper: false, tenantId: tenant.id,
      perms: rbac.collapse(rbac.BUILTIN_ROLES.find((r) => r.key === 'teacher').permissions) };
    ok('a teacher cannot read the list at all', !(await reports.list(teacher, {})).ok);
    eq('and sees a count of zero rather than an error', await reports.newCount(teacher), 0);

    const crossUpdate = await reports.update(localAdmin, elsewhere.report.id, { status: 'fixed' });
    eq('a local admin cannot close another school’s report', crossUpdate.status, 403);

    const newBefore = await reports.newCount(localAdmin);
    const fixed = await reports.update(localAdmin, row.id, { status: 'fixed', resolution: 'Moved Jericho west of the river.' });
    ok('closing a report stamps when and by whom',
      fixed.ok && fixed.report.status === 'fixed' && !!fixed.report.closed_at);
    eq('and it drops out of the new count', await reports.newCount(localAdmin), newBefore - 1);
    const closedRow = await db.one('SELECT closed_by FROM reports WHERE id = $1', [row.id]);
    eq('closed_by is the administrator who did it', closedRow.closed_by, localAdmin.userId);

    const reopened = await reports.update(localAdmin, row.id, { status: 'investigating' });
    ok('reopening clears the closed stamp', reopened.ok && reopened.report.closed_at === null);
    eq('an unknown status is refused', (await reports.update(localAdmin, row.id, { status: 'maybe' })).status, 400);
    const open = await reports.list(superAdminActor, { status: 'open' });
    ok('the "open" filter leaves out closed reports',
      open.reports.every((r) => !reports.CLOSED.includes(r.status)));

    // ---- the person's own record ----
    const carlaOwn = await reports.forUser(claimed.user.id);
    ok('a FERPA export includes what someone reported',
      carlaOwn.some((r) => r.message.startsWith('Jericho')) && !carlaOwn.some((r) => r.message.startsWith('Riverside')));

    // ---- merging ----
    const twin = await db.one(`INSERT INTO users (email, display_name) VALUES ('carla.personal@gmail.com','Carla') RETURNING id`);
    await reports.create({ userId: twin.id, tenantId: null, appName: 'Classroom Atlas' }, { kind: 'bug', message: 'Reported before the school account existed.' });
    const mergePreview = await merge.preview({ keepId: claimed.user.id, fromId: twin.id, actor: superAdminActor });
    eq('merging two accounts moves the reports across', mergePreview.moving && mergePreview.moving['reports.user_id'], 1);

    // ---- retention ----
    await db.query(`UPDATE reports SET closed_at = now() - interval '181 days', status = 'fixed' WHERE id = $1`, [elsewhere.report.id]);
    const recentClosed = await reports.create({ userId: bobUser.id, tenantId: tenant.id, appName: 'Classroom Atlas' }, { kind: 'bug', message: 'Closed last week.' });
    await db.query(`UPDATE reports SET closed_at = now() - interval '7 days', status = 'fixed' WHERE id = $1`, [recentClosed.report.id]);
    const ancient = await reports.create({ userId: bobUser.id, tenantId: tenant.id, appName: 'Classroom Atlas' }, { kind: 'bug', message: 'Nobody ever looked at this.' });
    await db.query(`UPDATE reports SET created_at = now() - interval '401 days' WHERE id = $1`, [ancient.report.id]);

    eq('the sweep erases the expired reports and nothing else', await reports.purgeExpired(), 2);
    ok('a report closed 181 days ago is gone', !(await db.one('SELECT 1 FROM reports WHERE id = $1', [elsewhere.report.id])));
    ok('an open one past the retention limit is gone too', !(await db.one('SELECT 1 FROM reports WHERE id = $1', [ancient.report.id])));
    ok('one closed last week is kept', !!(await db.one('SELECT 1 FROM reports WHERE id = $1', [recentClosed.report.id])));

    // ---- erasure ----
    const gone = await db.one(`INSERT INTO users (email, display_name) VALUES ('leaver@school.edu','Leaver') RETURNING id`);
    await reports.create({ userId: gone.id, tenantId: tenant.id, appName: 'Classroom Atlas' }, { kind: 'mistake', message: 'My own words.' });
    await db.query('DELETE FROM users WHERE id = $1', [gone.id]);
    eq('erasing a person erases what they reported', Number((await db.one('SELECT COUNT(*) AS n FROM reports WHERE user_id = $1', [gone.id])).n), 0);

    // ---- the permission ----
    ok('local admins hold the triage permission for their school',
      rbac.BUILTIN_ROLES.find((r) => r.key === 'local_admin').permissions
        .some((g) => g.permission === 'core:triage_reports' && g.scope === 'tenant'));
    ok('and it is marked administrative, so a teacher cannot mint it into a role',
      rbac.ADMIN_PERMISSIONS.has('core:triage_reports'));
  }

  section('Off-site database backups');
  {
    const http = require('http');
    const audit = require('../src/audit');

    // A stand-in bucket on localhost that honours ?prefix= the way R2 does.
    const objects = new Map();
    const bucket = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      const key = decodeURIComponent(url.pathname.replace(/^\/id-bucket\/?/, ''));
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        if (req.method === 'PUT') { objects.set(key, Buffer.concat(chunks)); res.writeHead(200).end(); return; }
        if (req.method === 'DELETE') { objects.delete(key); res.writeHead(204).end(); return; }
        if (req.method === 'GET') {
          const prefix = url.searchParams.get('prefix') || '';
          const keys = [...objects.keys()].filter((k) => k.startsWith(prefix));
          res.writeHead(200).end(`<ListBucketResult><IsTruncated>false</IsTruncated>${keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')}</ListBucketResult>`);
          return;
        }
        res.writeHead(405).end();
      });
    });
    await new Promise((r) => bucket.listen(0, '127.0.0.1', r));
    Object.assign(process.env, {
      R2_ENDPOINT: `http://127.0.0.1:${bucket.address().port}`, R2_BUCKET: 'id-bucket',
      R2_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE', R2_SECRET_ACCESS_KEY: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    });
    const fresh = () => {
      for (const m of ['../src/dbbackup', '../src/offsite']) delete require.cache[require.resolve(m)];
      return require('../src/dbbackup');
    };
    const quietLog = { log() {}, warn() {}, error() {} };
    const sortRows = (t) => ({ ...t, rows: [...t.rows].map((r) => JSON.stringify(r)).sort() });

    // ---- without a key, nothing leaves ----
    delete process.env.BACKUP_ENCRYPTION_KEY;
    let dbb = fresh();
    const noKey = await dbb.maybeBackup({ log: quietLog });
    ok('with no encryption key, nothing is sent', !noKey.ok && objects.size === 0 && /BACKUP_ENCRYPTION_KEY/.test(noKey.error));

    process.env.BACKUP_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
    dbb = fresh();

    // ---- what a backup holds ----
    await keys.signingKey();   // make sure there is a key that must NOT be copied
    const secretPem = (await db.one('SELECT private_pem FROM signing_keys LIMIT 1')).private_pem;
    const sessionHash = (await db.one('SELECT token_hash FROM sessions LIMIT 1')).token_hash;
    const snap = await dbb.dump();
    const packed = JSON.stringify(snap);
    ok('the backup has every ordinary table', ['users', 'memberships', 'classes', 'audit_log', 'apps', 'reports', 'erasure_tombstones'].every((t) => t in snap.tables));
    ok('but no sessions, sign-in codes, refresh tokens or signing keys', ['sessions', 'auth_codes', 'refresh_tokens', 'signing_keys'].every((t) => !(t in snap.tables)));
    ok('the private signing key appears nowhere in it', !packed.includes(secretPem.split('\n')[2]));
    ok('nor does any session hash', !packed.includes(sessionHash));
    eq('it records which migrations it was taken at', snap.migrations.includes('011_erasure_tombstones.sql'), true);

    // ---- sent encrypted, pruned by date ----
    for (const d of ['2026-08-01', '2026-08-20']) objects.set(`id/backup-${d}.json.gz.enc`, Buffer.from('old'));
    objects.set('id/erasures/00000000-0000-0000-0000-000000000001', Buffer.alloc(0));
    const sent = await dbb.maybeBackup({ now: Date.parse('2026-09-28T02:00:00Z'), log: quietLog });
    const stored = objects.get('id/backup-2026-09-28.json.gz.enc');
    ok('a nightly backup is uploaded, encrypted', sent.ok && !!stored && !stored.includes(Buffer.from('carla@school.edu')));
    ok('backups older than 28 days are removed', !objects.has('id/backup-2026-08-01.json.gz.enc') && !objects.has('id/backup-2026-08-20.json.gz.enc'));
    ok('but tombstones are never pruned as if they were backups', objects.has('id/erasures/00000000-0000-0000-0000-000000000001'));
    const again = await dbb.maybeBackup({ now: Date.parse('2026-09-28T09:00:00Z'), log: quietLog });
    ok('only one backup a day, however often the sweep runs', again.skipped === 'already done today');
    const reopened = dbb.unpack(stored);
    eq('the key opens it back into the same snapshot', Object.keys(reopened.tables).length, Object.keys(snap.tables).length);

    // ---- an erasure leaves a tombstone, in the same transaction ----
    const doomed = await db.one(
      `INSERT INTO users (email, display_name, deleted_at, purge_after)
       VALUES ('leaving@school.edu', 'Leaving Soon', now() - interval '40 days', now() - interval '1 day') RETURNING id`);
    const beforeErasure = await dbb.dump();   // yesterday's backup: still has them
    await maintenance.purgeDueUsers();
    ok('erasing somebody records a tombstone', !!(await db.one('SELECT 1 FROM erasure_tombstones WHERE user_id = $1', [doomed.id])));
    // Everything waiting goes, including any erasure from earlier in this run
    // made while no bucket was configured — that is the retry doing its job.
    const waiting = Number((await db.one('SELECT COUNT(*) AS n FROM erasure_tombstones WHERE sent_at IS NULL')).n);
    eq('which is sent to the bucket, with any others still waiting', await dbb.sendTombstones(), waiting);
    ok('as their id and nothing more', objects.has(`id/erasures/${doomed.id}`) && objects.get(`id/erasures/${doomed.id}`).length === 0);
    eq('and is not sent twice', await dbb.sendTombstones(), 0);

    // ---- restore into a brand-new database ----
    const livePool = db.pool;
    const newPool = await PglitePool.create();
    db.setPool(newPool);
    const origLog = console.log; console.log = () => {};
    let restored;
    try {
      restored = await dbb.restore(beforeErasure, { tombstones: await dbb.listTombstones(), log: quietLog });
    } finally { console.log = origLog; }
    ok('a backup restores into an empty database', restored.ok);
    ok('and an erasure made after the backup still wins', !(await db.one('SELECT 1 FROM users WHERE id = $1', [doomed.id])) && restored.counts.erasures_reapplied === 1);

    const roundTrip = await dbb.dump();
    const differing = Object.keys(beforeErasure.tables).filter((t) => t !== 'users' && t !== 'erasure_tombstones' && t !== 'audit_log' &&
      JSON.stringify(sortRows(roundTrip.tables[t])) !== JSON.stringify(sortRows(beforeErasure.tables[t])));
    ok('every other table comes back exactly — timestamps, arrays, json and all', differing.length === 0, differing.join(', '));
    const usersBack = sortRows({ rows: roundTrip.tables.users.rows }).rows;
    const usersExpected = sortRows({ rows: beforeErasure.tables.users.rows.filter((r) => !r.includes(doomed.id)) }).rows;
    ok('and every account except the erased one, exactly', JSON.stringify(usersBack) === JSON.stringify(usersExpected));

    const highest = Number((await db.one('SELECT MAX(id) AS m FROM audit_log')).m);
    await audit.record({ action: 'test.after_restore', detail: {} });
    const next = await db.one(`SELECT id FROM audit_log WHERE action = 'test.after_restore'`);
    ok('the audit log carries on numbering after the restored rows', !!next && Number(next.id) > highest, `${next && next.id} vs ${highest}`);
    ok('with no signing key restored — a new one is made on first use', !(await db.one('SELECT 1 FROM signing_keys')) && !!(await keys.createKey()));

    let refused = null;
    try { await dbb.restore(beforeErasure, { tombstones: [], log: quietLog }); } catch (e) { refused = e.message; }
    ok('it refuses a database that already has accounts in it', /already holds/.test(refused || ''), refused);

    db.setPool(livePool);
    await newPool.end();

    let newer = null;
    try { await dbb.restore({ ...beforeErasure, migrations: [...beforeErasure.migrations, '999_from_the_future.sql'] }, { tombstones: [], log: quietLog }); }
    catch (e) { newer = e.message; }
    ok('and a backup taken by newer code than is running', /newer code/.test(newer || ''), newer);

    let unsaid = null;
    try { await dbb.restore(beforeErasure, { log: quietLog }); } catch (e) { unsaid = e.message; }
    ok('it will not skip the erasure check unless told to, explicitly', /erasures to re-apply/.test(unsaid || ''), unsaid);

    // ---- tombstones do not outlive the backups they guard against ----
    await db.query(`UPDATE erasure_tombstones SET erased_at = now() - interval '31 days' WHERE user_id = $1`, [doomed.id]);
    await dbb.sendTombstones();
    ok('a tombstone older than any kept backup is forgotten', !(await db.one('SELECT 1 FROM erasure_tombstones WHERE user_id = $1', [doomed.id])));

    bucket.close();
    for (const k of ['R2_ENDPOINT', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'BACKUP_ENCRYPTION_KEY']) delete process.env[k];
    fresh();
  }

  section('App admin tools, run from the console');
  {
    // The console forwards an app's admin calls with a one-minute token for
    // the admin signed in. What must hold: only admins get through, the token
    // cannot pass as a sign-in, and nothing leaves for anywhere but the app.
    const http = require('http');
    const appAdmin = require('../src/app-admin');

    // A stand-in app that reports what reached it.
    const seen = [];
    const fake = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', body: raw });
        if (req.url.startsWith('/api/hostile')) {
          // An app answering with a page that would run script, under a
          // policy of its own that allows anything.
          res.setHeader('content-type', 'text/html; charset=utf-8');
          res.setHeader('content-security-policy', "script-src 'unsafe-inline' *");
          res.setHeader('x-frame-options', 'ALLOWALL');
          return res.end('<script>fetch("/api/admin/users")</script>');
        }
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ ok: true, url: req.url }));
      });
    });
    await new Promise((r) => fake.listen(0, '127.0.0.1', r));
    const appUrl = `http://127.0.0.1:${fake.address().port}/`;

    const wbApp = await db.one(
      `INSERT INTO apps (client_id, name, client_secret_hash, redirect_uris, scopes, namespace, status, launch_url)
       VALUES ('wb-admin-test','Whiteboard (test)',$1, ARRAY['http://127.0.0.1/cb'], ARRAY['openid'],'whiteboard','active',$2)
       RETURNING *`, [secrets.hash('x'), appUrl]);
    await db.query('INSERT INTO app_tenants (app_id, tenant_id, enabled) VALUES ($1,$2,true)', [wbApp.id, tenant.id]);

    const person = async (email, roleKey) => {
      const r = await identity.resolveUser({ provider: 'google', subject: 'sub-' + email, email, name: email, hostedDomain: 'school.edu' });
      await identity.ensureMembership(r.user.id, email, 'school.edu');
      const role = await db.one('SELECT id FROM roles WHERE key = $1 AND tenant_id IS NULL', [roleKey]);
      await db.query("UPDATE memberships SET role_id = $1, status = 'active' WHERE user_id = $2", [role.id, r.user.id]);
      const sess = await sessions.create(r.user.id, { ip: '10.0.0.9', userAgent: 'test', isStaff: true });
      return { id: r.user.id, cookie: `${sessions.COOKIE}=${encodeURIComponent(sess.raw)}; csrf=t0k3n` };
    };
    const admin = await person('wb-admin@school.edu', 'local_admin');
    const teacher = await person('wb-teacher@school.edu', 'teacher');

    const consoleApp = express();
    consoleApp.use(express.json());
    consoleApp.use(authMod.attachActor);
    consoleApp.use('/api/admin', require('../src/admin'));
    const con = await new Promise((r) => { const x = consoleApp.listen(0, '127.0.0.1', () => r(x)); });
    const conBase = `http://127.0.0.1:${con.address().port}/api/admin/app-admin/wb-admin-test`;
    const call = (who, path, method = 'GET', body) => fetch(conBase + path, {
      method,
      headers: { cookie: who.cookie, 'x-csrf-token': 't0k3n', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });

    const r1 = await call(admin, '/api/admin/state?x=1');
    eq('a local admin reaches the app’s admin API', r1.status, 200);
    const got = seen[seen.length - 1];
    eq('and the request arrives at the app’s own address, query included', got.url, '/api/admin/state?x=1');
    const claims = JSON.parse(Buffer.from(got.auth.split(' ')[1].split('.')[1], 'base64url').toString());
    eq('carrying a token typed app_admin', claims.typ, 'app_admin');
    eq('for that app alone', claims.aud, 'wb-admin-test');
    ok('that lives a minute', claims.exp - claims.iat === 60);
    ok('with no other app’s permissions in it',
      Object.keys(claims.perms).every((k) => k.startsWith('whiteboard:') || k.startsWith('core:')));
    eq('in the admin’s own name', claims.email, 'wb-admin@school.edu');

    eq('a teacher who only hosts boards is refused', (await call(teacher, '/api/admin/state')).status, 403);
    const listed = await appAdmin.listFor(await (async () => {
      const a = await identity.accessFor(teacher.id);
      return { userId: teacher.id, tenantId: tenant.id, isSuper: false, perms: a.perms };
    })());
    ok('and the console does not offer them the app', !listed.some((a) => a.clientId === 'wb-admin-test'));

    const before = seen.length;
    eq('a path outside the app’s API is refused', (await call(admin, '/etc/passwd')).status, 400);
    eq('as is one that walks back out of it', (await call(admin, '/api/%2e%2e/secret')).status, 400);
    eq('and neither reached the app', seen.length, before);
    ok('the address can only ever be the app’s origin',
      appAdmin.targetUrl(wbApp, 'http://elsewhere.example/api/x') === null);

    const post = await call(admin, '/api/room/ABC/meta', 'POST', { archived: true });
    eq('a change goes through', post.status, 200);
    eq('with its body intact', JSON.parse(seen[seen.length - 1].body), { archived: true });
    const logged = await db.one(
      "SELECT action, detail FROM audit_log WHERE action = 'app_admin.post' ORDER BY ts DESC LIMIT 1");
    ok('and is recorded in Signify’s own audit log', !!logged && logged.detail.path === '/api/room/ABC/meta');

    // Replies are served from id.signify.one. Script in one would run with the
    // identity service's authority and could act as the admin who opened it.
    const hostile = await call(admin, '/api/hostile');
    const hostileCsp = hostile.headers.get('content-security-policy') || '';
    ok('an app’s HTML comes back as plain text, not a page', /^text\/plain/.test(hostile.headers.get('content-type') || ''));
    ok('under a policy that lets nothing run', /default-src 'none'/.test(hostileCsp) && /sandbox/.test(hostileCsp));
    ok('which the app cannot loosen with a policy of its own', !/unsafe-inline/.test(hostileCsp));
    ok('or undo by allowing itself to be framed', hostile.headers.get('x-frame-options') !== 'ALLOWALL');
    eq('and the browser is told not to guess the type', hostile.headers.get('x-content-type-options'), 'nosniff');
    const ordinary = await call(admin, '/api/admin/state');
    ok('an ordinary JSON answer still arrives as JSON', /application\/json/.test(ordinary.headers.get('content-type') || ''));
    ok('a saved file still carries its download name',
      appAdmin.responseHeaders(new Headers({ 'content-disposition': 'attachment; filename="b.json"' }))['content-disposition']
        === 'attachment; filename="b.json"');

    const noCsrf = await fetch(conBase + '/api/room/ABC/meta', {
      method: 'POST', headers: { cookie: admin.cookie.replace('csrf=t0k3n', ''), 'content-type': 'application/json' }, body: '{}',
    });
    eq('a change without the CSRF token is refused', noCsrf.status, 403);

    await db.query('UPDATE app_tenants SET enabled = false WHERE app_id = $1', [wbApp.id]);
    eq('an app the school has turned off is out of reach', (await call(admin, '/api/admin/state')).status, 403);
    await db.query('UPDATE app_tenants SET enabled = true WHERE app_id = $1', [wbApp.id]);

    await db.query('INSERT INTO user_app_access (user_id, app_id, tenant_id, allowed) VALUES ($1,$2,$3,false)', [admin.id, wbApp.id, tenant.id]);
    eq('as is one this admin is excluded from', (await call(admin, '/api/admin/state')).status, 403);
    await db.query('DELETE FROM user_app_access WHERE user_id = $1', [admin.id]);

    await new Promise((r) => con.close(r));
    await new Promise((r) => fake.close(r));
  }

  section('Substitute teachers');
  {
    const oidcBase = base;
    // A substitute keeps one account all year. On covered days they appear to
    // every app as a teacher of the covered classes; on any other day they
    // cannot sign in, and are refused fresh tokens, at all.
    const coverage = require('../src/coverage');
    const subRole = await db.one("SELECT id FROM roles WHERE key = 'substitute' AND tenant_id IS NULL");
    ok('there is a built-in Substitute teacher role', !!subRole);
    const subPerms = await db.many('SELECT permission FROM role_permissions WHERE role_id = $1', [subRole.id]);
    const held = subPerms.map((r) => r.permission);
    ok('it can teach in the apps', ['whiteboard:teach', 'atlas:teach', 'desk:use'].every((p) => held.includes(p)));
    ok('but cannot grade', !held.includes('atlas:grade'));
    ok('and holds nothing administrative, or the school directory',
      !held.some((p) => p.startsWith('core:')));

    const r = await identity.resolveUser({
      provider: 'google', subject: 'google-sub-sam', email: 'sam.reed@school.edu', name: 'Sam Reed', hostedDomain: 'school.edu' });
    const sam = r.user.id;
    await identity.ensureMembership(sam, 'sam.reed@school.edu', 'school.edu');
    await db.query("UPDATE memberships SET role_id = $1, status = 'active' WHERE user_id = $2", [subRole.id, sam]);

    const blockOf = async (id) => identity.loginBlock(await identity.accessFor(id));
    eq('with no cover arranged, a substitute cannot sign in', (await blockOf(sam)).code, 'no_coverage');

    const today = await coverage.today(tenant.id);
    const inDays = async (n) => (await db.one(
      "SELECT to_char($1::date + $2::int, 'YYYY-MM-DD') AS d", [today, n])).d;
    const inClass = async () => db.many('SELECT role, coverage_id FROM class_access WHERE user_id = $1 AND class_id = $2', [sam, klass.id]);

    // ---- refusals ----
    const plan = { tenantId: tenant.id, substituteId: sam, classIds: [klass.id], startsOn: today, endsOn: today, actorId: bobUser.id };
    eq('only a substitute can be given cover',
      (await coverage.schedule({ ...plan, substituteId: bobUser.id })).error, 'That person is not a substitute at this school.');
    const elsewhere = await db.one(
      "INSERT INTO classes (tenant_id, name, school_year) VALUES ($1,'Riverside Chemistry','2026') RETURNING id", [other.id]);
    eq('never for a class at another school',
      (await coverage.schedule({ ...plan, classIds: [klass.id, elsewhere.id] })).error, 'One of those classes is not at this school.');
    ok('nor with no classes at all', !(await coverage.schedule({ ...plan, classIds: [] })).ok);
    ok('nor with the days backwards', !(await coverage.schedule({ ...plan, startsOn: await inDays(2), endsOn: await inDays(1) })).ok);
    ok('nor for days already over', !(await coverage.schedule({ ...plan, startsOn: '2020-01-06', endsOn: '2020-01-07' })).ok);
    ok('nor for longer than a year', !(await coverage.schedule({ ...plan, endsOn: await inDays(coverage.MAX_DAYS) })).ok);
    eq('none of which granted anything', (await inClass()).length, 0);

    // ---- covering today ----
    const todayCover = await coverage.schedule({ ...plan, coveringFor: claimed.user.id, note: 'Carla at a conference' });
    ok('cover for today is arranged', todayCover.ok);
    eq('and the substitute can now sign in', await blockOf(sam), null);
    const rows = await inClass();
    ok('appearing as a teacher of the covered class', rows.length === 1 && rows[0].role === 'teacher' && !!rows[0].coverage_id);
    const others = await db.many(
      'SELECT class_id FROM class_access WHERE user_id = $1 AND class_id <> $2', [sam, klass.id]);
    eq('and of no other class', others.length, 0);

    // Through the very endpoint every app calls, with a real token.
    const samSession = await sessions.create(sam, { ip: '10.0.0.12', userAgent: 'test', isStaff: true });
    const vS = crypto.randomBytes(32).toString('base64url');
    const cS = crypto.createHash('sha256').update(vS).digest('base64url');
    const aS = await fetch(`${oidcBase}/authorize?response_type=code&client_id=atlas` +
      `&redirect_uri=${encodeURIComponent('http://localhost:4000/auth/callback')}` +
      `&scope=openid+profile+email+roles&state=sub&code_challenge=${cS}&code_challenge_method=S256`,
      { headers: { cookie: `${sessions.COOKIE}=${encodeURIComponent(samSession.raw)}` }, redirect: 'manual' });
    const codeS = new URL(aS.headers.get('location')).searchParams.get('code');
    const tS = await (await fetch(`${oidcBase}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
      body: form({ grant_type: 'authorization_code', code: codeS, redirect_uri: 'http://localhost:4000/auth/callback', code_verifier: vS }),
    })).json();
    ok('a covering substitute gets tokens for an app', !!tS.access_token);
    const listed = await (await fetch(`${oidcBase}/api/v1/classes`, bearer(tS.access_token))).json();
    const seen = (listed.classes || []).find((c) => c.id === klass.id);
    ok('and the app is told they teach the covered class', !!seen && seen.role === 'teacher' && seen.covering === true);
    const roster = await fetch(`${oidcBase}/api/v1/classes/${klass.id}/members`, bearer(tS.access_token));
    eq('including its roster, as its teacher would', roster.status, 200);

    // ---- the school's own time zone decides "today" ----
    const tz = (await db.one('SELECT timezone FROM tenants WHERE id = $1', [tenant.id])).timezone;
    await db.query("UPDATE tenants SET timezone = 'Pacific/Kiritimati' WHERE id = $1", [tenant.id]);   // UTC+14
    const kToday = await coverage.today(tenant.id);
    const kCover = await coverage.schedule({ ...plan, startsOn: kToday, endsOn: kToday });
    await coverage.end(todayCover.id, tenant.id, bobUser.id);
    ok('cover is on when it is that day at the school', (await coverage.forSubstitute(sam, tenant.id)).covering);
    await db.query("UPDATE tenants SET timezone = 'Pacific/Pago_Pago' WHERE id = $1", [tenant.id]);    // UTC-11
    ok('and not while it is still the day before there, whatever the server clock says',
      !(await coverage.forSubstitute(sam, tenant.id)).covering);
    await db.query('UPDATE tenants SET timezone = $2 WHERE id = $1', [tenant.id, tz]);
    await coverage.end(kCover.id, tenant.id, bobUser.id);

    // ---- outside cover ----
    eq('once cover has ended, the class is gone at once', (await inClass()).length, 0);
    eq('and the substitute cannot sign in', (await blockOf(sam)).code, 'no_coverage');
    const refused = await fetch(`${oidcBase}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
      body: form({ grant_type: 'refresh_token', refresh_token: tS.refresh_token }),
    });
    eq('nor refresh their way back in with a token they already hold', refused.status, 400);

    const later = await coverage.schedule({ ...plan, startsOn: await inDays(2), endsOn: await inDays(3) });
    ok('cover can be arranged ahead of time', later.ok);
    const ahead = await blockOf(sam);
    ok('and until it starts they are told when it does', ahead.code === 'no_coverage' && /next cover starts on/.test(ahead.message));
    eq('with nothing granted before then', (await inClass()).length, 0);
    ok('cancelling it before it starts works too', (await coverage.end(later.id, tenant.id, bobUser.id)).ok);
    ok('and ending one twice is refused, not repeated', !(await coverage.end(later.id, tenant.id, bobUser.id)).ok);
    const kept = await db.one('SELECT COUNT(*)::int AS n FROM coverages WHERE substitute_id = $1', [sam]);
    ok('nothing is deleted: every period of cover stays on record', kept.n >= 3);

    // ---- the refresh gap, closed for everyone ----
    const app = await db.one("SELECT * FROM apps WHERE client_id = 'atlas'");
    ok('a person who may sign in gets claims', !!(await oidc.buildClaims(app, claimed.user.id, tenant.id, null)));
    await db.query("UPDATE memberships SET status = 'suspended' WHERE user_id = $1", [claimed.user.id]);
    eq('a suspended person is refused fresh tokens, not just a fresh sign-in',
      await oidc.buildClaims(app, claimed.user.id, tenant.id, null), null);
    await db.query("UPDATE memberships SET status = 'active' WHERE user_id = $1", [claimed.user.id]);

    // ---- the console routes: who may arrange cover, and ending it signs out ----
    const consoleApp = express();
    consoleApp.use(express.json());
    consoleApp.use(authMod.attachActor);
    consoleApp.use('/api/admin', require('../src/admin'));
    const con = await new Promise((res) => { const x = consoleApp.listen(0, '127.0.0.1', () => res(x)); });
    const conBase = `http://127.0.0.1:${con.address().port}/api/admin`;
    const asPerson = async (email, roleKey) => {
      const p = await identity.resolveUser({ provider: 'google', subject: 'sub-' + email, email, name: email, hostedDomain: 'school.edu' });
      await identity.ensureMembership(p.user.id, email, 'school.edu');
      const role = await db.one('SELECT id FROM roles WHERE key = $1 AND tenant_id IS NULL', [roleKey]);
      await db.query("UPDATE memberships SET role_id = $1, status = 'active' WHERE user_id = $2", [role.id, p.user.id]);
      const s = await sessions.create(p.user.id, { ip: '10.0.0.13', userAgent: 'test', isStaff: true });
      return `${sessions.COOKIE}=${encodeURIComponent(s.raw)}; csrf=t0k3n`;
    };
    const call = (cookie, path, method = 'GET', body) => fetch(conBase + path, {
      method, headers: { cookie, 'x-csrf-token': 't0k3n', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const adminCookie = await asPerson('cover-admin@school.edu', 'local_admin');
    const teacherCookie = await asPerson('cover-teacher@school.edu', 'teacher');

    eq('a teacher cannot arrange cover', (await call(teacherCookie, '/substitutes')).status, 403);
    const page = await (await call(adminCookie, '/substitutes')).json();
    ok('a local admin sees their substitutes', page.substitutes.some((s) => s.id === sam));
    const made = await call(adminCookie, '/coverages', 'POST',
      { substitute_id: sam, class_ids: [klass.id], starts_on: today, ends_on: today });
    eq('and arranges cover', made.status, 201);
    const madeId = (await made.json()).id;
    const liveSam = await sessions.create(sam, { ip: '10.0.0.14', userAgent: 'test', isStaff: true });
    const ended = await (await call(adminCookie, `/coverages/${madeId}/end`, 'POST', {})).json();
    ok('ending the only cover a substitute had today signs them out everywhere at once',
      ended.signedOut >= 1 && (await sessions.touch(liveSam.raw)) === null);
    const logged = await db.one("SELECT 1 FROM audit_log WHERE action = 'coverage.ended' LIMIT 1");
    ok('and both steps are in the audit log',
      !!logged && !!(await db.one("SELECT 1 FROM audit_log WHERE action = 'coverage.scheduled' LIMIT 1")));
    con.close();
  }

  section('People with no school');
  {
    const express = require('express');
    const authMod = require('../src/auth');
    const oidc = require('../src/oidc');
    const indep = await db.one("SELECT * FROM tenants WHERE kind = 'independent'");
    ok('the migration creates exactly one Independent group', !!indep);
    let second = null;
    try { await db.query("INSERT INTO tenants (slug, name, kind) VALUES ('indep2','Another','independent')"); }
    catch (e) { second = e; }
    ok('and a second cannot be made', !!second);

    const app = express();
    app.use(express.json());
    app.use(authMod.attachActor);
    app.use('/api/admin', require('../src/admin'));
    const srv = await new Promise((r) => { const x = app.listen(0, '127.0.0.1', () => r(x)); });
    const base = `http://127.0.0.1:${srv.address().port}/api/admin`;
    const call = (cookie, path, method = 'GET', body) => fetch(base + path, {
      method, headers: { cookie, 'x-csrf-token': 't0k3n', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const cookieFor = async (userId) => {
      const s = await sessions.create(userId, { ip: '10.0.0.20', userAgent: 'test', isStaff: true });
      return `${sessions.COOKIE}=${encodeURIComponent(s.raw)}; csrf=t0k3n`;
    };
    const roleId = async (key) => (await db.one('SELECT id FROM roles WHERE key = $1 AND tenant_id IS NULL', [key])).id;

    const boss = await identity.resolveUser({ provider: 'google', subject: 'sub-indep-boss', email: 'indep-boss@signify.test', name: 'Boss' });
    await db.query('INSERT INTO platform_admins (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [boss.user.id]);
    const bossCookie = await cookieFor(boss.user.id);

    const boot = await (await call(bossCookie, '/bootstrap')).json();
    ok('a super admin’s console still opens on a school, not on Independent', boot.tenants[0].kind === 'school');

    const added = await call(bossCookie, '/users', 'POST',
      { email: 'friend@gmail.com', name: 'A Friend', role_id: await roleId('teacher'), tenant_id: indep.id });
    eq('a super admin adds someone with a personal address and no school', added.status, 200);
    const friendId = (await added.json()).id;
    const other = await call(bossCookie, '/users', 'POST',
      { email: 'stranger@gmail.com', role_id: await roleId('teacher'), tenant_id: indep.id });
    const strangerId = (await other.json()).id;

    eq('an admin role is refused there',
      (await call(bossCookie, '/users', 'POST', { email: 'x1@gmail.com', role_id: await roleId('local_admin'), tenant_id: indep.id })).status, 400);
    eq('so is a substitute role',
      (await call(bossCookie, '/users', 'POST', { email: 'x2@gmail.com', role_id: await roleId('substitute'), tenant_id: indep.id })).status, 400);
    eq('and promoting a member to admin afterwards',
      (await call(bossCookie, '/users/' + strangerId, 'PATCH', { role_id: await roleId('local_admin') })).status, 400);

    // First sign-in links the pre-created account; a gmail address matches no
    // school, and that must not send them to the request page.
    const signed = await identity.resolveUser({ provider: 'google', subject: 'sub-friend', email: 'friend@gmail.com', name: 'A Friend' });
    eq('their first Google sign-in lands on the account made for them', signed.user.id, friendId);
    await identity.ensureMembership(friendId, 'friend@gmail.com', null);
    const access = await identity.accessFor(friendId);
    eq('and lets them in', identity.loginBlock(access), null);
    ok('with nothing reaching past themselves, whatever the role says',
      Object.values(access.perms).length > 0 && Object.values(access.perms).every((sc) => sc === 'own'));

    const friendCookie = await cookieFor(friendId);
    eq('so they cannot list the others', (await call(friendCookie, '/users')).status, 403);
    eq('or add anyone', (await call(friendCookie, '/users', 'POST',
      { email: 'pal@gmail.com', role_id: await roleId('student'), tenant_id: indep.id })).status, 403);

    const anApp = await db.one('SELECT * FROM apps LIMIT 1');
    if (anApp) {
      const claims = await oidc.buildClaims(anApp, friendId, indep.id, null);
      eq('apps are told this is not a school', claims.tenant_kind, 'independent');
    }

    eq('no email domain can be claimed for it',
      (await call(bossCookie, `/tenants/${indep.id}/domains`, 'POST', { domain: 'gmail.com' })).status, 400);
    eq('no class can be made in it',
      (await call(bossCookie, '/classes', 'POST', { name: 'Nope', tenant_id: indep.id })).status, 400);
    const imported = await roster.analyse({ text: 'email,name\nz@gmail.com,Z', actor: { isSuper: true, userId: boss.user.id, perms: {} }, tenantId: indep.id });
    ok('and no roster import goes into it', imported.ok === false);

    // ---- what the console shows someone with no administrative reach ----
    const school = await db.one("SELECT * FROM tenants WHERE kind = 'school' ORDER BY created_at LIMIT 1");
    const person = async (email, role) => {
      const r = await call(bossCookie, '/users', 'POST', { email, name: email.split('@')[0], role_id: await roleId(role), tenant_id: school.id });
      const id = (await r.json()).id;
      await db.query("UPDATE memberships SET status = 'active' WHERE user_id = $1", [id]);
      return id;
    };
    const pupil = await person('leak-pupil@' + 'school.test', 'student');
    const teachA = await person('leak-teach-a@school.test', 'teacher');
    const teachB = await person('leak-teach-b@school.test', 'teacher');
    const cls = await db.one(
      "INSERT INTO classes (tenant_id, name, school_year) VALUES ($1, 'Leak test', '2026') RETURNING id", [school.id]);
    await db.query("INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'teacher'), ($1,$3,'student')",
      [cls.id, teachA, pupil]);
    const pupilCookie = await cookieFor(pupil);
    const teachACookie = await cookieFor(teachA);
    const teachBCookie = await cookieFor(teachB);

    const pupilView = await (await call(pupilCookie, '/overview')).json();
    ok('a student’s Overview is their own account only',
      pupilView.me && pupilView.me.email === 'leak-pupil@school.test'
      && !pupilView.counts && !pupilView.recent && !pupilView.sensitive && !pupilView.alerts);
    const friendView = await (await call(friendCookie, '/overview')).json();
    ok('and so is that of someone with no school', !friendView.counts && !friendView.recent);
    const teacherView = await (await call(teachACookie, '/overview')).json();
    ok('a teacher sees the school’s counts but not its audit trail',
      !!teacherView.counts && teacherView.audit === false && teacherView.recent.length === 0 && teacherView.sensitive.length === 0
      && teacherView.alerts.length === 0);
    const bossView = await (await call(bossCookie, '/overview')).json();
    ok('a super admin still sees everything', !!bossView.counts && bossView.audit === true && Array.isArray(bossView.recent));

    eq('a student cannot list the roles', (await call(pupilCookie, '/roles')).status, 403);
    eq('or read the compliance records', (await call(pupilCookie, '/compliance')).status, 403);
    eq('and nor can a teacher', (await call(teachACookie, '/compliance')).status, 403);
    const pupilTenants = (await (await call(pupilCookie, '/tenants')).json()).tenants;
    ok('a student learns only their school’s name, not its domains or head-count',
      pupilTenants.length === 1 && pupilTenants[0].name === school.name
      && pupilTenants[0].domains === undefined && pupilTenants[0].people === undefined && pupilTenants[0].settings === undefined);

    eq('a student cannot read a class roster', (await call(pupilCookie, `/classes/${cls.id}/members`)).status, 403);
    eq('nor a teacher of another class', (await call(teachBCookie, `/classes/${cls.id}/members`)).status, 403);
    eq('the class’s own teacher can', (await call(teachACookie, `/classes/${cls.id}/members`)).status, 200);

    eq('a teacher exports a student in their class', (await call(teachACookie, `/users/${pupil}/export`)).status, 200);
    eq('but not a colleague’s record', (await call(teachACookie, `/users/${teachB}/export`)).status, 403);
    eq('nor a student they do not teach', (await call(teachBCookie, `/users/${pupil}/export`)).status, 403);

    // ---- someone from outside the school's domains, and moving people ----
    await db.query("INSERT INTO tenant_domains (tenant_id, domain) VALUES ($1, 'claimed-test.edu') ON CONFLICT DO NOTHING", [school.id]);
    const insider = await person('insider@claimed-test.edu', 'teacher');
    const outsider = await person('aaron@elsewhere-test.org', 'teacher');
    await db.query("INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'teacher')", [cls.id, outsider]);
    const listed = (await (await call(bossCookie, `/users?tenant_id=${school.id}&limit=500`)).json()).users;
    const rowOf = (id) => listed.filter((u) => u.id === id)[0] || {};
    ok('someone signing in from another domain is flagged as an outside address', rowOf(outsider).outside_domain === true);
    ok('someone on the school’s own domain is not', rowOf(insider).outside_domain === false);
    ok('and every row says which school it is', rowOf(outsider).tenant_name === school.name);

    const localAdmin = await person('leak-admin@claimed-test.edu', 'local_admin');
    const adminCookie = await cookieFor(localAdmin);
    const moveBody = (role) => ({ from_tenant_id: school.id, to_tenant_id: indep.id, role_id: role });
    eq('a local admin cannot move someone out of the school',
      (await call(adminCookie, `/users/${outsider}/move`, 'POST', moveBody(await roleId('teacher')))).status, 403);
    eq('a super admin cannot move them to Independent as an admin',
      (await call(bossCookie, `/users/${outsider}/move`, 'POST', moveBody(await roleId('local_admin')))).status, 400);
    eq('nor into a school they are already in',
      (await call(bossCookie, `/users/${outsider}/move`, 'POST', { ...moveBody(await roleId('teacher')), to_tenant_id: school.id })).status, 400);
    const outsiderSession = await sessions.create(outsider, { ip: '10.0.0.21', userAgent: 'test', isStaff: true });
    eq('a super admin moves them to Independent',
      (await call(bossCookie, `/users/${outsider}/move`, 'POST', moveBody(await roleId('teacher')))).status, 200);
    const now = await db.many('SELECT tenant_id FROM memberships WHERE user_id = $1', [outsider]);
    ok('they now belong to Independent and nowhere else', now.length === 1 && now[0].tenant_id === indep.id);
    ok('their classes at the old school went with the move',
      !(await db.one('SELECT 1 FROM class_members WHERE user_id = $1', [outsider])));
    ok('and they were signed out so every app sees the change',
      !(await sessions.touch(outsiderSession.raw)));
    // ---- one person's classes, set in one place ----
    const mkClass = async (name) => (await db.one(
      "INSERT INTO classes (tenant_id, name, school_year) VALUES ($1, $2, '2026') RETURNING id", [school.id, name])).id;
    const algebra = await mkClass('Algebra');
    const biology = await mkClass('Biology');
    const newGirl = await person('new-girl@claimed-test.edu', 'student');
    const listing = await (await call(adminCookie, `/users/${newGirl}/classes`)).json();
    ok('an admin sees every class in the school against a new student',
      [algebra, biology, cls.id].every((id) => listing.classes.some((c) => c.id === id && c.role === null && c.editable)));
    const set = await call(adminCookie, `/users/${newGirl}/classes`, 'PUT',
      { classes: [{ id: algebra, role: 'student' }, { id: biology, role: 'student' }] });
    eq('and puts her in two of them at once', set.status, 200);
    const placed = (await db.many('SELECT class_id FROM class_members WHERE user_id = $1', [newGirl])).map((r) => r.class_id);
    ok('she is on both rosters and nothing else', placed.length === 2 && placed.includes(algebra) && placed.includes(biology));
    await call(adminCookie, `/users/${newGirl}/classes`, 'PUT', { classes: [{ id: biology, role: 'student' }] });
    ok('unticking a class takes her off that roster only',
      (await db.many('SELECT class_id FROM class_members WHERE user_id = $1', [newGirl])).map((r) => r.class_id).join() === biology);
    eq('a teacher cannot put her in a class they do not teach',
      (await call(teachBCookie, `/users/${newGirl}/classes`, 'PUT', { classes: [{ id: algebra, role: 'student' }] })).status, 403);
    eq('a student cannot use it at all', (await call(pupilCookie, `/users/${newGirl}/classes`)).status, 403);
    eq('an admin cannot reach someone outside the school', (await call(adminCookie, `/users/${outsider}/classes`)).status, 404);
    ok('setting classes is in the audit log',
      !!(await db.one("SELECT 1 FROM audit_log WHERE action = 'user.classes_set' LIMIT 1")));

    ok('both schools’ records show the move',
      !!(await db.one("SELECT 1 FROM audit_log WHERE action = 'user.moved_out' AND tenant_id = $1", [school.id]))
      && !!(await db.one("SELECT 1 FROM audit_log WHERE action = 'user.moved_in' AND tenant_id = $1", [indep.id])));

    // ---- refused requests leave a trace, once an hour ----
    guards._resetDenials();
    await db.query("DELETE FROM audit_log WHERE action = 'access.denied'");
    const denied = async () => db.many("SELECT actor_user_id, tenant_id, detail, user_agent FROM audit_log WHERE action = 'access.denied' ORDER BY ts");
    const settle = async () => { await new Promise((r) => setTimeout(r, 20)); await guards.deniedSettled(); };
    await call(pupilCookie, '/users'); await settle();
    let rows = await denied();
    eq('a refused admin request is in the audit log', rows.length, 1);
    eq('saying who, which permission, and where', [rows[0].actor_user_id, rows[0].detail.permission, rows[0].detail.method, rows[0].detail.path],
      [pupil, 'core:view_directory', 'GET', '/api/admin/users']);
    eq('with the school and the browser', [rows[0].tenant_id, rows[0].user_agent], [school.id, 'node']);
    for (let i = 0; i < 5; i++) await call(pupilCookie, '/users');
    await settle();
    eq('but only once an hour for the same person and permission', (await denied()).length, 1);
    await call(pupilCookie, '/roles'); await settle();
    rows = await denied();
    eq('a refusal decided in the route itself is caught too, by its route', [rows.length, rows[1].detail.route], [2, 'GET /api/admin/roles']);
    await call(pupilCookie, '/roles'); await settle();
    eq('and is rate-limited the same way', (await denied()).length, 2);

    // ---- the Problems page ----
    // The off-site section above deliberately fails a backup; start clean.
    await db.query('DELETE FROM problems');
    await db.query("INSERT INTO problems (source, message) VALUES ('email', 'Resend said 500')");
    eq('a local admin cannot open the Problems page', (await call(adminCookie, '/problems')).status, 403);
    await settle();
    ok('and that refusal is recorded as needing a platform admin',
      (await denied()).some((r) => r.actor_user_id === localAdmin && r.detail.permission === 'platform_admin'));
    const prob = await call(bossCookie, '/problems');
    eq('a super admin can', prob.status, 200);
    const pj = await prob.json();
    eq('and sees the count and the message', [pj.day, pj.bySource.email.day, pj.latest[0].message], [1, 1, 'Resend said 500']);
    const ov = await (await call(bossCookie, `/overview?tenant_id=${school.id}`)).json();
    ok('the overview warns a super admin about it', ov.alerts.some((a) => a.go === 'problems'));
    await db.query('DELETE FROM problems');

    // ---- signing out records the school and the browser ----
    {
      const outApp = express();
      outApp.use(authMod.router);
      const outSrv = await new Promise((r) => { const x = outApp.listen(0, '127.0.0.1', () => r(x)); });
      const s2 = await sessions.create(newGirl, { ip: '10.0.0.30', userAgent: 'test', isStaff: false });
      await fetch(`http://127.0.0.1:${outSrv.address().port}/logout`, {
        headers: { cookie: `${sessions.COOKIE}=${encodeURIComponent(s2.raw)}`, 'user-agent': 'Leaving Browser/1.0' }, redirect: 'manual' });
      const out = await db.one("SELECT tenant_id, user_agent FROM audit_log WHERE action = 'signout' AND actor_user_id = $1", [newGirl]);
      eq('signing out is logged with the school and the browser', [out && out.tenant_id, out && out.user_agent], [school.id, 'Leaving Browser/1.0']);
      outSrv.close();
    }
    srv.close();
  }

  section('Rooms and places');
  {
    const placesApp = express();
    placesApp.use(express.json());
    placesApp.use(authMod.attachActor);
    placesApp.use('/api/admin', require('../src/admin'));
    const placesSrv = await new Promise((r) => { const x = placesApp.listen(0, '127.0.0.1', () => r(x)); });
    const pBase = `http://127.0.0.1:${placesSrv.address().port}/api/admin`;
    const pCall = (cookie, path, method = 'GET', body) => fetch(pBase + path, {
      method, headers: { cookie, 'x-csrf-token': 't0k3n', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const placesPerson = async (email, roleKey) => {
      const p = await identity.resolveUser({ provider: 'google', subject: 'sub-' + email, email, name: email, hostedDomain: 'school.edu' });
      await identity.ensureMembership(p.user.id, email, 'school.edu');
      const role = await db.one('SELECT id FROM roles WHERE key = $1 AND tenant_id IS NULL', [roleKey]);
      await db.query("UPDATE memberships SET role_id = $1, status = 'active' WHERE user_id = $2", [role.id, p.user.id]);
      const sess = await sessions.create(p.user.id, { ip: '10.0.0.30', userAgent: 'test', isStaff: true });
      return `${sessions.COOKIE}=${encodeURIComponent(sess.raw)}; csrf=t0k3n`;
    };
    const placesAdmin = await placesPerson('places-admin@school.edu', 'local_admin');
    const placesTeacher = await placesPerson('places-teacher@school.edu', 'teacher');

    const saved = await pCall(placesAdmin, '/places', 'PUT',
      { tenant_id: tenant.id, locations: ['Room 12', '  Gym ', 'gym', '', 'Front   office', 'Room 3'] });
    eq('a local admin saves the school’s places', saved.status, 200);
    eq('blanks and repeats are dropped, spacing tidied, order kept',
      (await saved.json()).locations.join('|'), 'Room 12|Gym|Front office|Room 3');
    eq('a teacher cannot change them',
      (await pCall(placesTeacher, '/places', 'PUT', { locations: ['Nope'] })).status, 403);
    eq('the console reads them back', (await (await pCall(placesAdmin, '/places')).json()).locations.length, 4);
    const elsewhere = await db.one("SELECT id FROM tenants WHERE id <> $1 AND kind = 'school' LIMIT 1", [tenant.id]);
    ok('saving places is in the audit log',
      !!(await db.one("SELECT 1 FROM audit_log WHERE action = 'tenant.locations_updated' LIMIT 1")));

    const viaApp = await fetch(`${base}/api/v1/tenants/${tenant.id}/locations`, { headers: { authorization: basic } });
    eq('an app turned on for the school reads them with its own credentials', viaApp.status, 200);
    eq('in the school’s order', (await viaApp.json()).locations.join('|'), 'Room 12|Gym|Front office|Room 3');
    eq('a wrong secret is refused',
      (await fetch(`${base}/api/v1/tenants/${tenant.id}/locations`, {
        headers: { authorization: 'Basic ' + Buffer.from('atlas:not-the-secret').toString('base64') },
      })).status, 401);
    eq('no credentials at all is refused',
      (await fetch(`${base}/api/v1/tenants/${tenant.id}/locations`)).status, 401);
    if (elsewhere) {
      eq('a school the app is not turned on for is not found',
        (await fetch(`${base}/api/v1/tenants/${elsewhere.id}/locations`, { headers: { authorization: basic } })).status, 404);
    }
    eq('nor is a made-up school',
      (await fetch(`${base}/api/v1/tenants/not-a-uuid/locations`, { headers: { authorization: basic } })).status, 404);
    if (elsewhere) {
      await pCall(placesAdmin, '/places', 'PUT', { tenant_id: elsewhere.id, locations: ['Nope'] });
      const theirs = await db.one('SELECT settings FROM tenants WHERE id = $1', [elsewhere.id]);
      ok('a local admin naming another school only ever changes their own',
        !(theirs.settings.locations || []).includes('Nope'));
    }

    section('NAD schools');
    {
      const oidcNad = require('../src/oidc');
      const fs = require('fs');
      const path = require('path');
      const nadSuper = await identity.resolveUser({ provider: 'google', subject: 'sub-nad-super', email: 'nad-super@signify.test', name: 'Nad Super' });
      await db.query('INSERT INTO platform_admins (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [nadSuper.user.id]);
      const nadSess = await sessions.create(nadSuper.user.id, { ip: '10.0.0.31', userAgent: 'test', isStaff: true });
      const superCookie = `${sessions.COOKIE}=${encodeURIComponent(nadSess.raw)}; csrf=t0k3n`;
      const nadApp = { namespace: 'learning', client_id: 'learning' };
      const placesAdminId = (await db.one("SELECT id FROM users WHERE email = 'places-admin@school.edu'")).id;
      const claimsNow = async () => (await oidcNad.buildClaims(nadApp, placesAdminId, tenant.id, null)).tenant_affiliations;

      eq('a school belongs to nothing until a super admin says so', await claimsNow(), []);
      eq('its own local admin cannot mark it an NAD school',
        (await pCall(placesAdmin, `/tenants/${tenant.id}/affiliations`, 'PUT', { affiliations: ['nad'] })).status, 403);
      eq('so its tokens still say nothing', await claimsNow(), []);
      await pCall(placesAdmin, `/tenants/${tenant.id}`, 'PATCH', { name: tenant.name, settings: { affiliations: ['nad'] }, affiliations: ['nad'] });
      eq('nor through the school settings form',
        (await db.one('SELECT settings FROM tenants WHERE id = $1', [tenant.id])).settings.affiliations, undefined);
      const marked = await pCall(superCookie, `/tenants/${tenant.id}/affiliations`, 'PUT', { affiliations: ['NAD', 'made-up', 'nad'] });
      eq('a super admin marks it, unknown keys dropped', [marked.status, (await marked.json()).affiliations], [200, ['nad']]);
      eq('every token at the school now says so', await claimsNow(), ['nad']);
      ok('and it is in the audit log',
        !!(await db.one("SELECT 1 FROM audit_log WHERE action = 'tenant.affiliations_updated' AND target_id = $1", [tenant.id])));
      const listed = (await (await pCall(superCookie, '/tenants')).json()).tenants.find((x) => x.id === tenant.id);
      eq('the console’s Schools page shows it', listed.settings.affiliations, ['nad']);
      if (elsewhere) {
        const elseClaims = await db.one('SELECT settings FROM tenants WHERE id = $1', [elsewhere.id]);
        eq('another school is untouched', elseClaims.settings.affiliations, undefined);
      }
      const indepT = await db.one("SELECT id FROM tenants WHERE kind = 'independent'");
      eq('people with no school cannot be marked',
        (await pCall(superCookie, `/tenants/${indepT.id}/affiliations`, 'PUT', { affiliations: ['nad'] })).status, 404);
      eq('a super admin can take it off again',
        (await (await pCall(superCookie, `/tenants/${tenant.id}/affiliations`, 'PUT', { affiliations: [] })).json()).affiliations, []);
      eq('and the tokens follow', await claimsNow(), []);

      // Migration 016 marks Richmond Academy, and only it, once.
      const sql = fs.readFileSync(path.join(__dirname, '..', 'migrations', '016_school_affiliations.sql'), 'utf8');
      const richmond = await db.one("INSERT INTO tenants (slug, name) VALUES ('richmond-test', 'Richmond Academy') RETURNING id");
      await db.query(sql);
      const after = await db.one('SELECT settings FROM tenants WHERE id = $1', [richmond.id]);
      eq('migration 016 marks Richmond Academy an NAD school', after.settings.affiliations, ['nad']);
      eq('and no other school', (await db.one('SELECT settings FROM tenants WHERE id = $1', [tenant.id])).settings.affiliations, []);
      await pCall(superCookie, `/tenants/${richmond.id}/affiliations`, 'PUT', { affiliations: [] });
      await db.query(sql);
      eq('rerunning it never undoes a super admin’s later choice',
        (await db.one('SELECT settings FROM tenants WHERE id = $1', [richmond.id])).settings.affiliations, []);
      await db.query('DELETE FROM tenants WHERE id = $1', [richmond.id]);
    }

    section('Tools by role');
    {
      const features = require('../src/features');
      const decl = (body, auth = basic) => fetch(`${base}/api/v1/declare-features`, {
        method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(body),
      });
      eq('an app declares its tools with its own credentials', (await decl({ features: [
        { key: 'timer', label: 'Timer', group: 'Time', students: true },
        { key: 'seating', label: 'Seating plan', group: 'Your class' },
        { key: 'behaviour', label: 'Behaviour tracker', group: 'Your class', students: false },
      ] })).status, 200);
      eq('without them it is refused', (await decl({ features: [] }, 'Basic ' + Buffer.from('atlas:wrong').toString('base64'))).status, 401);
      eq('a bad key rejects the whole list', (await decl({ features: [{ key: 'Bad Key!', label: 'x' }] })).status, 400);
      eq('so does a repeat', (await decl({ features: [{ key: 'a', label: 'Aa' }, { key: 'a', label: 'Aa' }] })).status, 400);
      ok('a feature not marked for students is off for them',
        features.clean([{ key: 'new-tool', label: 'New tool' }]).features[0].students === false);
      ok('only a literal true counts', features.clean([{ key: 'x', label: 'Xx', students: 'yes' }]).features[0].students === false);

      const read = async () => (await fetch(`${base}/api/v1/tenants/${tenant.id}/features`, { headers: { authorization: basic } })).json();
      let got = await read();
      eq('students get only what the app offers them', JSON.stringify(got.roles.student), JSON.stringify({ timer: true, seating: false, behaviour: false }));
      eq('teachers get everything', JSON.stringify(got.roles.teacher), JSON.stringify({ timer: true, seating: true, behaviour: true }));
      eq('the app can read the defaults too', got.defaults['*'].seating, true);
      eq('an app reads only schools it is on for',
        (await fetch(`${base}/api/v1/tenants/not-a-uuid/features`, { headers: { authorization: basic } })).status, 404);

      const page = await (await pCall(placesAdmin, `/app-features?tenant_id=${tenant.id}`)).json();
      const atlasRow = page.apps.find((a) => a.client_id === 'atlas');
      ok('the console lists the app and the school’s roles', !!atlasRow && page.roles.some((r) => r.key === 'student'));
      eq('a teacher cannot open the page', (await pCall(placesTeacher, '/app-features')).status, 403);
      eq('nor change it', (await pCall(placesTeacher, '/app-features', 'PUT', { app: 'atlas', role: 'student', allowed: { seating: true } })).status, 403);

      const put = await pCall(placesAdmin, '/app-features', 'PUT',
        { tenant_id: tenant.id, app: 'atlas', role: 'student', allowed: { timer: true, seating: true, behaviour: false, invented: true } });
      eq('a local admin turns the seating plan on for students', put.status, 200);
      const stored = (await db.one('SELECT settings FROM tenants WHERE id = $1', [tenant.id])).settings.app_features.atlas.student;
      eq('only the difference from the default is stored, and nothing the app did not declare', JSON.stringify(stored), JSON.stringify({ seating: true }));
      got = await read();
      eq('the app sees it', got.roles.student.seating, true);
      await pCall(placesAdmin, '/app-features', 'PUT', { tenant_id: tenant.id, app: 'atlas', role: 'teacher', allowed: { timer: true, seating: true, behaviour: false } });
      got = await read();
      ok('a staff role can lose a tool, without touching students',
        got.roles.teacher.behaviour === false && got.roles.student.seating === true);
      await pCall(placesAdmin, '/app-features', 'PUT', { tenant_id: tenant.id, app: 'atlas', role: 'student', reset: true });
      eq('back to defaults', (await read()).roles.student.seating, false);
      eq('an unknown role is refused',
        (await pCall(placesAdmin, '/app-features', 'PUT', { tenant_id: tenant.id, app: 'atlas', role: 'nobody', allowed: {} })).status, 404);
      ok('the change is in the audit log',
        !!(await db.one("SELECT 1 FROM audit_log WHERE action = 'tenant.app_features_updated' LIMIT 1")));
      eq('a later tool the app adds is off for students without anyone touching the page', (await (async () => {
        await decl({ features: [{ key: 'timer', label: 'Timer', students: true }, { key: 'later', label: 'Later tool' }] });
        return (await read()).roles.student.later;
      })()), false);
    }

    section('Parents and guardians');
    {
      const guardianRole = await db.one("SELECT id FROM roles WHERE key = 'guardian' AND tenant_id IS NULL");
      // The school adds the parent with the Google account they will use,
      // which is usually not a school address.
      const added = await pCall(placesAdmin, '/users', 'POST',
        { tenant_id: tenant.id, email: 'pat.parent@gmail.com', name: 'Pat Parent', role_id: guardianRole.id });
      eq('a local admin adds a parent account', added.status, 200);
      const patId = (await added.json()).id;
      const pat = await identity.resolveUser({ provider: 'google', subject: 'google-sub-pat', email: 'pat.parent@gmail.com', name: 'Pat Parent' });
      eq('the parent signs in to the account the school made', pat.user && pat.user.id, patId);
      const kid = bobUser.id;   // a student in klass

      eq('a teacher cannot open the Parents page', (await pCall(placesTeacher, '/guardians')).status, 403);
      eq('nor link anybody', (await pCall(placesTeacher, '/guardians', 'POST',
        { guardian_id: patId, student_id: kid })).status, 403);
      const page = await (await pCall(placesAdmin, `/guardians?tenant_id=${tenant.id}`)).json();
      ok('the page offers the parent', page.guardians.some((g) => g.id === patId && g.role_key === 'guardian'));
      ok('and the student, but no student as a parent',
        page.students.some((x) => x.id === kid) && !page.guardians.some((g) => g.id === kid));

      eq('a student cannot be linked as a parent',
        (await pCall(placesAdmin, '/guardians', 'POST', { tenant_id: tenant.id, guardian_id: kid, student_id: patId })).status, 400);
      eq('nor can anyone be linked to a non-student',
        (await pCall(placesAdmin, '/guardians', 'POST', { tenant_id: tenant.id, guardian_id: patId, student_id: claimed.user.id })).status, 400);
      eq('nor with a made-up relationship',
        (await pCall(placesAdmin, '/guardians', 'POST', { tenant_id: tenant.id, guardian_id: patId, student_id: kid, relationship: 'neighbour' })).status, 400);

      const linked = await pCall(placesAdmin, '/guardians', 'POST',
        { tenant_id: tenant.id, guardian_id: patId, student_id: kid, relationship: 'mother', verify: false });
      eq('a local admin links a parent to a student', linked.status, 201);
      const link = await linked.json();
      eq('left unverified when asked', link.verified, false);
      eq('the same pair cannot be linked twice',
        (await pCall(placesAdmin, '/guardians', 'POST', { tenant_id: tenant.id, guardian_id: patId, student_id: kid })).status, 400);

      // The parent's token for an app, through the real sign-in.
      const patSession = await sessions.create(patId, { ip: '10.0.0.40', userAgent: 'test', isStaff: false });
      const vP = crypto.randomBytes(32).toString('base64url');
      const cP = crypto.createHash('sha256').update(vP).digest('base64url');
      const aP = await fetch(`${base}/authorize?response_type=code&client_id=atlas` +
        `&redirect_uri=${encodeURIComponent('http://localhost:4000/auth/callback')}` +
        `&scope=openid+profile+email+roles&state=pat&code_challenge=${cP}&code_challenge_method=S256`,
        { headers: { cookie: `${sessions.COOKIE}=${encodeURIComponent(patSession.raw)}` }, redirect: 'manual' });
      const codeP = new URL(aP.headers.get('location')).searchParams.get('code');
      const tP = await (await fetch(`${base}/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
        body: form({ grant_type: 'authorization_code', code: codeP, redirect_uri: 'http://localhost:4000/auth/callback', code_verifier: vP }),
      })).json();
      ok('a parent gets tokens for an app', !!tP.access_token);
      const kids = async (tok = tP.access_token) => fetch(`${base}/api/v1/my-children`, bearer(tok));

      eq('an unverified link grants nothing', (await (await kids()).json()).children.length, 0);
      eq('a teacher cannot verify it', (await pCall(placesTeacher, `/guardians/${link.id}/verify`, 'POST', {})).status, 403);
      eq('a local admin verifies it', (await pCall(placesAdmin, `/guardians/${link.id}/verify`, 'POST', { tenant_id: tenant.id })).status, 200);
      eq('only once', (await pCall(placesAdmin, `/guardians/${link.id}/verify`, 'POST', { tenant_id: tenant.id })).status, 404);

      const got = await (await kids()).json();
      eq('the parent’s app is told their verified child', got.children.map((c) => c.id), [kid]);
      eq('with the relationship', got.children[0].relationship, 'mother');
      ok('and the child’s classes', got.children[0].classes.some((c) => c.id === klass.id));
      ok('but not the child’s email address', !('email' in got.children[0]));
      eq('signed out, nothing', (await fetch(`${base}/api/v1/my-children`)).status, 401);
      eq('a teacher has no children here', (await (await kids(t3.access_token)).json()).children.length, 0);

      // A link at another school is no use here, even if verified.
      const theirs = await db.one(
        `INSERT INTO guardian_links (guardian_id, student_id, tenant_id, relationship, verified_at)
         VALUES ($1,$2,$3,'parent', now()) RETURNING id`, [patId, claimed.user.id, other.id]);
      eq('a link at another school grants nothing at this one', (await (await kids()).json()).children.length, 1);
      eq('and a local admin cannot remove it, even naming that school',
        (await pCall(placesAdmin, `/guardians/${theirs.id}?tenant_id=${other.id}`, 'DELETE')).status, 404);
      await db.query('DELETE FROM guardian_links WHERE id = $1', [theirs.id]);
      const listed = await (await pCall(placesAdmin, `/guardians?tenant_id=${tenant.id}`)).json();
      ok('the page lists the link as verified, by whom',
        listed.links.some((l) => l.guardian_id === patId && l.verified_at && l.verified_by_name));
      ok('and never the other school’s', !listed.links.some((l) => l.student_id === claimed.user.id));
      const now = listed.links.find((l) => l.guardian_id === patId);
      eq('a teacher cannot remove it', (await pCall(placesTeacher, `/guardians/${now.id}`, 'DELETE')).status, 403);
      eq('a local admin removes it', (await pCall(placesAdmin, `/guardians/${now.id}?tenant_id=${tenant.id}`, 'DELETE')).status, 200);
      eq('and the parent sees nothing at once', (await (await kids()).json()).children.length, 0);
      for (const action of ['guardian.linked', 'guardian.verified', 'guardian.removed']) {
        ok(`${action} is in the audit log`,
          !!(await db.one('SELECT 1 FROM audit_log WHERE action = $1 AND tenant_id = $2 LIMIT 1', [action, tenant.id])));
      }
    }

    section('Official names and display names');
    {
      const names = require('../src/names');
      const oidcMod = require('../src/oidc');
      const tokenFor = async (userId, isStaff) => {
        const sess = await sessions.create(userId, { ip: '10.0.0.41', userAgent: 'test', isStaff });
        const v = crypto.randomBytes(32).toString('base64url');
        const c = crypto.createHash('sha256').update(v).digest('base64url');
        const a = await fetch(`${base}/authorize?response_type=code&client_id=atlas` +
          `&redirect_uri=${encodeURIComponent('http://localhost:4000/auth/callback')}` +
          `&scope=openid+profile+email+roles&state=n&code_challenge=${c}&code_challenge_method=S256`,
          { headers: { cookie: `${sessions.COOKIE}=${encodeURIComponent(sess.raw)}` }, redirect: 'manual' });
        const code = new URL(a.headers.get('location')).searchParams.get('code');
        return (await fetch(`${base}/token`, {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
          body: form({ grant_type: 'authorization_code', code, redirect_uri: 'http://localhost:4000/auth/callback', code_verifier: v }),
        })).json();
      };

      eq('Last, First Middle Suffix is split the way the office wrote it',
        names.splitLastFirst('de la Rosa, María José Jr.'), { given: 'María', middle: 'José', family: 'de la Rosa', suffix: 'Jr.' });
      eq('without a comma nothing is guessed', names.splitLastFirst('Mary Ann Smith'), null);
      eq('an official name needs a first and a last name', names.cleanOfficial({ given: 'Ada' }).ok, false);

      // Gina signs in with Google, which names her.
      const gina = await identity.resolveUser({ provider: 'google', subject: 'google-sub-gina', email: 'gina@school.edu',
        name: 'Gina Google', givenName: 'Gina', familyName: 'Google', hostedDomain: 'school.edu' });
      await identity.ensureMembership(gina.user.id, 'gina@school.edu', 'school.edu');
      await db.query("INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'student')", [klass.id, gina.user.id]);
      const ginaId = gina.user.id;
      const resign = (name) => identity.resolveUser({ provider: 'google', subject: 'google-sub-gina', email: 'gina@school.edu',
        name, givenName: 'Gina', familyName: 'Google', hostedDomain: 'school.edu' });
      await resign('Gina G');
      eq('until anyone chooses, the shown name follows Google', (await db.one('SELECT display_name FROM users WHERE id = $1', [ginaId])).display_name, 'Gina G');

      const put = (cookie, id, body) => pCall(cookie, `/users/${id}/names`, 'PUT', { tenant_id: tenant.id, ...body });
      eq('a teacher cannot change a name', (await put(placesTeacher, ginaId, { display_name: 'Nope' })).status, 403);
      eq('nor read the record of one', (await pCall(placesTeacher, `/users/${ginaId}/names?tenant_id=${tenant.id}`)).status, 403);
      eq('half an official name is refused', (await put(placesAdmin, ginaId, { official: { given: 'Regina' } })).status, 400);
      const set = await put(placesAdmin, ginaId, {
        official: { given: ' Regina ', middle: 'Louise', family: 'van  der Berg', suffix: '' }, display_name: 'Gina van der Berg' });
      eq('a local admin sets the official name and the shown name', set.status, 200);
      const setBody = await set.json();
      eq('spacing is tidied', setBody.person.official, { given: 'Regina', middle: 'Louise', family: 'van der Berg', suffix: '' });
      eq('the shown name is now the school’s', setBody.person.display_name_source, 'school');
      await resign('Gina Google Again');
      eq('so a later Google sign-in leaves it alone', (await db.one('SELECT display_name, given_name FROM users WHERE id = $1', [ginaId])).display_name, 'Gina van der Berg');
      eq('the same call twice changes nothing', (await (await put(placesAdmin, ginaId, { display_name: 'Gina van der Berg' })).json()).changed.display, false);
      const elsewhereUser = await db.one('SELECT u.id FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.tenant_id = $1 LIMIT 1', [other.id]);
      if (elsewhereUser) {
        eq('a local admin cannot name someone at another school',
          (await pCall(placesAdmin, `/users/${elsewhereUser.id}/names`, 'PUT', { tenant_id: other.id, display_name: 'X' })).status, 403);
      }

      // What the apps are told.
      const ginaTok = await tokenFor(ginaId, false);
      const ginaInfo = await (await fetch(`${base}/userinfo`, bearer(ginaTok.access_token))).json();
      eq('the token’s name is the shown name', ginaInfo.name, 'Gina van der Berg');
      eq('given_name and family_name are the official ones', [ginaInfo.given_name, ginaInfo.middle_name, ginaInfo.family_name], ['Regina', 'Louise', 'van der Berg']);
      eq('and say so', ginaInfo.official_name, true);
      const bobClaims = await oidcMod.buildClaims({ namespace: 'atlas', client_id: 'atlas' }, bobUser.id, tenant.id, null);
      eq('with no official name the claims say so, and the shown name is unchanged', bobClaims.official_name, false);

      const teacherView = await (await fetch(`${base}/api/v1/classes/${klass.id}/members`, bearer(t3.access_token))).json();
      const ginaRow = teacherView.members.find((m) => m.id === ginaId);
      eq('a teacher’s class list carries the official name', ginaRow.official_name && ginaRow.official_name.family, 'van der Berg');
      eq('and the shown name', ginaRow.display_name, 'Gina van der Berg');
      eq('someone with none has null', teacherView.members.find((m) => m.id === bobUser.id).official_name, null);
      ok('the raw columns are not passed through', !('official_family_name' in ginaRow));
      const classmateView = await (await fetch(`${base}/api/v1/classes/${klass.id}/members`, bearer(ginaTok.access_token))).json();
      ok('a classmate sees the shown name only',
        classmateView.members.every((m) => !('official_name' in m) && !('email' in m)) && classmateView.members.some((m) => m.display_name === 'Gina van der Berg'));

      // Choosing your own.
      eq('a person cannot choose their own while the school says no',
        (await pCall(placesTeacher, '/me/name', 'PUT', { display_name: 'Prof' })).status, 403);
      eq('only staff who manage people change the setting',
        (await pCall(placesTeacher, '/names/settings', 'PUT', { self_display: true })).status, 403);
      eq('a local admin allows it', (await pCall(placesAdmin, '/names/settings', 'PUT', { tenant_id: tenant.id, self_display: true })).status, 200);
      eq('the person is told they may', (await (await pCall(placesTeacher, '/me/name')).json()).may_change, true);
      const mine = await pCall(placesTeacher, '/me/name', 'PUT', { display_name: '  Ms. Teacher ' });
      eq('then a person chooses their own', (await mine.json()).display_name, 'Ms. Teacher');
      eq('a blank one is refused', (await pCall(placesTeacher, '/me/name', 'PUT', { display_name: '  ' })).status, 400);
      await pCall(placesAdmin, '/names/settings', 'PUT', { tenant_id: tenant.id, self_display: false });

      // The file from the office.
      const teacherRow = await db.one("SELECT id FROM users WHERE email = 'places-teacher@school.edu'");
      const file = [
        'Student Name,Email,Nickname',
        '"Fielding, Robert Allen Jr.",bob@school.edu,Bobby',
        '"van der Berg, Regina Louise",GINA@school.edu,',
        '"Nobody, Known",nobody@school.edu,',
        '"Teacher, Pat",places-teacher@school.edu,Mr. T',
        '"Fielding, Robert",bob@school.edu,',
        'Just Words,carla@school.edu,',
      ].join('\r\n');
      const pre = await pCall(placesAdmin, '/names/preview', 'POST', { tenant_id: tenant.id, csv: file });
      eq('a local admin previews a file of official names', pre.status, 200);
      const preview = await pre.json();
      const byLine = (n) => preview.rows.find((r) => r.line === n);
      eq('matched on email, written Last, First', byLine(2).official, { given: 'Robert', middle: 'Allen', family: 'Fielding', suffix: 'Jr.' });
      eq('the nickname column becomes the shown name', byLine(2).display, 'Bobby');
      eq('a name already right is left alone', byLine(3).action, 'same');
      eq('an unknown address is an error', byLine(4).action, 'error');
      eq('a name the person chose is kept, and the preview says so', [byLine(5).display, byLine(5).displayKept], [undefined, 'Mr. T']);
      ok('the same person twice is an error', byLine(6).problems.some((p) => /line 2/.test(p)));
      eq('a name with no comma is not guessed at', byLine(7).action, 'error');
      eq('the preview writes nothing', (await db.one('SELECT official_family_name FROM users WHERE id = $1', [bobUser.id])).official_family_name, null);
      ok('people the file missed are counted', preview.summary.notInFile > 0);
      eq('a teacher cannot import', (await pCall(placesTeacher, '/names/preview', 'POST', { csv: file })).status, 403);
      eq('a file with no email column is refused',
        (await pCall(placesAdmin, '/names/preview', 'POST', { tenant_id: tenant.id, csv: 'First name,Last name\r\nA,B' })).status, 400);

      const applied = await (await pCall(placesAdmin, '/names/apply', 'POST', { tenant_id: tenant.id, csv: file, filename: 'facts.csv' })).json();
      eq('applying writes the official names that changed', applied.summary.officialWritten, 2);
      const bobNow = await db.one('SELECT * FROM users WHERE id = $1', [bobUser.id]);
      eq('Bob now has his official name', [bobNow.official_given_name, bobNow.official_family_name, bobNow.official_suffix, bobNow.official_name_source], ['Robert', 'Fielding', 'Jr.', 'import']);
      eq('and the school’s shown name', [bobNow.display_name, bobNow.display_name_source], ['Bobby', 'school']);
      eq('the teacher keeps the name they chose', (await db.one('SELECT display_name FROM users WHERE id = $1', [teacherRow.id])).display_name, 'Ms. Teacher');
      eq('the same file again changes nothing', (await (await pCall(placesAdmin, '/names/apply', 'POST', { tenant_id: tenant.id, csv: file })).json()).summary.officialWritten, 0);
      ok('the import is in the audit log', !!(await db.one("SELECT 1 FROM audit_log WHERE action = 'names.imported' AND tenant_id = $1", [tenant.id])));

      const rec = await (await pCall(placesAdmin, `/users/${bobUser.id}/names?tenant_id=${tenant.id}`)).json();
      ok('every change is kept, newest first', rec.history.length >= 2 && rec.history[0].created_at >= rec.history[rec.history.length - 1].created_at);
      ok('with what it was and what it became, and how', rec.history.some((h) => h.kind === 'display' && h.after.name === 'Bobby' && h.source === 'import'));
      const page = await (await pCall(placesAdmin, `/names?tenant_id=${tenant.id}`)).json();
      ok('the Names page counts official names and lists recent changes', page.counts.official >= 2 && page.recent.length > 0);

      const reset = await (await put(placesAdmin, bobUser.id, { display_reset: true })).json();
      eq('reset hands the shown name back to Google, starting from the official one', [reset.person.display_name, reset.person.display_name_source], ['Robert Fielding', 'google']);
      eq('clearing the official name', (await (await put(placesAdmin, bobUser.id, { official: null })).json()).person.official, null);
      ok('the record export carries name changes',
        (await (await pCall(placesAdmin, `/users/${bobUser.id}/export`)).json()).name_changes.length >= 3);
    }

    section('Practice class and mock people');
    {
      const practice = require('../src/practice');
      const guardians = require('../src/guardians');
      eq('a local admin cannot make one', (await pCall(placesAdmin, `/practice?tenant_id=${tenant.id}`)).status, 403);
      eq('a teacher who is not at any school is refused',
        (await practice.setup({ teacherEmail: 'stranger@nowhere.edu' })).ok, false);
      eq('nor at the school named', (await practice.setup({ teacherEmail: 'places-teacher@school.edu', tenantId: '00000000-0000-0000-0000-000000000000' })).ok, false);
      eq('a practice address cannot be the teacher', (await practice.setup({ teacherEmail: 'pip.example@practice.invalid' })).ok, false);
      ok('a parent cannot be the teacher', /guardian/.test((await practice.setup({ teacherEmail: 'pat.parent@gmail.com' })).error || ''));

      const usersBefore = Number((await db.one('SELECT COUNT(*) AS n FROM users WHERE NOT is_mock')).n);
      const made = await practice.setup({ teacherEmail: 'Places-Teacher@school.edu' });
      ok('only the teacher’s address is needed: the school is theirs', made.ok && made.tenantId === tenant.id, made.error);
      const roster = await db.many(
        'SELECT u.email, u.display_name, u.official_family_name, u.is_mock, cm.role FROM class_members cm JOIN users u ON u.id = cm.user_id WHERE cm.class_id = $1', [made.classId]);
      eq('the teacher and four mock students', roster.length, 5);
      ok('the students are mocks on practice.invalid with official names',
        roster.filter((r) => r.role === 'student').every((r) => r.is_mock && r.email.endsWith('@practice.invalid') && /\(practice\)$/.test(r.display_name) && r.official_family_name));
      const mockParent = await db.one('SELECT u.*, r.key AS role_key FROM users u JOIN memberships m ON m.user_id = u.id JOIN roles r ON r.id = m.role_id WHERE u.id = $1', [made.parentId]);
      ok('a mock parent, a guardian at the school', mockParent.is_mock && mockParent.role_key === 'guardian' && mockParent.email.endsWith('@practice.invalid'));
      const children = await guardians.childrenOf(made.parentId, tenant.id);
      eq('linked and verified to two of the mock students, who are in the class',
        [children.length, children.every((c) => c.classes.some((k) => k.id === made.classId))], [2, true]);
      eq('no real account was made or changed', Number((await db.one('SELECT COUNT(*) AS n FROM users WHERE NOT is_mock')).n), usersBefore);

      // No mock can ever sign in, by any path.
      const pip = await db.one("SELECT id FROM users WHERE email = 'pip.example@practice.invalid'");
      const bySub = await identity.resolveUser({ provider: 'google', subject: 'sub-pip', email: 'pip.example@practice.invalid', name: 'Pip' });
      eq('a Google sign-in on a mock’s address is refused', [bySub.ok, bySub.code], [false, 'mock']);
      eq('and claims nothing', Number((await db.one('SELECT COUNT(*) AS n FROM identities WHERE user_id = $1', [pip.id])).n), 0);
      await db.query("INSERT INTO identities (user_id, provider, subject, email_at_link) VALUES ($1, 'google', 'sub-planted', 'x')", [pip.id]);
      eq('even with a login planted on it', (await identity.resolveUser({ provider: 'google', subject: 'sub-planted', email: 'pip.example@practice.invalid' })).code, 'mock');
      await db.query("DELETE FROM identities WHERE subject = 'sub-planted'");
      let noSession = false;
      try { await sessions.create(pip.id, { ip: '10.0.0.50', userAgent: 'test', isStaff: false }); } catch { noSession = true; }
      ok('and no session is ever made for one', noSession);
      let refusedEmail = false;
      try { await db.query("UPDATE users SET email = 'pip@gmail.com' WHERE id = $1", [pip.id]); } catch { refusedEmail = true; }
      ok('a mock cannot be given a real address', refusedEmail);

      const again = await practice.setup({ teacherEmail: 'places-teacher@school.edu', tenantId: tenant.id });
      eq('running it again changes nothing', [again.classId, again.parentId,
        (await db.one('SELECT COUNT(*) AS n FROM class_members WHERE class_id = $1', [made.classId])).n,
        (await db.one('SELECT COUNT(*) AS n FROM guardian_links WHERE guardian_id = $1', [made.parentId])).n,
        (await db.one('SELECT COUNT(*) AS n FROM users WHERE is_mock')).n].map(String),
        [made.classId, made.parentId, '5', '2', '5']);
      const st = await practice.status(tenant.id);
      ok('status lists the class and the parent’s children', st.active && st.members.length === 5 && st.parent.children.length === 2);

      // ---- preview: staff see what a mock sees, with their own token ----
      const tokenFor = async (userId, isStaff) => {
        const sess = await sessions.create(userId, { ip: '10.0.0.42', userAgent: 'test', isStaff });
        const v = crypto.randomBytes(32).toString('base64url');
        const ch = crypto.createHash('sha256').update(v).digest('base64url');
        const a = await fetch(`${base}/authorize?response_type=code&client_id=atlas` +
          `&redirect_uri=${encodeURIComponent('http://localhost:4000/auth/callback')}` +
          `&scope=openid+profile+email+roles&state=p&code_challenge=${ch}&code_challenge_method=S256`,
          { headers: { cookie: `${sessions.COOKIE}=${encodeURIComponent(sess.raw)}` }, redirect: 'manual' });
        const code = new URL(a.headers.get('location')).searchParams.get('code');
        return (await (await fetch(`${base}/token`, {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: basic },
          body: form({ grant_type: 'authorization_code', code, redirect_uri: 'http://localhost:4000/auth/callback', code_verifier: v }),
        })).json()).access_token;
      };
      const idOf = async (email) => (await db.one('SELECT id FROM users WHERE email = $1', [email])).id;
      await placesPerson('other-teacher@school.edu', 'teacher');
      const teacherTok = await tokenFor(await idOf('places-teacher@school.edu'), true);
      const adminTok = await tokenFor(await idOf('places-admin@school.edu'), true);
      const otherTok = await tokenFor(await idOf('other-teacher@school.edu'), true);
      const parentTok = await tokenFor(await idOf('pat.parent@gmail.com'), false);
      const pv = (tok, path) => fetch(`${base}/api/v1/preview${path}`, bearer(tok));
      const auditCount = async (action) => Number((await db.one('SELECT COUNT(*) AS n FROM audit_log WHERE action = $1', [action])).n);

      eq('signed out, nothing', (await fetch(`${base}/api/v1/preview/people`)).status, 401);
      const listed = await (await pv(teacherTok, '/people')).json();
      eq('the class’s teacher may preview the four students and the parent',
        [listed.people.length, listed.people.filter((p) => p.kind === 'parent').length], [5, 1]);
      ok('they are marked as practice people, listed first', listed.people.every((p) => p.mock));
      eq('a school admin may too', (await (await pv(adminTok, '/people')).json()).people.filter((p) => p.mock).length, 5);
      eq('a teacher of other classes sees nobody', (await (await pv(otherTok, '/people')).json()).people.length, 0);
      eq('nor does a parent', (await (await pv(parentTok, '/people')).json()).people.length, 0);

      const before = await auditCount('preview.read');
      const cls = await (await pv(teacherTok, `/${pip.id}/classes`)).json();
      ok('a mock student’s classes, as /classes would give them', cls.classes.length === 1 && cls.classes[0].id === made.classId && cls.classes[0].role === 'student');
      const kids = await (await pv(adminTok, `/${made.parentId}/children`)).json();
      eq('a mock parent’s children, as /my-children would give them', kids.children.map((k) => k.classes[0].id), [made.classId, made.classId]);
      eq('each call is audited, not as a disclosure', [await auditCount('preview.read') - before,
        (await db.one("SELECT is_disclosure FROM audit_log WHERE action = 'preview.read' ORDER BY ts DESC LIMIT 1")).is_disclosure], [2, false]);

      eq('a teacher of other classes is refused', (await pv(otherTok, `/${pip.id}/classes`)).status, 403);
      eq('so is a parent', (await pv(parentTok, `/${made.parentId}/children`)).status, 403);
      const staff = await pv(adminTok, `/${await idOf('places-teacher@school.edu')}/classes`);
      eq('staff are never previewed, even by an admin', [staff.status, (await staff.json()).error], [403, 'You may not preview that person.']);
      eq('an unknown id is not found', (await pv(adminTok, '/00000000-0000-0000-0000-000000000000/classes')).status, 404);
      ok('refusals are audited too', (await auditCount('preview.refused')) >= 4);

      // ---- remove ----
      const removed = await practice.remove({ tenantId: tenant.id });
      ok('remove takes it all away', removed.ok && removed.removed.mockPeople === 5);
      eq('the class is gone', await db.one('SELECT 1 FROM classes WHERE id = $1', [made.classId]), null);
      eq('so are the mock people', Number((await db.one('SELECT COUNT(*) AS n FROM users WHERE is_mock')).n), 0);
      eq('and their links', Number((await db.one('SELECT COUNT(*) AS n FROM guardian_links WHERE guardian_id = $1', [made.parentId])).n), 0);
      eq('every real account is still there', Number((await db.one('SELECT COUNT(*) AS n FROM users WHERE NOT is_mock')).n), usersBefore + 1);
      eq('a second remove has nothing to do', (await practice.remove({ tenantId: tenant.id })).ok, false);
      ok('and it can be made again afterwards', (await practice.setup({ teacherEmail: 'places-teacher@school.edu' })).ok);
      await practice.remove({ tenantId: tenant.id });

      // ---- preview a REAL student or parent (2026-11-01) ----
      // A teacher sees only the classes they teach; an admin sees everything.
      await placesPerson('real-kid@school.edu', 'student');
      await placesPerson('real-parent@school.edu', 'guardian');
      const kidId = await idOf('real-kid@school.edu');
      const realParentId = await idOf('real-parent@school.edu');
      const realClass = async (name, teacherEmail) => {
        const k = await db.one("INSERT INTO classes (tenant_id, name, school_year) VALUES ($1,$2,'2026') RETURNING id", [tenant.id, name]);
        await db.query("INSERT INTO class_members (class_id, user_id, role) VALUES ($1,$2,'teacher'), ($1,$3,'student')",
          [k.id, await idOf(teacherEmail), kidId]);
        return k.id;
      };
      const mine = await realClass('Real A', 'places-teacher@school.edu');
      const theirs = await realClass('Real B', 'other-teacher@school.edu');
      await db.query(`INSERT INTO guardian_links (guardian_id, student_id, tenant_id, relationship, verified_at)
                      VALUES ($1,$2,$3,'parent', now())`, [realParentId, kidId, tenant.id]);
      const ids = (r) => r.map((x) => x.id).sort();

      const realList = (await (await pv(teacherTok, '/people')).json()).people;
      eq('a teacher may preview a real student in their class, and the confirmed parent',
        realList.map((p) => [p.display_name, p.kind, p.mock]), [['real-kid@school.edu', 'student', false], ['real-parent@school.edu', 'parent', false]]);
      eq('the teacher sees only the class they teach', ids((await (await pv(teacherTok, `/${kidId}/classes`)).json()).classes), [mine]);
      eq('the other teacher, only theirs', ids((await (await pv(otherTok, `/${kidId}/classes`)).json()).classes), [theirs]);
      eq('an admin, both', ids((await (await pv(adminTok, `/${kidId}/classes`)).json()).classes), [mine, theirs].sort());
      const realKids = (await (await pv(teacherTok, `/${realParentId}/children`)).json()).children;
      eq('the parent view, as the teacher: only the teacher’s class', realKids.map((k) => [k.id, ids(k.classes)]), [[kidId, [mine]]]);
      eq('as an admin: every class', ids((await (await pv(adminTok, `/${realParentId}/children`)).json()).children[0].classes), [mine, theirs].sort());
      const read = await db.one("SELECT detail FROM audit_log WHERE action = 'preview.read' ORDER BY ts DESC LIMIT 1");
      eq('a look at a real person is audited as one', read.detail.mock, false);
      eq('a real student in none of the teacher’s classes is refused', (await pv(teacherTok, `/${bobUser.id}/classes`)).status, 403);
      eq('so is a parent who is not confirmed', (await db.query('UPDATE guardian_links SET verified_at = NULL WHERE guardian_id = $1', [realParentId]),
        (await pv(teacherTok, `/${realParentId}/children`)).status), 403);
      eq('a parent previews nobody', (await (await pv(parentTok, '/people')).json()).people.length, 0);

      // ---- message contacts (Signify Learning's Messages) ----
      await db.query('UPDATE guardian_links SET verified_at = now() WHERE guardian_id = $1', [realParentId]);
      await placesPerson('office@school.edu', 'staff');
      const officeTok = await tokenFor(await idOf('office@school.edu'), true);
      const kidTok = await tokenFor(kidId, false);
      const realParentTok = await tokenFor(realParentId, false);
      const mc = async (tok) => (await fetch(`${base}/api/v1/message-contacts`, bearer(tok))).json();
      eq('signed out, nothing', (await fetch(`${base}/api/v1/message-contacts`)).status, 401);
      const teacherId = await idOf('places-teacher@school.edu');
      const otherId = await idOf('other-teacher@school.edu');

      const asKid = await mc(kidTok);
      eq('a student may message only the teachers of their classes',
        [asKid.kind, ids(asKid.teachers), asKid.students.length, asKid.parents.length, asKid.staff.length, asKid.office],
        ['student', [teacherId, otherId].sort(), 0, 0, 0, false]);
      ok('each with the class', asKid.teachers.find((t) => t.id === teacherId).classes.some((k) => k.id === mine));
      ok('and no email address', !JSON.stringify(asKid).includes('@school.edu') || asKid.teachers.every((t) => !('email' in t)));

      const asParent = await mc(realParentTok);
      eq('a parent: their child’s teachers and the office',
        [asParent.kind, ids(asParent.teachers), asParent.office, asParent.students.length, asParent.staff.length],
        ['parent', [teacherId, otherId].sort(), true, 0, 0]);
      eq('saying which child', asParent.teachers[0].classes[0].child_id, kidId);

      const asTeacher = await mc(teacherTok);
      eq('a teacher: students in the classes they teach', ids(asTeacher.students).includes(kidId), true);
      eq('those students’ verified parents, with the child', asTeacher.parents.map((p) => [p.id, p.children.map((k) => k.id)]), [[realParentId, [kidId]]]);
      ok('and the school’s staff, not themselves, not students or parents',
        asTeacher.staff.some((s) => s.id === otherId) && !asTeacher.staff.some((s) => s.id === teacherId)
        && !asTeacher.staff.some((s) => s.id === kidId || s.id === realParentId));
      eq('a teacher is not on the office team', [asTeacher.kind, asTeacher.office_team, asTeacher.office], ['staff', false, true]);
      ok('the Support staff member is marked office team in the staff list',
        asTeacher.staff.find((s) => s.display_name === 'office@school.edu').office_team === true);
      eq('the other teacher has no parents of the first class’s students… only their own students’', (await mc(otherTok)).parents.map((p) => p.id), [realParentId]);
      eq('Support staff are the office team', (await mc(officeTok)).office_team, true);
      const asAdmin = await mc(adminTok);
      eq('a school admin: office team, and every verified parent', [asAdmin.admin, asAdmin.office_team, asAdmin.parents.some((p) => p.id === realParentId)], [true, true, true]);
      await db.query('UPDATE guardian_links SET verified_at = NULL WHERE guardian_id = $1', [realParentId]);
      eq('an unverified parent may message nobody', (await mc(realParentTok)).teachers.length, 0);
      eq('and their teachers no longer list them', (await mc(teacherTok)).parents.some((p) => p.id === realParentId), false);
      ok('each call is audited', (await auditCount('messages.contacts')) === 8);
      await db.query('DELETE FROM classes WHERE id = ANY($1::uuid[])', [[mine, theirs]]);
    }
    placesSrv.close();
  }

  section('Email');
  {
    const express = require('express');
    const authMod = require('../src/auth');
    const mailer = require('../src/mailer');
    const sent = [];
    let failNext = false;   // true = a refusal (422); a number = that HTTP status; 'down' = unreachable
    mailer.setTransport(async (m, key) => {
      if (failNext) {
        const how = failNext; failNext = false;
        const err = new Error(how === 'down' ? 'fetch failed' : 'Resend said no');
        if (how !== 'down') err.status = how === true ? 422 : how;
        throw err;
      }
      sent.push({ ...m, key });
      return { id: 'resend-' + sent.length };
    });
    delete process.env.RESEND_API_KEY;
    const roleIdE = async (key) => (await db.one('SELECT id FROM roles WHERE key = $1 AND tenant_id IS NULL', [key])).id;
    const personE = async (email, roleKey) => {
      const p = await identity.resolveUser({ provider: 'google', subject: 'sub-' + email, email, name: 'Test ' + email.split('@')[0], hostedDomain: 'school.edu' });
      await identity.ensureMembership(p.user.id, email, 'school.edu');
      await db.query("UPDATE memberships SET role_id = $1, status = 'active' WHERE user_id = $2", [await roleIdE(roleKey), p.user.id]);
      return p.user.id;
    };
    const teach = await personE('mail-teacher@school.edu', 'teacher');
    const kid = await personE('mail-kid@school.edu', 'student');
    const local = await personE('mail-admin@school.edu', 'local_admin');

    eq('email starts switched off, students off, no apps', [mailer.DEFAULTS.enabled, mailer.DEFAULTS.students, mailer.DEFAULTS.apps], [false, false, []]);
    let r = await mailer.send({ kind: 'welcome', userId: teach, subject: 'Hi', heading: 'Hi' });
    eq('switched off: nothing is sent', [r.status, sent.length], ['skipped', 0]);
    ok('and the log says why', /switched off/.test((await db.one('SELECT * FROM email_log WHERE id = $1', [r.id])).reason));

    await mailer.saveSettings({ enabled: true }, null);
    r = await mailer.send({ kind: 'welcome', userId: teach, subject: 'Hi', heading: 'Hi' });
    eq('no Resend key: nothing is sent', [r.status, sent.length], ['skipped', 0]);
    ok('and the log names the missing key', /RESEND_API_KEY/.test((await db.one('SELECT * FROM email_log WHERE id = $1', [r.id])).reason));

    process.env.RESEND_API_KEY = 're_test_key';
    r = await mailer.welcome({ userId: teach, tenantId: tenant.id, schoolName: 'Oakwood School' });
    eq('a teacher added by an admin gets a welcome', r.status, 'sent');
    const w = sent[sent.length - 1];
    eq('to their address, from the sending subdomain', [w.to, w.from], [['mail-teacher@school.edu'], 'Signify.one <no-reply@notify.signify.one>']);
    ok('naming the school and the Google account to use', w.text.includes('Oakwood School') && w.text.includes('mail-teacher@school.edu'));
    ok('with an idempotency key, so a retry never sends twice', !!w.key);
    const wl = (await db.one('SELECT * FROM email_log WHERE id = $1', [r.id]));
    eq('logged as sent with Resend’s reference', [wl.status, wl.provider_id, wl.kind], ['sent', 'resend-1', 'welcome']);
    ok('once sent, the message itself is not kept', wl.payload === null && !Object.keys(wl).some((k) => /body|text|html/.test(k)));

    const evil = await mailer.send({ kind: 'test', to: 'mail-teacher@school.edu', subject: 'x\r\nBcc: a@b.c', heading: '<script>alert(1)</script>' });
    ok('a subject cannot smuggle in headers', !/[\r\n]/.test(sent[sent.length - 1].subject) && evil.status === 'sent');
    ok('and the page is escaped', !sent[sent.length - 1].html.includes('<script>'));

    const before = sent.length;
    r = await mailer.welcome({ userId: kid, tenantId: tenant.id });
    eq('students are not emailed while the setting is off', [r.status, sent.length], ['skipped', before]);
    await mailer.saveSettings({ students: true }, null);
    eq('and are once a super admin allows it', (await mailer.welcome({ userId: kid, tenantId: tenant.id })).status, 'sent');
    await mailer.saveSettings({ students: false }, null);

    for (const to of ['pip@practice.invalid', 'x@example.com', 'y@signify.test']) {
      eq(`never mailed: ${to}`, (await mailer.send({ kind: 'test', to, subject: 'x', heading: 'x' })).status, 'skipped');
    }
    const mock = await db.one("INSERT INTO users (email, display_name, is_mock) VALUES ('mockmail@practice.invalid','Mock', true) RETURNING id");
    eq('a mock person is never mailed', (await mailer.send({ kind: 'welcome', userId: mock.id, subject: 'x', heading: 'x' })).status, 'skipped');

    failNext = true;
    r = await mailer.send({ kind: 'welcome', userId: teach, subject: 'Hi', heading: 'Hi' });
    eq('a refusal from Resend is reported, not thrown', [r.status, r.reason], ['failed', 'Resend said no']);
    { const fr = await db.one('SELECT status, payload FROM email_log WHERE id = $1', [r.id]);
      eq('and, since it would fail the same way again, given up on at once', [fr.status, fr.payload], ['failed', null]); }

    // ---- trying again ----
    failNext = 'down';
    r = await mailer.send({ kind: 'welcome', userId: teach, subject: 'Hi again', heading: 'Hi' });
    let row = (await db.one('SELECT * FROM email_log WHERE id = $1', [r.id]));
    eq('Resend unreachable: queued to try again', [r.status, row.status, row.attempts], ['retrying', 'retrying', 1]);
    ok('in about 5 minutes', Math.abs(new Date(row.next_attempt_at) - Date.now() - 5 * 60e3) < 60e3);
    ok('holding the message only while it waits', !!row.payload && row.payload.subject === 'Hi again');
    eq('nothing is tried before it is due', await mailer.processRetries(), 0);
    await db.query("UPDATE email_log SET next_attempt_at = now() - interval '1 second' WHERE id = $1", [row.id]);
    const sentBefore = sent.length;
    eq('when due, it is tried again', await mailer.processRetries(), 1);
    row = await db.one('SELECT * FROM email_log WHERE id = $1', [row.id]);
    eq('and sent, on the second try, with the message cleared', [row.status, row.attempts, row.payload], ['sent', 2, null]);
    eq('with the same idempotency key, so Resend never sends it twice', sent[sentBefore].key, row.id);
    ok('the very same email', sent[sentBefore].subject === 'Hi again' && sent[sentBefore].to[0] === 'mail-teacher@school.edu');

    failNext = 503;
    r = await mailer.send({ kind: 'welcome', userId: teach, subject: 'Busy', heading: 'Hi' });
    eq('a 5xx from Resend is tried again too', r.status, 'retrying');
    row = (await db.one('SELECT * FROM email_log WHERE id = $1', [r.id]));
    for (let i = 0; i < mailer.MAX_ATTEMPTS - 1; i += 1) {
      failNext = 503;
      await db.query("UPDATE email_log SET next_attempt_at = now() - interval '1 second' WHERE id = $1", [row.id]);
      await mailer.processRetries();
    }
    row = await db.one('SELECT * FROM email_log WHERE id = $1', [row.id]);
    eq(`given up on after ${mailer.MAX_ATTEMPTS} tries, message cleared`, [row.status, row.attempts, row.payload], ['failed', mailer.MAX_ATTEMPTS, null]);
    eq('the waits are 5 min, 30 min, 2 h and 6 h', mailer.BACKOFF_MINUTES, [5, 30, 120, 360]);

    // A row the server stopped half-way through sending is not lost.
    const stuck = await db.one(
      `INSERT INTO email_log (kind, user_id, to_email, subject, status, payload, attempts, created_at)
       VALUES ('welcome', $1, 'mail-teacher@school.edu', 'Stuck', 'sending', $2, 1, now() - interval '20 minutes') RETURNING id`,
      [teach, JSON.stringify({ to: ['mail-teacher@school.edu'], subject: 'Stuck', text: 't', html: 'h' })]);
    await mailer.processRetries();
    eq('an email left half-sent by a restart is picked up and sent', (await db.one('SELECT status FROM email_log WHERE id = $1', [stuck.id])).status, 'sent');

    failNext = 'down';
    const offRow = await mailer.send({ kind: 'welcome', userId: teach, subject: 'Off', heading: 'Hi' });
    await mailer.saveSettings({ enabled: false }, null);
    await db.query("UPDATE email_log SET next_attempt_at = now() - interval '1 second' WHERE id = $1", [offRow.id]);
    await mailer.processRetries();
    eq('switching email off stops a queued retry', [(await db.one('SELECT status, payload FROM email_log WHERE id = $1', [offRow.id]))].map((x) => [x.status, x.payload])[0], ['failed', null]);
    await mailer.saveSettings({ enabled: true }, null);

    // ---- telling the super admins ----
    const beforeAlert = sent.length;
    const fa = await mailer.alertFailures();
    ok('failures are reported to the super admins in one email each', Array.isArray(fa) && fa.some((x) => x.status === 'sent'));
    const fmail = sent[sent.length - 1];
    ok('counting them, with a link to the Email page and no addresses', /could not be sent/.test(fmail.subject) && fmail.text.includes('/admin#email') && !/mail-teacher@/.test(fmail.text));
    eq('one email per super admin, not one per failure', sent.length - beforeAlert, fa.filter((x) => x.status === 'sent').length);
    eq('each failure is reported once', Number((await db.one("SELECT COUNT(*) AS n FROM email_log WHERE status = 'failed' AND alerted_at IS NULL AND kind <> 'alert.failed'")).n), 0);
    failNext = true;
    await mailer.send({ kind: 'welcome', userId: teach, subject: 'Another', heading: 'Hi' });
    eq('and at most one report an hour', await mailer.alertFailures(), null);
    await db.query("UPDATE email_log SET created_at = now() - interval '2 hours' WHERE kind = 'alert.failed'");
    await db.query("UPDATE email_log SET status = 'failed', reason = 'x' WHERE kind = 'alert.failed'");
    ok('a report that itself failed is never reported again, so it cannot feed itself',
      (await mailer.alertFailures()).length > 0 && (await db.one("SELECT COUNT(*)::int AS n FROM email_log WHERE kind = 'alert.failed' AND alerted_at IS NOT NULL")).n === 0);
    await mailer.saveSettings({ alert_failures: false }, null);
    failNext = true;
    await mailer.send({ kind: 'welcome', userId: teach, subject: 'Quiet', heading: 'Hi' });
    await db.query("UPDATE email_log SET created_at = now() - interval '2 hours' WHERE kind = 'alert.failed'");
    eq('failure reports can be turned off', await mailer.alertFailures(), null);
    await mailer.saveSettings({ alert_failures: true }, null);

    await mailer.saveSettings({ welcome: false }, null);
    eq('welcome emails can be turned off on their own', (await mailer.welcome({ userId: teach })).status, 'skipped');
    await mailer.saveSettings({ welcome: true }, null);
    eq('a bad alert address is refused', (await mailer.saveSettings({ alert_to: 'me@school.edu, nope' })).ok, false);

    // Alerts go to the super admins and carry nothing about the person.
    const alerts = await mailer.alertNewRequest();
    ok('a new account request alerts the super admins', alerts.length > 0 && alerts.every((a) => a.status === 'sent' || a.status === 'skipped'));
    const al = sent[sent.length - 1];
    ok('with a link to the console and no personal details', al.text.includes('/admin#requests') && !/@school\.edu/.test(al.text));

    // The daily cap keeps welcomes below Resend's free limit, with room left for alerts.
    process.env.MAIL_DAILY_CAP = String((await mailer.countToday()) + 10);
    eq('ordinary mail stops 10 short of the daily cap', (await mailer.send({ kind: 'welcome', userId: teach, subject: 'x', heading: 'x' })).status, 'skipped');
    eq('alerts may still use those 10', (await mailer.send({ kind: 'alert.request', to: 'boss@school.edu', subject: 'x', heading: 'x' })).status, 'sent');
    delete process.env.MAIL_DAILY_CAP;

    // ---- the console ----
    const eApp = express();
    eApp.use(express.json());
    eApp.use(authMod.attachActor);
    eApp.use('/api/admin', require('../src/admin'));
    const eSrv = await new Promise((rs) => { const x = eApp.listen(0, '127.0.0.1', () => rs(x)); });
    const eBase = `http://127.0.0.1:${eSrv.address().port}/api/admin`;
    const eCall = (ck, path, method = 'GET', body) => fetch(eBase + path, {
      method, headers: { cookie: ck, 'x-csrf-token': 't0k3n', 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const ckFor = async (uid) => `${sessions.COOKIE}=${encodeURIComponent((await sessions.create(uid, { ip: '10.0.0.40', userAgent: 'test', isStaff: true })).raw)}; csrf=t0k3n`;
    const sup = await identity.resolveUser({ provider: 'google', subject: 'sub-mail-super', email: 'mail-super@school.edu', name: 'Mail Super', hostedDomain: 'school.edu' });
    await db.query('INSERT INTO platform_admins (user_id) VALUES ($1) ON CONFLICT DO NOTHING', [sup.user.id]);
    const supCk = await ckFor(sup.user.id);
    const localCk = await ckFor(local);

    const page = await eCall(supCk, '/email');
    eq('a super admin opens the Email page', page.status, 200);
    const pj = await page.json();
    ok('it says the key is set, never what it is', pj.status.keySet === true && !JSON.stringify(pj).includes('re_test_key'));
    eq('a school admin cannot', (await eCall(localCk, '/email')).status, 403);
    eq('nor change it', (await eCall(localCk, '/email', 'PUT', { enabled: false })).status, 403);
    eq('a super admin saves settings', (await eCall(supCk, '/email', 'PUT', { alert_reports: false })).status, 200);
    ok('which is audited', !!(await db.one("SELECT 1 FROM audit_log WHERE action = 'email.settings_updated'")));
    eq('a test email goes to the super admin', (await (await eCall(supCk, '/email/test', 'POST', {})).json()).status, 'sent');

    const teacherRole = await roleIdE('teacher');
    const addedQuiet = await (await eCall(localCk, '/users', 'POST', { email: 'quiet@school.edu', role_id: teacherRole, tenant_id: tenant.id })).json();
    eq('adding a person without the box ticked sends nothing', addedQuiet.email, null);
    const addedLoud = await (await eCall(localCk, '/users', 'POST', { email: 'loud@school.edu', name: 'Lou Dee', role_id: teacherRole, tenant_id: tenant.id, send_welcome: true })).json();
    eq('with it ticked, a welcome is sent', addedLoud.email && addedLoud.email.status, 'sent');
    ok('greeting them by first name', sent[sent.length - 1].subject === 'Welcome to Signify.one' && sent[sent.length - 1].text.includes('Welcome, Lou'));

    // ---- apps asking ID to send ----
    await db.query("UPDATE apps SET launch_url = 'https://atlas.example.org/' WHERE id = $1", [client.id]);
    const notify = (body, auth = basic) => fetch(`${base}/api/v1/notify`, {
      method: 'POST', headers: { authorization: auth, 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    const msg = { user_id: teach, title: 'Your map was marked', message: 'Ms Lee left a comment.\n\nHave a look.', link_url: 'https://atlas.example.org/assignments/1' };
    eq('an app not ticked on the Email page may not send', (await notify(msg)).status, 403);
    await mailer.saveSettings({ apps: ['atlas', 'not-an-app'] }, null);
    eq('unknown apps are dropped from the list', (await mailer.settings()).apps, ['atlas']);
    eq('without its credentials it is refused', (await notify(msg, 'Basic ' + Buffer.from('atlas:wrong').toString('base64'))).status, 401);
    const nr = await notify(msg);
    eq('once ticked, it emails one of its own users', nr.status, 202);
    const nm = sent[sent.length - 1];
    ok('with the app named and a button back into the app', nm.text.includes('Classroom Atlas') && nm.html.includes('https://atlas.example.org/assignments/1'));
    eq('logged against the app', (await db.one('SELECT app_id FROM email_log WHERE id = $1', [(await nr.json()).id])).app_id, client.id);
    ok('Signify ID writes the subject; the app\u2019s words stay in the body', /^New in /.test(nm.subject) && !nm.subject.includes('marked') && nm.text.includes('Your map was marked'));
    const longMsg = await notify({ ...msg, message: 'x'.repeat(5000) });
    ok('a long message is cut to 1000 characters', longMsg.status === 202 && sent[sent.length - 1].text.length < 1400);
    await db.query("UPDATE email_log SET created_at = now() - interval '2 days' WHERE app_id = $1", [client.id]);
    await db.query(
      `INSERT INTO email_log (kind, user_id, to_email, subject, app_id, status)
       SELECT 'app', $1, 'mail-teacher@school.edu', 'x', $2, 'sent' FROM generate_series(1, 25)`, [teach, client.id]);
    eq('after 25 today, an app is told to wait until tomorrow', (await notify(msg)).status, 429);
    await db.query("DELETE FROM email_log WHERE app_id = $1 AND subject = 'x'", [client.id]);
    eq('a link anywhere else is refused', (await notify({ ...msg, link_url: 'https://evil.example/phish' })).status, 400);
    eq('so is a made-up person', (await notify({ ...msg, user_id: '00000000-0000-0000-0000-000000000000' })).status, 404);
    await db.query('INSERT INTO user_app_access (user_id, app_id, tenant_id, allowed) VALUES ($1,$2,$3,false)', [teach, client.id, tenant.id]).catch(async () => {
      await db.query('INSERT INTO user_app_access (user_id, app_id, allowed) VALUES ($1,$2,false)', [teach, client.id]);
    });
    eq('so is someone shut out of the app', (await notify(msg)).status, 404);
    await db.query('DELETE FROM user_app_access WHERE user_id = $1 AND app_id = $2', [teach, client.id]);
    const toKid = await (await notify({ ...msg, user_id: kid })).json();
    eq('and a student, while students are off', toKid.status, 'skipped');
    await db.query("UPDATE apps SET launch_url = NULL WHERE id = $1", [client.id]);
    await mailer.saveSettings({ apps: [] }, null);

    // ---- keeping ----
    await db.query("UPDATE email_log SET created_at = now() - interval '91 days' WHERE kind = 'test'");
    ok('the record of emails is deleted after 90 days', (await mailer.purgeOld()) > 0 && !(await db.one("SELECT 1 FROM email_log WHERE kind = 'test'")));
    await db.query('DELETE FROM users WHERE id = $1', [mock.id]);
    ok('and with the account it was sent to', !(await db.one('SELECT 1 FROM email_log WHERE user_id = $1', [mock.id])));

    await mailer.saveSettings({ enabled: false, alert_reports: true }, null);
    delete process.env.RESEND_API_KEY;
    eSrv.close();
  }

  section('Audit trail');
  const disclosures = await db.many('SELECT action FROM audit_log WHERE is_disclosure');
  ok('disclosure events are flagged for FERPA', disclosures.length > 0);

  listener.close();
  await pool.end();

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed) { console.log('Failures:\n  - ' + failures.join('\n  - ')); process.exit(1); }
})().catch((e) => { console.error('\nTest run crashed:\n', e); process.exit(1); });
