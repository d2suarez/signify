// ===================================================================
// Teacher's Desk — saved Bible lessons (server/lessons.js)
//   node test/lessons.js
//
// Its own file, checks one after another: they stub global fetch (Signify
// ID's answers about who is in which class), which run.js's async checks
// would race.
// ===================================================================

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-lessons-'));
delete process.env.RAILWAY_ENVIRONMENT;
process.env.NODE_ENV = 'test';

const { describe, it: itNow, assert, equal, report } = require('./harness');
const store = require('../server/store');
const roster = require('../server/roster');
const lessons = require('../server/lessons');
const inventory = require('../server/inventory');
const signify = require('../signify-auth');

let chain = Promise.resolve();
const it = (name, fn) => itNow(name, () => { const p = chain.then(fn); chain = p.catch(() => {}); return p; });

const realFetch = global.fetch;
const teacher = { uid: 'u-teach', name: 'Ms Rivera', role: 'teacher', tenantId: 't1' };
const other = { uid: 'u-other', name: 'Mr Okafor', role: 'teacher', tenantId: 't1' };
const pupil = { uid: 'u-pupil', name: 'Ana', role: 'student', tenantId: 't1' };
const stranger = { uid: 'u-stranger', name: 'Ben', role: 'student', tenantId: 't1' };

// What Signify ID says each person is in. `down` = ID refuses.
const CLASSES = {
  'tok-teach': [{ id: 'c-bible9', name: 'Bible 9', role: 'teacher' }, { id: 'c-hist', name: 'History', role: 'aide' }, { id: 'c-kid', name: 'My son\'s class', role: 'parent' }],
  'tok-other': [{ id: 'c-bible10', name: 'Bible 10', role: 'teacher' }],
  'tok-pupil': [{ id: 'c-bible9', name: 'Bible 9', role: 'student' }],
  'tok-stranger': [{ id: 'c-bible10', name: 'Bible 10', role: 'student' }],
};
let asked = 0;

/** Runs fn with Signify ID on and stubbed; `down` makes it refuse. */
async function withId(fn, { down = false } = {}) {
  const wasOn = signify.ENABLED; const wasIss = signify.ISSUER;
  signify.ENABLED = true; signify.ISSUER = 'https://id.test';
  roster._forget('');
  global.fetch = async (url, opts) => {
    asked += 1;
    const u = String(url);
    if (!u.endsWith('/api/v1/classes')) throw new Error(`unexpected fetch ${u}`);
    if (down) return { ok: false, status: 503, text: async () => 'down', json: async () => ({}) };
    const tok = String(opts.headers.authorization).replace(/^Bearer /, '');
    return { ok: true, status: 200, json: async () => ({ classes: CLASSES[tok] || [] }) };
  };
  try { return await fn(); } finally { global.fetch = realFetch; signify.ENABLED = wasOn; signify.ISSUER = wasIss; roster._forget(''); }
}
const reqAs = (u) => ({ headers: {}, signifyToken: `tok-${u.uid.slice(2)}` });

const draft = () => ({
  name: '  Week 3 – The Good Samaritan  ',
  version: 'esv',
  passages: [{ r: 'LUK.10.25-LUK.10.37', note: 'Who is my neighbour?' }, { r: 'LEV.19.18', note: '' }],
  note: 'Read aloud, then discuss.',
  marks: { 'esv|LUK.10.27': [[0, 3, 'y']], 'esv|LEV.19.18': [[5, 9, 'g']] },
});

