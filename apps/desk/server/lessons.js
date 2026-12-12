// ===================================================================
// Teacher's Desk — saved Bible lessons
//
// A teacher keeps a lookup as a named lesson ("Week 3 – The Good
// Samaritan"): its passages in order, the translation, their highlights on
// those verses, and a short note per passage or for the whole lesson. They
// can send it to Signify ID classes they teach, and the pupils' Bible cards
// then show it with the teacher's highlights, read-only.
//
// What is kept is references, word positions and the teacher's own notes —
// never a word of Scripture. The text is fetched through server/bible.js each
// time a lesson opens, as for any lookup, so the ESV is never stored here.
//
// Who sees a lesson is decided by Signify ID, asked each time as the person
// asking (server/roster.js):
//   - sending: the class must be one ID says this person teaches (teacher,
//     aide or admin in it). ID down = 502, never "not yours".
//   - reading: a pupil gets the lessons sent to classes ID says they are a
//     pupil in, and no others. ID down = an empty list with `classesOk: false`.
// Typed-in class lists (list:…) cannot be sent to: those pupils have no
// accounts to receive anything.
// ===================================================================

const store = require('./store');
const roster = require('./roster');
const signify = require('../signify-auth');
const BIBLE = require('../public/js/bible-books');

const MAX_PER_TEACHER = 200;
const MAX_PASSAGES = 30;
const MAX_MARKED = 600;          // verses with highlights in one lesson
const MAX_CLASSES = 40;
const PENS = new Set(['y', 'g', 'b', 'p']);
const VERSION = /^[\w-]{1,80}$/;
const MARK_KEY = /^([\w-]{1,80})\|([1-3A-Z]{3})\.(\d{1,3})\.(\d{1,3})$/;
const TEACHING = new Set(['teacher', 'aide', 'admin']);

const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const oneLine = (s, max) => clean(s, max).replace(/\s+/g, ' ');
const notes = (s, max) => clean(s, max).replace(/\n{3,}/g, '\n\n');

const isStudent = (u) => !!u && u.role === 'student';

/** Does verse code.c.v fall inside this reference? */
function inRef(ref, code, c, v) {
  if (ref.code !== code || c < ref.c1 || c > ref.c2) return false;
  if (ref.v1 == null) return true;
  if (c === ref.c1 && v < ref.v1) return false;
  if (c === ref.c2 && v > ref.v2) return false;
  return true;
}

/** Highlights: only the lesson's own version and verses, only real pens, tidied. */
function cleanMarks(input, version, refs) {
  const out = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  let n = 0;
  for (const [k, ranges] of Object.entries(input)) {
    const m = MARK_KEY.exec(k);
    if (!m || m[1] !== version || !Array.isArray(ranges)) continue;
    const c = +m[3]; const v = +m[4];
    if (!refs.some((r) => inRef(r, m[2], c, v))) continue;
    const words = {};
    for (const r of ranges.slice(0, 400)) {
      if (!Array.isArray(r) || r.length < 3 || !PENS.has(r[2])) continue;
      const a = Math.max(0, Math.floor(r[0]));
      const b = Math.min(a + 2000, Math.floor(r[1]));
      if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
      for (let w = a; w <= b; w++) words[w] = r[2];
    }
    const tidy = [];
    for (const w of Object.keys(words).map(Number).sort((x, y) => x - y)) {
      const last = tidy[tidy.length - 1];
      if (last && last[1] === w - 1 && last[2] === words[w]) last[1] = w;
      else tidy.push([w, w, words[w]]);
    }
    if (!tidy.length) continue;
    out[k] = tidy;
    if (++n >= MAX_MARKED) break;
  }
  return out;
}

/** The passages: canonical ids the parser can read back, with a note each. */
function cleanPassages(input) {
  const out = [];
  for (const p of Array.isArray(input) ? input : []) {
    const ref = BIBLE.fromId(p && p.r);
    if (!ref) continue;
    out.push({ r: BIBLE.toId(ref), note: notes(p.note, 600) });
    if (out.length >= MAX_PASSAGES) break;
  }
  return out;
}

/** Everything a lesson may hold, taken field by field: nothing else gets in. */
function shape(input, prev = {}) {
  const has = (k) => input && Object.prototype.hasOwnProperty.call(input, k);
  const version = has('version') && VERSION.test(String(input.version)) ? String(input.version) : prev.version;
  const passages = has('passages') ? cleanPassages(input.passages) : prev.passages;
  const refs = (passages || []).map((p) => BIBLE.fromId(p.r));
  // Marks follow the passages and the version: a passage taken out takes
  // its highlights with it, and a new version starts without any (word
  // positions differ between translations).
  const marks = cleanMarks(has('marks') ? input.marks : prev.marks, version, refs);
  return {
    name: has('name') ? oneLine(input.name, 80) || prev.name || 'Untitled lesson' : prev.name || 'Untitled lesson',
    version,
    passages,
    note: has('note') ? notes(input.note, 1500) : prev.note || '',
    marks,
  };
}

function mine(user) {
  return Object.values(store.load().bibleLessons)
    .filter((l) => l.ownerUid === user.uid)
    .sort((a, b) => (a.pos - b.pos) || (a.createdAt - b.createdAt));
}

/** A lesson as its owner sees it. */
const forOwner = (l) => ({
  id: l.id, name: l.name, version: l.version, passages: l.passages, note: l.note, marks: l.marks,
  sentTo: l.sentTo || [], updatedAt: l.updatedAt, mine: true,
});

/** A lesson as a pupil sees it: no owner id, no other classes. */
const forPupil = (l, cls) => {
  const owner = store.load().users[l.ownerUid];
  return {
    id: l.id, name: l.name, version: l.version, passages: l.passages, note: l.note, marks: l.marks,
    from: (owner && owner.name) || 'Your teacher', className: cls.name || '', updatedAt: l.updatedAt, mine: false,
  };
};

