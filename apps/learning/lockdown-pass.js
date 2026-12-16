// ===================================================================
// The lockdown pass
//
// Safe Exam Browser and a Chromebook kiosk keep their own cookies, so the
// student is not signed in there. Once Learning has proof that a page is
// running inside one of them, that browser gets a pass: a signed cookie
// naming one student and ONE assignment. server.js turns it into that
// student for that assignment's pages and nothing else: no other class,
// no messages, no Desk tools, no sign-in pages. (Desmond chose this over a
// second Signify ID sign-in inside the locked browser, 2026-12-16.)
//
// It is tied to the browser's user agent and runs out after 6 hours. Until
// then a student taken out of the class keeps that one assignment.
// ===================================================================

'use strict';

const crypto = require('crypto');

const COOKIE = 'sl_lockdown';
const HOURS = 6;

const uaHash = (ua) => crypto.createHash('sha256').update(String(ua || '')).digest('base64url').slice(0, 22);
const mac = (body, secret) => crypto.createHmac('sha256', secret).update(`lockdown-pass.${body}`).digest('base64url');

/** pass: { assignment, user, class }. */
function signPass(pass, ua, secret = process.env.LEARNING_LOCKDOWN_SECRET || '') {
  if (!secret) throw new Error('LEARNING_LOCKDOWN_SECRET is not set (server.js sets it at boot).');
  const body = Buffer.from(JSON.stringify({ ...pass, ua: uaHash(ua), exp: Date.now() + HOURS * 3600_000 })).toString('base64url');
  return `${body}.${mac(body, secret)}`;
}

function readPass(value, ua, secret = process.env.LEARNING_LOCKDOWN_SECRET || '') {
  if (!secret || typeof value !== 'string') return null;
  const [body, sig] = value.split('.');
  if (!body || !sig) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(mac(body, secret));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!p || !(p.exp > Date.now()) || p.ua !== uaHash(ua)) return null;
    if (!p.user?.id || !/^[0-9a-f-]{36}$/i.test(p.assignment || '') || !p.class?.id) return null;
    return p;
  } catch { return null; }
}

function passFrom(cookieHeader, ua) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(cookieHeader || '');
  return m ? readPass(m[1], ua) : null;
}

/** Set-Cookie for a pass, or ('' ) to end it. A session cookie: closing the browser ends it too. */
const cookie = (value, secure) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax${value ? '' : '; Max-Age=0'}${secure ? '; Secure' : ''}`;

/** What a pass opens: its own assignment, and what that page is made of. */
function passAllows(pass, pathname, method) {
  const p = String(pathname || '');
  const a = pass.assignment;
  if (p === `/assignments/${a}`) return true;
  if (['quiz', 'submission', 'work-files', 'group-work'].some((r) => p === `/api/assignments/${a}/${r}`)) return true;
  if (p === '/api/prefs') return true;
  if (method !== 'GET' && method !== 'HEAD') return false;
  return /^\/(_next|vendor|files|work-files)\//.test(p) || p === '/favicon.ico';
}

module.exports = { COOKIE, HOURS, signPass, readPass, passFrom, passAllows, cookie };