describe('saved Bible lessons', () => {
  let id;
  // The desk's own record of each person, as auth.userFromReq keeps it.
  for (const u of [teacher, other, pupil, stranger]) store.load().users[u.uid] = { uid: u.uid, name: u.name };

  it('keeps a lesson: name, passages in order, version, notes, highlights', () => {
    const l = lessons.create(teacher, draft());
    id = l.id;
    equal(l.name, 'Week 3 – The Good Samaritan');
    equal(l.version, 'esv');
    equal(l.passages.map((p) => p.r).join(' '), 'LUK.10.25-LUK.10.37 LEV.19.18', 'passages in the order given');
    equal(l.passages[0].note, 'Who is my neighbour?');
    equal(l.note, 'Read aloud, then discuss.');
    equal(JSON.stringify(l.marks['esv|LUK.10.27']), '[[0,3,"y"]]');
    equal(l.sentTo.length, 0, 'sent to nobody yet');
  });

  it('never keeps Bible text or anything it was not asked to keep', () => {
    const l = lessons.create(teacher, {
      ...draft(),
      text: 'For God so loved the world', html: '<p>verse</p>', verses: [{ text: 'x' }],
      passages: [{ r: 'JHN.3.16', note: 'n', text: 'For God so loved' }, { r: 'NOPE.1' }, { r: 'JHN.3.16;DROP' }],
      marks: {
        'esv|JHN.3.16': [[0, 2, 'y'], [3, 4, 'red']],      // a pen that does not exist is dropped
        'kjv|JHN.3.16': [[0, 2, 'y']],                      // another version's marks are not this lesson's
        'esv|JHN.3.17': [[0, 2, 'y']],                      // a verse outside the lesson
        'esv|JHN.3.16|x': [[0, 1, 'y']],
      },
    });
    const row = store.load().bibleLessons[l.id];
    const keys = Object.keys(row).sort().join(',');
    equal(keys, 'createdAt,id,marks,name,note,ownerUid,passages,pos,sentTo,tenantId,updatedAt,version', 'only the lesson\'s own fields');
    equal(row.passages.length, 1, 'only readable references');
    equal(Object.keys(row.passages[0]).sort().join(','), 'note,r');
    equal(Object.keys(row.marks).join(','), 'esv|JHN.3.16');
    equal(JSON.stringify(row.marks['esv|JHN.3.16']), '[[0,2,"y"]]');
    const onDisk = JSON.stringify(store.load().bibleLessons);
    assert(!/so loved|<p>/.test(onDisk), 'no passage text anywhere in the store');
    lessons.remove(teacher, l.id);
  });

  it('refuses a lesson with no passage, and a pupil keeping one', () => {
    let msg = '';
    try { lessons.create(teacher, { ...draft(), passages: [] }); } catch (e) { msg = e.message; equal(e.status, 400); }
    assert(/passage/.test(msg));
    msg = '';
    try { lessons.create(pupil, draft()); } catch (e) { msg = e.message; equal(e.status, 403); }
    assert(/teachers/.test(msg), 'pupils keep no lessons');
  });

  it('renames, rewrites notes, and drops highlights for a passage taken out', () => {
    const l = lessons.update(teacher, id, { name: 'Week 3 – Neighbours', passages: [{ r: 'LUK.10.25-LUK.10.37', note: 'Changed' }] });
    equal(l.name, 'Week 3 – Neighbours');
    equal(l.passages.length, 1);
    equal(l.passages[0].note, 'Changed');
    assert(!l.marks['esv|LEV.19.18'], 'Leviticus is gone, so are its highlights');
    assert(l.marks['esv|LUK.10.27'], 'Luke\'s stay');
    equal(lessons.update(other, id, { name: 'Mine now' }), null, 'nobody else may change it');
    equal(lessons.update(teacher, id, { name: 'Week 3 – The Good Samaritan', passages: draft().passages, marks: draft().marks }).passages.length, 2);
  });

  it('reorders a teacher\'s lessons and keeps others\' out of it', () => {
    const b = lessons.create(teacher, { ...draft(), name: 'B' });
    const c = lessons.create(teacher, { ...draft(), name: 'C' });
    const o = lessons.create(other, { ...draft(), name: 'Not hers' });
    const out = lessons.reorder(teacher, [c.id, o.id, id]);
    equal(out.map((l) => l.name).join(','), 'C,Week 3 – The Good Samaritan,B', 'in the order given, the rest after');
    assert(out.every((l) => l.mine), 'only her own');
    lessons.remove(teacher, b.id); lessons.remove(teacher, c.id); lessons.remove(other, o.id);
  });

  it('sends only to a class Signify ID says the teacher teaches', async () => {
    await withId(async () => {
      const classes = await lessons.sendable(reqAs(teacher), teacher);
      equal(classes.map((c) => c.id).join(','), 'c-bible9,c-hist', 'taught and aided classes, not a child\'s class');
      equal((await lessons.send(reqAs(teacher), teacher, id, ['c-kid'])).error, 403, 'not a class she teaches');
      equal((await lessons.send(reqAs(teacher), teacher, id, ['c-bible10'])).error, 403, 'nor somebody else\'s');
      equal(store.load().bibleLessons[id].sentTo.length, 0, 'a refused send sends nothing');
      equal(await lessons.send(reqAs(other), other, id, ['c-bible10']), null, 'another teacher cannot send her lesson');
      const r = await lessons.send(reqAs(teacher), teacher, id, ['c-bible9']);
      equal(r.lesson.sentTo.map((s) => s.classId).join(','), 'c-bible9');
      equal(r.lesson.sentTo[0].className, 'Bible 9');
    });
  });

  it('a pupil in the class sees it, read-only, with the teacher\'s highlights and notes', async () => {
    await withId(async () => {
      const got = await lessons.listFor(reqAs(pupil), pupil);
      equal(got.mine.length, 0, 'pupils keep none of their own');
      equal(got.canKeep, false);
      equal(got.sent.length, 1);
      const l = got.sent[0];
      equal(l.name, 'Week 3 – The Good Samaritan');
      equal(l.mine, false, 'read-only');
      equal(l.from, 'Ms Rivera');
      equal(l.className, 'Bible 9');
      equal(JSON.stringify(l.marks['esv|LUK.10.27']), '[[0,3,"y"]]', 'with the teacher\'s highlights');
      equal(l.passages[0].note, 'Who is my neighbour?');
      assert(!('ownerUid' in l) && !('sentTo' in l), 'no owner id and no list of the other classes it went to');
    });
  });

  it('a pupil of another class gets nothing', async () => {
    await withId(async () => {
      const got = await lessons.listFor(reqAs(stranger), stranger);
      equal(got.sent.length, 0, 'Bible 10 was never sent this lesson');
      equal(got.mine.length, 0);
    });
  });

  it('a pupil who is not a pupil in that class gets nothing, even if the class id matches', async () => {
    // The teacher's own view: she TEACHES c-bible9, so it is not "sent to her".
    await withId(async () => {
      const got = await lessons.listFor(reqAs(teacher), teacher);
      equal(got.sent.length, 0);
      assert(got.mine.some((l) => l.id === id), 'her own are there');
    });
  });

  it('when Signify ID cannot say, pupils get nothing and sending refuses', async () => {
    await withId(async () => {
      const got = await lessons.listFor(reqAs(pupil), pupil);
      equal(got.sent.length, 0, 'nothing on an unknown roster');
      equal(got.classesOk, false, 'and the card can say why');
      const r = await lessons.send(reqAs(teacher), teacher, id, ['c-bible9', 'c-hist']);
      equal(r.error, 502, 'never "not yours" when ID is down');
      equal(store.load().bibleLessons[id].sentTo.map((s) => s.classId).join(','), 'c-bible9', 'what was sent stays as it was');
    }, { down: true });
  });

  it('taking a lesson back from every class needs no roster, and the pupil stops seeing it', async () => {
    const before = asked;
    await withId(async () => {
      const r = await lessons.send(reqAs(teacher), teacher, id, []);
      equal(r.lesson.sentTo.length, 0);
    }, { down: true });
    equal(asked, before, 'not even asked');
    await withId(async () => equal((await lessons.listFor(reqAs(pupil), pupil)).sent.length, 0));
  });

  it('a deleted lesson is gone for everyone', async () => {
    await withId(async () => { await lessons.send(reqAs(teacher), teacher, id, ['c-bible9']); });
    equal(lessons.remove(other, id), false, 'not by another teacher');
    equal(lessons.remove(teacher, id), true);
    await withId(async () => equal((await lessons.listFor(reqAs(pupil), pupil)).sent.length, 0));
  });

  it('is in the list of what the desk holds', () => {
    assert(inventory.collections().includes('bibleLessons'));
    const s = inventory.sections().find((x) => x.key === 'bibleLessons');
    assert(s && /Never the Bible text/.test(s.holds), 'says it keeps no Scripture');
  });

  it('locally, with no Signify ID, the dev teacher and dev student share one made-up class', async () => {
    const devT = { uid: 'dev-teacher-0000', name: 'Dev', role: 'teacher' };
    const devS = { uid: 'dev-student-0000', name: 'Dev Student', role: 'student' };
    const l = lessons.create(devT, draft());
    equal((await lessons.sendable({ headers: {} }, devT)).length, 0, 'no made-up class unless the dev sign-in is on');
    const r = await lessons.send({ headers: {} }, devT, l.id, [lessons.DEV_CLASS.id], { dev: true });
    equal(r.lesson.sentTo.length, 1);
    equal((await lessons.listFor({ headers: {} }, devS, { dev: true })).sent.length, 1);
    equal((await lessons.listFor({ headers: {} }, devS)).sent.length, 0, 'and none without it');
    lessons.remove(devT, l.id);
  });
});

chain.then(() => report());