function create(user, input) {
  if (isStudent(user)) throw Object.assign(new Error('Only teachers keep lessons.'), { status: 403 });
  const row = shape(input || {});
  if (!row.version) throw Object.assign(new Error('Choose a translation first.'), { status: 400 });
  if (!row.passages.length) throw Object.assign(new Error('Look up a passage first, then keep it as a lesson.'), { status: 400 });
  const list = mine(user);
  if (list.length >= MAX_PER_TEACHER) throw Object.assign(new Error(`That is ${MAX_PER_TEACHER} lessons. Delete one you no longer use first.`), { status: 400 });
  const db = store.load();
  const now = Date.now();
  const lesson = {
    id: store.id('les'),
    ownerUid: user.uid,
    tenantId: user.tenantId || null,
    ...row,
    sentTo: [],
    pos: list.length ? list[list.length - 1].pos + 1 : 0,
    createdAt: now,
    updatedAt: now,
  };
  db.bibleLessons[lesson.id] = lesson;
  store.save();
  return forOwner(lesson);
}

function own(user, id) {
  const l = store.load().bibleLessons[id];
  return l && l.ownerUid === user.uid ? l : null;
}

function update(user, id, input) {
  const l = own(user, id);
  if (!l) return null;
  const row = shape(input || {}, l);
  if (!row.passages.length) throw Object.assign(new Error('A lesson needs at least one passage.'), { status: 400 });
  Object.assign(l, row, { updatedAt: Date.now() });
  store.save();
  return forOwner(l);
}

function remove(user, id) {
  const l = own(user, id);
  if (!l) return false;
  delete store.load().bibleLessons[id];
  store.save();
  return true;
}

/** The teacher's lessons in the order given; any left out keep their order after. */
function reorder(user, ids) {
  const list = mine(user);
  const want = (Array.isArray(ids) ? ids : []).map(String);
  const byId = new Map(list.map((l) => [l.id, l]));
  const ordered = [...new Set(want)].filter((i) => byId.has(i)).map((i) => byId.get(i));
  for (const l of list) if (!ordered.includes(l)) ordered.push(l);
  ordered.forEach((l, i) => { l.pos = i; });
  store.save();
  return ordered.map(forOwner);
}

// ---------- classes, from Signify ID ----------

// Locally, with no Signify ID (DESK_DEV_USER), one made-up class that the dev
// teacher teaches and the dev student is in, so both sides can be tried.
const DEV_CLASS = { id: 'dev-class-1', name: 'Dev Bible 9' };
const devClasses = (user) => [{ ...DEV_CLASS, role: isStudent(user) ? 'student' : 'teacher' }];

/** Every class ID says this person is in, with their role in it; null if ID could not say. */
async function classesOf(req, user, dev) {
  if (!signify.ENABLED) return dev ? devClasses(user) : [];
  return roster.signifyClasses(req, user);
}

/** The Signify classes a lesson can be sent to: ones this person teaches. */
async function sendable(req, user, { dev = false } = {}) {
  const all = await classesOf(req, user, dev);
  if (all == null) return null;
  return all.filter((c) => TEACHING.has(c.role)).map((c) => ({ id: String(c.id), name: c.name || '' }));
}

/**
 * Sends the lesson to exactly these classes (an empty list takes it back from
 * all of them). Each must be one ID says this person teaches right now.
 * Returns null for not yours, { error: 502 } when ID cannot say, and
 * { error: 403 } for a class they do not teach.
 */
async function send(req, user, id, classIds, opts = {}) {
  const l = own(user, id);
  if (!l) return null;
  const want = [...new Set((Array.isArray(classIds) ? classIds : []).map(String))].slice(0, MAX_CLASSES);
  const kept = new Map((l.sentTo || []).map((s) => [s.classId, s]));
  if (want.length) {
    const teaches = await sendable(req, user, opts);
    if (teaches == null) return { error: 502 };
    const byId = new Map(teaches.map((c) => [c.id, c]));
    if (want.some((c) => !byId.has(c))) return { error: 403 };
    l.sentTo = want.map((c) => kept.get(c) || { classId: c, className: oneLine(byId.get(c).name, 80), at: Date.now() });
  } else {
    l.sentTo = [];
  }
  l.updatedAt = Date.now();
  store.save();
  return { lesson: forOwner(l) };
}

/**
 * What this person may open: their own lessons (not a pupil's: pupils keep
 * none), and the lessons sent to classes ID says they are a pupil in.
 */
async function listFor(req, user, opts = {}) {
  const out = { mine: isStudent(user) ? [] : mine(user).map(forOwner), sent: [], classesOk: true, canKeep: !isStudent(user) };
  const all = await classesOf(req, user, !!opts.dev);
  if (all == null) { out.classesOk = false; return out; }
  const pupilIn = new Map(all.filter((c) => c.role === 'student').map((c) => [String(c.id), c]));
  if (!pupilIn.size) return out;
  const seen = new Set();
  for (const l of Object.values(store.load().bibleLessons)) {
    if (l.ownerUid === user.uid) continue;
    const hit = (l.sentTo || []).find((s) => pupilIn.has(s.classId));
    if (!hit || seen.has(l.id)) continue;
    seen.add(l.id);
    out.sent.push(forPupil(l, { name: pupilIn.get(hit.classId).name || hit.className }));
  }
  out.sent.sort((a, b) => b.updatedAt - a.updatedAt);
  return out;
}

module.exports = {
  create, update, remove, reorder, send, sendable, listFor,
  MAX_PER_TEACHER, MAX_PASSAGES, DEV_CLASS,
  _cleanMarks: cleanMarks, _inRef: inRef,
};
