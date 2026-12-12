// ===================================================================
// Teacher's Desk — tests
//   node test/run.js
//
// No server and no database: the store is pointed at a throwaway directory
// and the grid engine is loaded into a stub of just enough browser.
// ===================================================================

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-test-'));
process.env.DATA_DIR = TMP;
process.env.BEHAVIOUR_RETENTION_DAYS = '30';
delete process.env.RAILWAY_ENVIRONMENT;
process.env.NODE_ENV = 'test';

const { describe, it, assert, equal, throws, report } = require('./harness');

const store = require('../server/store');
const board = require('../server/board');
const behaviour = require('../server/behaviour');
const groups = require('../server/groups');
const roster = require('../server/roster');
const visitors = require('../server/visitors');
const templates = require('../server/templates');
const assets = require('../server/assets');

const alice = { uid: 'u-alice', email: 'alice@school.test', tenantId: 't1' };
const bruno = { uid: 'u-bruno', email: 'bruno@school.test', tenantId: 't1' };

// ===================================================================
describe('the board', () => {
  it('gives a new teacher a desk with tools already on it', () => {
    const b = board.boardFor(alice);
    assert(b.items.length > 0, 'a new desk should not be empty');
    assert(b.items.every((i) => i.id && i.type), 'every item needs an id and a type');
    assert(b.rev === 1, 'a new board starts at revision 1');
  });

  it('keeps two teachers apart', () => {
    const a = board.boardFor(alice);
    const b = board.boardFor(bruno);
    assert(a !== b, 'each teacher has their own board');
    assert(a.items[0].id !== b.items[0].id, 'the items are not shared either');
  });

  it('saves, and moves the revision on', () => {
    // boardFor hands back the live record, so read the revision before saving
    // rather than holding a reference that the save then bumps underneath you.
    const was = board.boardFor(alice).rev;
    const res = board.saveBoard(alice, { rev: was, items: [{ id: 'w1', type: 'timer', x: 2, y: 3, w: 4, h: 5, state: { a: 1 } }] });
    assert(res.ok, 'the save should be accepted');
    equal(res.rev, was + 1, 'the revision moves on');
    equal(board.boardFor(alice).items.length, 1, 'the board is what was sent');
  });

  it('refuses a save from a stale copy rather than clobbering', () => {
    const current = board.boardFor(alice);
    const res = board.saveBoard(alice, { rev: current.rev - 1, items: [] });
    assert(res.conflict, 'a stale revision is a conflict');
    assert(board.boardFor(alice).items.length === 1, 'and nothing was overwritten');
  });

  it('pulls impossible geometry back into the grid', () => {
    const rev = board.boardFor(alice).rev;
    board.saveBoard(alice, { rev, items: [{ id: 'w1', type: 'timer', x: -5, y: -2, w: 99, h: 0 }] });
    const item = board.boardFor(alice).items[0];
    equal(item.w, board.COLUMNS, 'width is capped at the number of columns');
    equal(item.x, 0, 'x cannot be negative');
    equal(item.y, 0, 'y cannot be negative');
    assert(item.h >= 1, 'height is at least one row');
  });

  it('keeps a theme colour picked for a card, and nothing else', () => {
    const rev = board.boardFor(alice).rev;
    board.saveBoard(alice, { rev, items: [
      { id: 'w1', type: 'timer', x: 0, y: 0, w: 3, h: 3, colour: 'p3' },
      { id: 'w2', type: 'timer', x: 3, y: 0, w: 3, h: 3, colour: 'red; background:url(x)' },
      { id: 'w3', type: 'timer', x: 6, y: 0, w: 3, h: 3 },
    ] });
    const [a, b, c] = board.boardFor(alice).items;
    equal(a.colour, 'p3', 'a theme colour is kept');
    assert(!('colour' in b), 'anything that is not a theme colour is dropped');
    assert(!('colour' in c), 'a card with no pick has no colour field');
  });

  it('will not let one widget push another off the right edge', () => {
    const rev = board.boardFor(alice).rev;
    board.saveBoard(alice, { rev, items: [{ id: 'w1', type: 'timer', x: 10, y: 0, w: 6, h: 3 }] });
    const item = board.boardFor(alice).items[0];
    assert(item.x + item.w <= board.COLUMNS, 'the widget stays inside the grid');
  });

  it('drops a widget with no type, and de-duplicates ids', () => {
    const rev = board.boardFor(alice).rev;
    board.saveBoard(alice, { rev, items: [
      { id: 'a', type: 'timer', x: 0, y: 0, w: 3, h: 3 },
      { id: 'a', type: 'notes', x: 3, y: 0, w: 3, h: 3 },
      { id: 'b', x: 6, y: 0, w: 3, h: 3 },
    ] });
    const items = board.boardFor(alice).items;
    equal(items.length, 1, 'only the first of the repeated ids survives, and the typeless one is dropped');
    equal(items[0].type, 'timer');
  });

  it('refuses a board too big to be a board', () => {
    const rev = board.boardFor(alice).rev;
    const fat = { id: 'w1', type: 'notes', x: 0, y: 0, w: 3, h: 3, state: { text: 'x'.repeat(300 * 1024) } };
    const res = board.saveBoard(alice, { rev, items: [fat] });
    assert(res.tooBig, 'an oversized board is refused');
    assert(!res.ok, 'and definitely not saved');
  });

  it('resets to the starting set', () => {
    const b = board.resetBoard(alice);
    equal(b.items.length, board.STARTER.length, 'the starting tools are back');
    assert(b.items.every((i) => Object.keys(i.state).length === 0), 'and they are empty');
  });
});

// ===================================================================
describe('behaviour notes', () => {
  it('records a note against the teacher who wrote it', () => {
    const row = behaviour.record(alice, { classKey: 'list:1', studentKey: 's1', studentName: 'Ava', kind: 'positive', reason: 'Great effort' });
    equal(row.teacherUid, alice.uid);
    equal(row.kind, 'positive');
  });

  it('needs a pupil and a class', () => {
    throws(() => behaviour.record(alice, { studentKey: 's1', kind: 'positive' }), 'a note with no class is refused');
    throws(() => behaviour.record(alice, { classKey: 'list:1', kind: 'positive' }), 'a note with no pupil is refused');
  });

  it('treats an unknown kind as positive rather than storing it', () => {
    const row = behaviour.record(alice, { classKey: 'list:1', studentKey: 's2', studentName: 'Noah', kind: 'meltdown' });
    equal(row.kind, 'positive');
  });

  it('never shows one teacher another teacher’s notes', () => {
    behaviour.record(bruno, { classKey: 'list:1', studentKey: 's1', studentName: 'Ava', kind: 'concern', reason: 'Off task' });
    const mine = behaviour.forClass(alice, 'list:1', 0);
    assert(mine.entries.every((e) => e.teacherUid === alice.uid), 'only my own notes come back');
    assert(mine.totals.s1.concern === 0, 'and the other teacher’s concern is not in my tally');
  });

  it('will not delete somebody else’s note', () => {
    const theirs = behaviour.forClass(bruno, 'list:1', 0).entries[0];
    equal(behaviour.remove(alice, theirs.id), false, 'refused');
    equal(behaviour.forClass(bruno, 'list:1', 0).entries.length, 1, 'and it is still there');
  });

  it('tallies per pupil', () => {
    behaviour.record(alice, { classKey: 'list:1', studentKey: 's1', studentName: 'Ava', kind: 'positive' });
    behaviour.record(alice, { classKey: 'list:1', studentKey: 's1', studentName: 'Ava', kind: 'concern' });
    const { totals } = behaviour.forClass(alice, 'list:1', 0);
    equal(totals.s1.positive, 2);
    equal(totals.s1.concern, 1);
  });

  it('honours the window it is asked for', () => {
    const db = store.load();
    const old = Object.values(db.behaviour).find((b) => b.teacherUid === alice.uid);
    old.at = Date.now() - 10 * 864e5;
    const recent = behaviour.forClass(alice, 'list:1', Date.now() - 864e5);
    assert(!recent.entries.some((e) => e.id === old.id), 'the old one is outside today');
  });

  it('deletes everything past its date', () => {
    const db = store.load();
    const target = Object.values(db.behaviour)[0];
    target.at = Date.now() - 400 * 864e5;
    const before = Object.keys(db.behaviour).length;
    behaviour.sweep();
    equal(Object.keys(db.behaviour).length, before - 1, 'exactly the expired one went');
  });

  it('gives every teacher their own chips, positive ones first', () => {
    const chips = behaviour.reasonsFor(alice.uid);
    assert(chips.length > 0, 'there are chips to start with');
    equal(chips[0].kind, 'positive', 'the first chip is a good one');
    assert(chips.filter((c) => c.kind === 'positive').length > chips.filter((c) => c.kind === 'concern').length,
      'there are more ways to record what went right than what went wrong');
  });

  it('drops a blank chip and caps the rest', () => {
    const saved = behaviour.setReasons(alice.uid, [
      { id: 'x', kind: 'positive', label: 'Kind' },
      { id: 'y', kind: 'concern', label: '   ' },
      ...Array.from({ length: 40 }, (_, i) => ({ id: `z${i}`, kind: 'positive', label: `Chip ${i}` })),
    ]);
    assert(!saved.some((r) => !r.label), 'nothing blank is stored');
    assert(saved.length <= 24, 'the list has a ceiling');
  });
});

// ===================================================================
// The net under everything else. Twice now a term of seating plans has gone
// and there was no way back and nothing in the log; these are the tests for
// not being in that position a third time.
describe('keeping earlier versions of a board', () => {
  const seating = (id, plans) => ({ id, type: 'seating', x: 0, y: 0, w: 6, h: 7, state: { plans } });
  const withSeats = (n) => ({ desks: [{ id: 'd1', seats: 30 }], seats: Object.fromEntries(
    Array.from({ length: n }, (_, i) => [`d1#${i}`, `pupil-${i}`])), objects: [], front: 'top' });

  it('counts who is seated, per widget and per class', () => {
    const counts = board._seatCounts([seating('w1', { '9REL': withSeats(23), '12GOVT': withSeats(18) })]);
    equal(counts, { 'w1:9REL': 23, 'w1:12GOVT': 18 });
  });

  it('notices a save that would empty a plan', () => {
    const before = [seating('w1', { '9REL': withSeats(23) })];
    const after = [seating('w1', { '9REL': withSeats(0) })];
    equal(board._seatsLost(before, after), [{ key: 'w1:9REL', was: 23, now: 0 }]);
  });

  it('notices a plan that vanishes entirely, not just one that empties', () => {
    const before = [seating('w1', { '9REL': withSeats(23) })];
    equal(board._seatsLost(before, [seating('w1', {})]), [{ key: 'w1:9REL', was: 23, now: 0 }]);
    equal(board._seatsLost(before, []), [{ key: 'w1:9REL', was: 23, now: 0 }]);
  });

  it('says nothing when seats are added or unchanged', () => {
    const before = [seating('w1', { '9REL': withSeats(10) })];
    equal(board._seatsLost(before, [seating('w1', { '9REL': withSeats(20) })]), []);
    equal(board._seatsLost(before, before), []);
  });

  it('keeps the previous board when a save would lose seats', () => {
    const teacher = { uid: 'u-keeper', email: 'k@school.test', tenantId: 't1' };
    let b = board.boardFor(teacher);
    board.saveBoard(teacher, { rev: b.rev, items: [seating('w1', { '9REL': withSeats(23) })] });

    const before = board.listHistory(teacher).length;
    b = board.boardFor(teacher);
    board.saveBoard(teacher, { rev: b.rev, items: [seating('w1', { '9REL': withSeats(0) })] });

    const kept = board.listHistory(teacher);
    assert(kept.length > before, 'a version was kept on the way past');
    equal(kept[0].seated, 23, 'and it is the one with everybody still in it');
  });

  it('puts an earlier board back, and keeps the current one on the way', () => {
    const teacher = { uid: 'u-restorer', email: 'r@school.test', tenantId: 't1' };
    let b = board.boardFor(teacher);
    board.saveBoard(teacher, { rev: b.rev, items: [seating('w1', { '9REL': withSeats(18) })] });
    b = board.boardFor(teacher);
    board.saveBoard(teacher, { rev: b.rev, items: [seating('w1', { '9REL': withSeats(0) })] });

    const kept = board.listHistory(teacher).find((h) => h.seated === 18);
    assert(!!kept, 'the full one is in the list');
    const res = board.restoreHistory(teacher, kept.rev);
    assert(res && res.ok, 'it restores');

    const now = board.boardFor(teacher);
    equal(Object.keys(now.items[0].state.plans['9REL'].seats).length, 18, 'everybody is back');
    assert(board.listHistory(teacher).some((h) => h.why.includes('putting an earlier desk back')),
      'and the emptied one is kept too, so this is undoable as well');
  });

  it('refuses a version number it does not have', () => {
    equal(board.restoreHistory({ uid: 'u-restorer' }, 99999), null);
  });
});

// ===================================================================
describe('how the tools sit', () => {
  it('forgets the floating mode that used to be a choice', () => {
    equal(board.cleanPrefs({ chrome: 'bare' }).chrome, undefined);
    equal(board.cleanPrefs({ chrome: 'bare', theme: 'dark' }).theme, 'dark', 'and keeps everything else');
  });
});

// ===================================================================
describe('a colour of your own', () => {
  it('keeps a real hex colour', () => {
    equal(board.cleanPrefs({ palette: 'custom', accentHex: '#FF8800' }).accentHex, '#ff8800');
    equal(board.cleanPrefs({ palette: 'custom', accentHex: '#ff8800' }).palette, 'custom');
  });

  it('refuses anything that is not six hex digits', () => {
    // The value goes straight into a CSS custom property, so this is the gate
    // that stops a saved preference carrying anything but a colour into the
    // stylesheet.
    for (const bad of ['red', '#abc', '#ff88000', 'red; background:url(//x)', '', null, 12, '#ff88 00']) {
      equal(board.cleanPrefs({ palette: 'custom', accentHex: bad }).accentHex, '#EC3013', String(bad));
    }
  });

  it('still refuses a palette name it does not know', () => {
    equal(board.cleanPrefs({ palette: 'chartreuse' }).palette, 'primary');
    equal(board.cleanPrefs({ palette: 'custom' }).palette, 'custom');
  });

  it('carries a board saved under the old accents into its palette', () => {
    // Nobody should have to choose their colours again because the scheme
    // underneath them changed.
    equal(board.cleanPrefs({ accent: 'teal' }).palette, 'ocean');
    equal(board.cleanPrefs({ accent: 'pink' }).palette, 'berry');
    equal(board.cleanPrefs({ accent: 'red' }).palette, 'mono-red');
    equal(board.cleanPrefs({ accent: 'slate' }).palette, 'primary');
    equal(board.cleanPrefs({ accent: 'custom', accentHex: '#ff8800' }).palette, 'custom',
      'and a colour of their own is still their own');
  });
});

// ===================================================================
describe('what this holds about pupils', () => {
  const inventory = require('../server/inventory');

  it('describes every collection the store actually has', () => {
    // The point of the test: a privacy note that drifts away from the software
    // is worse than none, so gaining a new store without saying what is in it
    // fails here rather than quietly shipping.
    const documented = new Set(inventory.sections().map((x) => x.key));
    const missing = inventory.collections().filter((k) => !documented.has(k));
    equal(missing, [], `undocumented store(s): ${missing.join(', ')}`);
  });

  it('invents nothing that does not exist', () => {
    const real = new Set(inventory.collections());
    const extra = inventory.sections().map((x) => x.key).filter((k) => !real.has(k));
    equal(extra, [], `documented but not real: ${extra.join(', ')}`);
  });

  it('says what each one holds, what it says about pupils, and for how long', () => {
    for (const s of inventory.sections()) {
      assert(s.title && s.holds && s.pupils && s.kept, `${s.key} is missing an answer`);
    }
  });

  it('quotes the retention window from the code, not from memory', () => {
    const notes = inventory.sections().find((x) => x.key === 'behaviour');
    assert(notes.kept.includes(String(require('../server/behaviour').RETENTION_DAYS)),
      'the number on the page is the number the sweep uses');
  });

  it('renders a page that needs no sign-in and no JavaScript', () => {
    const html = inventory.page({ host: 'desk.example' });
    assert(html.startsWith('<!doctype html>'), 'a real page');
    assert(!/<script/i.test(html), 'nothing to run');
    for (const s of inventory.sections()) assert(html.includes(s.title), `${s.title} is on it`);
  });

  it('escapes what it renders, so a section cannot inject markup', () => {
    const html = inventory.page({
      only: [{ key: 'x', title: '<script>bad()</script>', holds: 'a & b', pupils: '**safe**', kept: 'c' }],
    });
    assert(!html.includes('<script>bad()'), 'the tag is escaped, not run');
    assert(html.includes('&lt;script&gt;bad()&lt;/script&gt;'), 'and shown as text');
    assert(html.includes('a &amp; b'), 'ampersands too');
    assert(html.includes('<strong>safe</strong>'), 'but the one bit of markup it does allow still works');
  });
});

// ===================================================================
describe('class lists', () => {
  let list;

  it('makes a list and gives every pupil a stable id', () => {
    list = roster.createList(alice, ' 4B Maths ', ['Ava Bennett', { name: 'Noah Clarke' }, '  ', 'Ava Bennett']);
    equal(list.name, '4B Maths', 'the name is tidied');
    equal(list.students.length, 3, 'blank lines go; repeated names are two different children');
    assert(list.students.every((s) => s.id), 'each has an id');
  });

  it('keeps a pupil’s id when their name is corrected', () => {
    const wasId = list.students[0].id;
    const updated = roster.updateList(alice, list.id, {
      students: [{ id: wasId, name: 'Ava Bennett-Shaw' }, ...list.students.slice(1)],
    });
    equal(updated.students[0].id, wasId, 'the same child, spelled better');
    equal(updated.students[0].name, 'Ava Bennett-Shaw');
  });

  it('will not hand somebody else’s list over, or let them change it', () => {
    equal(roster.updateList(bruno, list.id, { name: 'Mine now' }), null);
    equal(roster.deleteList(bruno, list.id), false);
    equal(store.load().rosters[list.id].name, '4B Maths', 'untouched');
  });

  it('caps how many pupils one list can hold', () => {
    const big = roster.createList(alice, 'Everyone', Array.from({ length: 500 }, (_, i) => `Pupil ${i}`));
    assert(big.students.length <= 200, 'a class list is not a school roll');
    roster.deleteList(alice, big.id);
  });

  it('deletes only on the owner’s say-so', () => {
    equal(roster.deleteList(alice, list.id), true);
    equal(store.load().rosters[list.id], undefined);
  });
});

// ===================================================================
// The failure that had a teacher signing out and back in to get their class
// lists returned: Signify ID stops recognising the sign-in, but this app's
// own check — signature and expiry, no round trip — still says they are
// signed in. A desk that believes you are here and cannot see one class is
// the worst of both, so a 401 from the roster ends the session outright.
describe('when the sign-in has ended upstream', () => {
  const signify = require('../signify-auth');
  const realFetch = global.fetch;
  const wasEnabled = signify.ENABLED;
  const wasIssuer = signify.ISSUER;

  const withUpstream = async (status, body) => {
    signify.ENABLED = true;
    signify.ISSUER = 'https://id.test';
    global.fetch = async () => ({ ok: false, status, text: async () => body, json: async () => ({}) });
    const req = { headers: {}, signifyToken: 'a-token-this-app-still-believes-in' };
    const result = await roster.classesFor(req, alice);
    return { req, result };
  };

  const restore = () => {
    global.fetch = realFetch;
    signify.ENABLED = wasEnabled;
    signify.ISSUER = wasIssuer;
    roster._forget('');
  };

  it('marks the request so the session can be ended', async () => {
    try {
      const { req, result } = await withUpstream(401, '{"error":"invalid_token"}');
      equal(req.signifyExpired, true, 'the request knows the sign-in is over');
      equal(result.signifyOk, false, 'and it is not reported as "you have no classes"');
    } finally { restore(); }
  });

  it('does not sign anybody out over a wobble at the other end', async () => {
    try {
      const { req, result } = await withUpstream(503, 'upstream is having a moment');
      equal(req.signifyExpired, undefined, 'a 503 is not an ended session');
      equal(result.signifyOk, false, 'but the lookup still failed, and says so');
    } finally { restore(); }
  });

  it('never caches a refusal, so the next try is a real one', async () => {
    try {
      await withUpstream(401, '{}');
      let asked = 0;
      signify.ENABLED = true;
      signify.ISSUER = 'https://id.test';
      global.fetch = async () => { asked += 1; return { ok: true, status: 200, json: async () => ({ classes: [] }) }; };
      await roster.classesFor({ headers: {}, signifyToken: 't' }, alice);
      equal(asked, 1, 'it asked again rather than serving the refusal back');
    } finally { restore(); }
  });
});

// ===================================================================
describe('kept groupings', () => {
  let saved;

  it('saves an arrangement', () => {
    saved = groups.create(alice, {
      classKey: 'list:1', name: 'Science', groups: [
        { label: 'Group A', members: [{ key: 's1', name: 'Ava' }, { key: 's2', name: 'Noah' }] },
        { label: 'Group B', members: [{ key: 's3', name: 'Mia' }] },
      ],
    });
    equal(saved.groups.length, 2);
    equal(saved.groups[0].members.length, 2);
  });

  it('refuses an empty one', () => {
    throws(() => groups.create(alice, { classKey: 'list:1', groups: [] }));
  });

  it('lists only the owner’s, and only for the class asked about', () => {
    equal(groups.listFor(bruno, 'list:1').length, 0, 'not Bruno’s');
    equal(groups.listFor(alice, 'list:1').length, 1, 'but it is Alice’s');
    equal(groups.listFor(alice, 'list:other').length, 0, 'and only for that class');
  });

  it('will not let anyone else delete it', () => {
    equal(groups.remove(bruno, saved.id), false);
    equal(groups.remove(alice, saved.id), true);
  });
});

// ===================================================================
describe('reading a typed time', () => {
  const parse = loadUtil().parseDuration;
  const cases = [
    // One or two digits are minutes: that is what somebody setting a
    // classroom timer means when they type "7".
    ['7', 7 * 60_000], ['90', 90 * 60_000], ['2.5', 150_000],
    // Three or more read like a microwave keypad — the last two are seconds.
    ['230', 150_000], ['130', 90_000], ['100', 60_000], ['045', 45_000],
    ['1500', 15 * 60_000], ['13000', 90 * 60_000], ['120000', 12 * 3600_000],
    ['1:30', 90_000], ['0:45', 45_000], ['12:00', 12 * 60_000],
    ['1:02:30', 3_750_000],
    ['45s', 45_000], ['20m', 20 * 60_000], ['1h', 3_600_000],
    ['1h30m', 90 * 60_000], ['1 min 30 sec', 90_000], ['20 minutes', 20 * 60_000],
    ['  5  ', 5 * 60_000], ['1H30M', 90 * 60_000],
  ];

  for (const [input, want] of cases) {
    it(`reads ${JSON.stringify(input)}`, () => equal(parse(input), want));
  }

  const refused = ['', '   ', 'abc', '5pm', '0', '-5', '1:2:3:4', '10:', ':30', '25h', '0:00', 'half an hour', '000', '0000'];
  for (const input of refused) {
    it(`refuses ${JSON.stringify(input)}`, () => equal(parse(input), null, 'should not be read as a length of time'));
  }

  it('punctuates digits as they are typed', () => {
    const group = loadUtil().groupDigits;
    equal(group('7'), '7');
    equal(group('45'), '45');
    equal(group('230'), '2:30');
    equal(group('1500'), '15:00');
    equal(group('13000'), '1:30:00');
    equal(group('120000'), '12:00:00');
    equal(group(''), '');
  });

  it('types out exactly what it later reads back', () => {
    // The field punctuates with groupDigits and the commit goes through
    // parseDuration. If those two ever disagreed, a teacher would watch the
    // timer set itself to something other than what the field showed them.
    const { groupDigits, parseDuration } = loadUtil();
    for (const digits of ['7', '45', '230', '130', '1500', '13000', '120000']) {
      equal(parseDuration(groupDigits(digits)), parseDuration(digits), `"${digits}" reads the same punctuated or not`);
    }
  });
});

// ===================================================================
describe('building bits of page', () => {
  const { el, append, clear, _doc: document } = loadUtil();

  it('skips a child that is not there', () => {
    // The DOM's own append() renders null as the word "null". That put a
    // literal "null" under the classroom jobs rota, so conditional children
    // go through this instead.
    const node = el('div');
    append(node, el('span', { text: 'kept' }), null, false, undefined);
    equal(node.childNodes.length, 1, 'only the real child is added');
    equal(node.textContent, 'kept', 'and nothing is stringified into the page');
  });

  it('still takes plain text and arrays', () => {
    const node = el('div');
    append(node, 'hello ', [null, el('b', { text: 'there' })]);
    equal(node.textContent, 'hello there');
  });

  it('puts the caret back after a rebuild', () => {
    // The "only one character at a time" bug: a handler rebuilt the container
    // its own field lived in, so focus landed back on the page and the next
    // keystroke went nowhere.
    const { keepFocus, el: mk, clear: wipe, _doc: doc } = loadUtil();
    const root = doc.createElement('div');
    const build = () => {
      wipe(root);
      root.append(mk('input', {}), mk('input', {}), mk('button', {}));
    };
    build();

    const second = root.querySelectorAll('input')[1];
    second.setSelectionRange(3, 3);
    second.focus();
    equal(doc.activeElement === second, true, 'the second field has the caret');

    keepFocus(root, build);

    const after = root.querySelectorAll('input')[1];
    assert(after !== second, 'the rebuild really did replace the element');
    equal(doc.activeElement === after, true, 'and the caret moved to its replacement');
    equal(after.selectionStart, 3, 'at the same position in the text');
  });

  it('leaves focus alone when it was somewhere else', () => {
    const { keepFocus, el: mk, clear: wipe, _doc: doc } = loadUtil();
    const root = doc.createElement('div');
    root.append(mk('input', {}));
    const outside = doc.createElement('input');
    outside.focus();
    keepFocus(root, () => { wipe(root); root.append(mk('input', {})); });
    equal(doc.activeElement === outside, true, 'a field outside the redraw keeps the caret');
  });

  it('el() has always filtered its own children', () => {
    equal(el('div', {}, [el('i', { text: 'a' }), null, false]).childNodes.length, 1);
  });
});

// ===================================================================
describe('files a teacher uploads', () => {
  // Real magic bytes, because that is the only thing the server trusts.
  const PNG = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(64)]);
  const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
  const MP3 = Buffer.concat([Buffer.from('ID3', 'latin1'), Buffer.alloc(64)]);
  const M4A = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypM4A ', 'latin1'), Buffer.alloc(64)]);
  const OGG = Buffer.concat([Buffer.from('OggS', 'latin1'), Buffer.alloc(64)]);
  const HTML = Buffer.from('<html><script>alert(1)</script></html>                    ', 'latin1');

  it('knows what a file is from its bytes', () => {
    equal(assets.sniff(PNG), 'image/png');
    equal(assets.sniff(JPEG), 'image/jpeg');
    equal(assets.sniff(MP3), 'audio/mpeg');
    equal(assets.sniff(M4A), 'audio/mp4');
    equal(assets.sniff(OGG), 'audio/ogg');
  });

  it('refuses a page dressed up as a picture', () => {
    // The whole attack: a correct-looking name and Content-Type on a file
    // that is really markup. Neither is consulted.
    equal(assets.sniff(HTML), null);
    throws(() => assets.save(alice, HTML, 'innocent.png'), 'an HTML "png" is refused');
    throws(() => assets.save(alice, Buffer.from('%PDF-1.4 ....................', 'latin1'), 'notes.mp3'), 'a PDF "mp3" is refused');
    throws(() => assets.save(alice, Buffer.alloc(0), 'empty.png'), 'an empty file is refused');
  });

  it('refuses a video pretending to be a sound', () => {
    // Same ftyp container as M4A, different brand. Video is not on the list.
    const MP4 = Buffer.concat([Buffer.alloc(4), Buffer.from('ftypavc1', 'latin1'), Buffer.alloc(64)]);
    equal(assets.sniff(MP4), null);
  });

  it('stores it under a generated name, never the one given', () => {
    const saved = assets.save(alice, PNG, '../../etc/passwd.png');
    assert(!saved.path, 'the path never leaves the server');
    const row = assets.get(alice, saved.id);
    assert(row.path.includes(saved.id), 'the file on disk is named by id');
    assert(!row.path.includes('passwd'), 'nothing from the given name reaches the filesystem');
    equal(saved.label, '../../etc/passwd', 'the name survives only as a label');
    assets.remove(alice, saved.id);
  });

  it('is private to whoever uploaded it', () => {
    const saved = assets.save(alice, MP3, 'mine.mp3');
    equal(assets.get(bruno, saved.id), null, 'not Bruno’s to read');
    equal(assets.remove(bruno, saved.id), false, 'nor to delete');
    equal(assets.listFor(bruno).length, 0);
    equal(assets.listFor(alice).some((a) => a.id === saved.id), true);
    equal(assets.remove(alice, saved.id), true);
  });

  it('filters by what the file is', () => {
    const pic = assets.save(alice, PNG, 'a.png');
    const snd = assets.save(alice, OGG, 'b.ogg');
    equal(assets.listFor(alice, 'image').map((a) => a.id), [pic.id]);
    equal(assets.listFor(alice, 'audio').map((a) => a.id), [snd.id]);
    assets.remove(alice, pic.id);
    assets.remove(alice, snd.id);
  });

  it('refuses a file bigger than the limit', () => {
    const huge = Buffer.concat([PNG, Buffer.alloc(assets.MAX_BYTES + 1)]);
    throws(() => assets.save(alice, huge, 'huge.png'));
  });
});

// ===================================================================
describe('how the desk looks', () => {
  it('starts on the defaults', () => {
    const b = board.boardFor(bruno);
    equal(b.prefs.theme, 'auto');
    equal(b.prefs.palette, 'primary');
  });

  it('keeps only colours it actually has', () => {
    const p = board.cleanPrefs({ theme: 'midnight', palette: 'chartreuse', backgroundDim: 500 });
    equal(p.theme, 'auto', 'an unknown mode falls back');
    equal(p.palette, 'primary', 'so does an unknown palette');
    equal(p.backgroundDim, 90, 'and the scrim is clamped');
  });

  it('never lets the background be a URL', () => {
    // A background that can point anywhere is a background that reports every
    // teacher's IP to somebody else's server.
    equal(board.cleanPrefs({ background: 'https://evil.test/a.png' }).background, 'httpseviltestapng');
    equal(board.cleanPrefs({ background: 'javascript:alert(1)' }).background, 'javascriptalert1');
    equal(board.cleanPrefs({ background: 'asset:a_abc123' }).background, 'asseta_abc123');
  });

  it('saves alongside the widgets, and survives a reset of the board', () => {
    const rev = board.boardFor(bruno).rev;
    board.saveBoard(bruno, { rev, items: [], prefs: { theme: 'dark', palette: 'ocean' } });
    equal(board.boardFor(bruno).prefs.palette, 'ocean');
    board.resetBoard(bruno);
    equal(board.boardFor(bruno).prefs.palette, 'ocean', 'resetting the tools does not repaint the room');
  });
});

// ===================================================================
describe('a colour for every pupil', () => {
  const def = loadWidget('seating');
  const give = def._giveColours;
  const set = def._setColour;
  const N = def._COLOURS.length;
  const ids = (n) => Array.from({ length: n }, (_, i) => `p${i}`);

  it('gives a class of 23 a different colour each', () => {
    const m = {};
    equal(give(m, ids(23)), 23);
    equal(new Set(Object.values(m)).size, 23);
  });
  it('keeps colours once given, and a newcomer takes a free one', () => {
    const m = {};
    give(m, ids(10));
    const before = { ...m };
    equal(give(m, [...ids(10), 'new']), 1);
    for (const id of ids(10)) equal(m[id], before[id], id);
    assert(!ids(10).some((id) => m[id] === m.new), 'newcomer has a colour of their own');
  });
  it('shares only the least-used colours once the palette runs out', () => {
    const m = {};
    give(m, ids(N + 3));
    const counts = {};
    for (const hex of Object.values(m)) counts[hex] = (counts[hex] || 0) + 1;
    assert(Math.max(...Object.values(counts)) === 2 && Object.keys(counts).length === N, 'spread evenly');
  });
  it('starting up keeps the colours and drops the first, off-palette set', () => {
    const s = { pupilColours: { k: { a: 'red' } }, colours: { k: { a: '#dc2626' } } };
    def.init(s);
    equal(s.pupilColours, { k: { a: 'red' } });
    assert(!('colours' in s), 'old set gone');
    const fresh = {};
    def.init(fresh);
    equal(fresh.pupilColours, {});
  });
  it('hands out every solid colour before any soft one', () => {
    const m = {};
    give(m, ids(N / 2));
    assert(Object.values(m).every((k) => !k.endsWith('-soft')), 'first dozen all solid');
    give(m, ids(N / 2 + 1));
    assert(m[`p${N / 2}`].endsWith('-soft'), 'the next one is soft');
  });
  it('uses only the desk’s own palette colours', () => {
    for (const c of def._COLOURS) assert(/^#[0-9a-f]{6}$/.test(c.hex), c.key);
    equal(new Set(def._COLOURS.map((c) => c.key)).size, N);
  });
  it('drops anything that is not one of its colours, and deals again', () => {
    const m = { p0: '#dc2626' };
    equal(give(m, ['p0']), 1);
    assert(def._COLOURS.some((c) => c.key === m.p0), 'a real colour now');
  });
  it('reuses the colour a pupil has in another class when it is free', () => {
    const other = { p0: 'blue' };
    const m = { p1: 'red' };
    give(m, ['p0', 'p1'], [other]);
    equal(m.p0, 'blue');
    const clash = { p1: 'blue' };
    give(clash, ['p0', 'p1'], [other]);
    assert(clash.p0 !== 'blue', 'not when a classmate already has it');
  });
  it('the teacher picking a classmate’s colour swaps the two', () => {
    const m = { a: 'red', b: 'blue' };
    equal(set(m, ['a', 'b'], 'a', 'blue'), 'b');
    equal(m, { a: 'blue', b: 'red' });
    equal(set(m, ['a', 'b'], 'a', 'teal-soft'), null);
    equal(m.a, 'teal-soft');
    equal(set(m, ['a', 'b'], 'a', '#123456'), null, 'nothing off the palette');
    equal(m.a, 'teal-soft');
  });
});

// ===================================================================
// Signify Learning's seating slide (server/learning.js): the teacher's own
// plan, drawn by the widget's geometry, asked for by Learning's server with
// a Signify ID token minted for Learning, and one seat moved back through
// the normal rev-checked save.
describe('seating plans for Signify Learning', () => {
  const crypto = require('crypto');
  const signify = require('../signify-auth');
  const learning = require('../server/learning');
  const realFetch = global.fetch;
  const desk1 = { id: 'dA', shape: 'row', seats: 2, facing: 'up', x: 4, y: 6 };
  const desk2 = { id: 'dB', shape: 'table', seats: 4, facing: 'up', x: 20, y: 6 };
  const plan = () => ({ desks: [desk1, desk2], objects: [{ id: 'o1', shape: 'strip', x: 0, y: 0, w: 12, h: 2, label: 'Board' }], front: 'top', seats: { 'dA#0': 'p1', 'dA#1': 'p2', 'dB#0': 'gone' } });
  const students = [{ id: 'p1', name: 'Ana Ruiz' }, { id: 'p2', name: 'Ana Smith' }, { id: 'p3', name: 'Ben Ode' }];
  const seatingItem = (plans, extra = {}) => ({ id: 'wS', type: 'seating', x: 0, y: 0, w: 6, h: 7, state: { classKey: 'signify:c1', plans, room: 'medium', ...extra } });

  it('draws the plan with the widget\'s own geometry, naming only pupils still in the class', () => {
    const out = learning._chartOf({ rev: 7, items: [seatingItem({ 'signify:c1': plan() })] }, 'signify:c1', students);
    const def = require('../server/tools').RAW.get('seating');
    const l = def._layout(desk2);
    equal(out.chart.widgetId, 'wS');
    equal(out.chart.rev, 7);
    equal(out.chart.desks[1].seats.length, 4);
    equal(out.chart.desks[1].seats[0].w, l.seats[0].w, 'seat sizes come from layout()');
    equal(out.chart.desks[0].seats.map((x) => x.pupil), ['p1', 'p2']);
    equal(out.chart.desks[1].seats[0].pupil, null, 'someone no longer in the class is not drawn');
    equal(out.chart.objects[0].label, 'Board');
    equal(out.pupils.map((p) => p.short), ['Ana R.', 'Ana S.', 'Ben'], 'the chairs\' short names');
  });

  it('flips with the card, and says when there is no plan for the class', () => {
    const flipped = learning._chartOf({ rev: 1, items: [seatingItem({ 'signify:c1': plan() }, { flipped: true })] }, 'signify:c1', students);
    assert(flipped.chart.flipped && flipped.chart.desks[0].x !== desk1.x, 'a flipped card is drawn flipped');
    const none = learning._chartOf({ rev: 1, items: [seatingItem({ 'signify:c2': plan() })] }, 'signify:c1', students);
    equal(none.chart, null);
    equal(none.pupils.length, 3);
  });

  it('moves a pupil as tap-then-seat does: swap seat to seat, else the one displaced is unseated', () => {
    const items = [seatingItem({ 'signify:c1': plan() })];
    const at = (r) => r.items[0].state.plans['signify:c1'].seats;
    const sorted = (o) => Object.fromEntries(Object.entries(o).sort());
    equal(sorted(at(learning._moveIn(items, { widgetId: 'wS', key: 'signify:c1', pupil: 'p1', seat: 'dA#1' }, students))), { 'dA#0': 'p2', 'dA#1': 'p1', 'dB#0': 'gone' });
    equal(at(learning._moveIn(items, { widgetId: 'wS', key: 'signify:c1', pupil: 'p3', seat: 'dA#0' }, students)), { 'dA#0': 'p3', 'dA#1': 'p2', 'dB#0': 'gone' });
    equal(at(learning._moveIn(items, { widgetId: 'wS', key: 'signify:c1', pupil: 'p2', seat: null }, students)), { 'dA#0': 'p1', 'dB#0': 'gone' });
    equal(items[0].state.plans['signify:c1'].seats['dA#0'], 'p1', 'the board itself is not touched');
    equal(learning._moveIn(items, { widgetId: 'wS', key: 'signify:c1', pupil: 'nobody', seat: 'dA#0' }, students).error, 'pupil');
    equal(learning._moveIn(items, { widgetId: 'wS', key: 'signify:c1', pupil: 'p1', seat: 'dA#9' }, students).error, 'seat');
    equal(learning._moveIn(items, { widgetId: 'wX', key: 'signify:c1', pupil: 'p1', seat: 'dA#0' }, students).error, 'plan');
  });

});

describe('seating a class at random', () => {
  const shareOut = loadWidget('seating')._shareOut;

  /** Final headcount at each desk. */
  const finals = (caps, already, n) => {
    const { add, standing } = shareOut(caps, already, n);
    return { seats: caps.map((c, i) => already[i] + add[i]), standing };
  };
  const alone = (seats) => seats.filter((n) => n === 1).length;

  const prunePlan = loadWidget('seating')._prunePlan;

  /** A plan with two two-seat desks and four pupils in them. */
  const fullPlan = () => ({
    desks: [{ id: 'd1', seats: 2 }, { id: 'd2', seats: 2 }],
    seats: { 'd1#0': 'ava', 'd1#1': 'noah', 'd2#0': 'mia', 'd2#1': 'leo' },
    objects: [], front: 'top',
  });

  const seatingDef = loadWidget('seating');
  const keepHistory = seatingDef._keepHistory;
  const KEEP = seatingDef._KEEP_HISTORY;

  it('keeps a copy of an arrangement before anything destroys it', () => {
    const h = {};
    keepHistory(h, '9REL', fullPlan(), 'before emptying the seats');
    equal(h['9REL'].length, 1);
    equal(Object.keys(h['9REL'][0].plan.seats).length, 4, 'the whole arrangement, not a reference');
    equal(h['9REL'][0].why, 'before emptying the seats');
  });

  it('snapshots a copy, so changing the plan afterwards cannot rewrite history', () => {
    const h = {};
    const live = fullPlan();
    keepHistory(h, '9REL', live, '');
    live.seats = {};                       // the destruction the snapshot was for
    equal(Object.keys(h['9REL'][0].plan.seats).length, 4, 'the copy is untouched');
  });

  it('does not fill the list with identical copies', () => {
    const h = {};
    keepHistory(h, '9REL', fullPlan(), 'a');
    keepHistory(h, '9REL', fullPlan(), 'b');
    equal(h['9REL'].length, 1, 'putting one back twice is not two snapshots');
  });

  it('does not bother keeping an empty room', () => {
    const h = {};
    keepHistory(h, '9REL', { desks: [], seats: {}, objects: [], front: 'top' }, '');
    equal(h['9REL'], undefined, 'there is nothing there to want back');
  });

  it('does not keep a room with desks and nobody seated', () => {
    const h = {};
    keepHistory(h, '9REL', { desks: fullPlan().desks, seats: {}, objects: [], front: 'top' }, 'before seating at random');
    equal(h['9REL'], undefined, 'putting that back would only empty the room');
  });

  it('clears out empty rows saved before that rule', () => {
    const full = { at: 2, why: '', plan: fullPlan() };
    const empty = { at: 1, why: '', plan: { desks: fullPlan().desks, seats: {}, objects: [], front: 'top' } };
    const h = { '9REL': [empty, full], '11REL': [empty] };
    seatingDef._dropEmptyHistory(h);
    equal(h['9REL'].length, 1, 'the empty row goes');
    equal(h['9REL'][0], full, 'the real one stays');
    equal(h['11REL'], undefined, 'a class left with nothing has no list');
  });

  it('keeps the newest and lets the oldest go', () => {
    const h = {};
    for (let i = 0; i < KEEP + 6; i += 1) {
      const p = fullPlan();
      p.seats['d1#0'] = `pupil-${i}`;      // each one different
      keepHistory(h, '9REL', p, `change ${i}`);
    }
    equal(h['9REL'].length, KEEP, 'the list has a ceiling');
    equal(h['9REL'][0].why, `change ${KEEP + 5}`, 'newest first');
  });

  it('keeps each class\u2019s history to itself', () => {
    const h = {};
    keepHistory(h, '9REL', fullPlan(), '');
    keepHistory(h, '11REL', fullPlan(), '');
    equal(Object.keys(h).sort(), ['11REL', '9REL']);
  });

  it('survives two loads racing, which is what opening a card does', async () => {
    // The bug the tests missed: `students` was a closure variable, load()
    // awaits twice, and expanding a card mounts a SECOND copy of the widget
    // whose load() reset that variable while the first was still waiting.
    // The first then pruned against an empty list with rosterKnown still true
    // and emptied the plan. This models the same shape: locals per call, and
    // a stale call bows out.
    const plan = fullPlan();
    let seq = 0;
    let shared = [];
    const roster = () => new Promise((r) => setTimeout(() => r(['ava', 'noah', 'mia', 'leo']), 5));
    const name = () => new Promise((r) => setTimeout(() => r('4B'), 5));

    async function load() {
      const mine = ++seq;
      let got = [];
      let known = false;
      try { got = await roster(); known = true; } catch { /* refused */ }
      await name();
      if (mine !== seq) return;            // a newer load owns the state
      shared = got;
      prunePlan(plan, shared.map((x) => x), known);
    }

    await Promise.all([load(), load()]);   // card and stage, together
    equal(Object.keys(plan.seats).length, 4, 'nobody was pruned away by the race');
  });

  it('NEVER empties a plan because the class list could not be fetched', () => {
    // The bug that lost a term of seating plans: a refused roster lookup
    // returns nobody, and "nobody is in this class" was read as "everybody
    // has left". Four classes were wiped and the teacher had clicked nothing.
    const p = prunePlan(fullPlan(), [], false);
    equal(Object.keys(p.seats).length, 4, 'silence is not an empty class');
  });

  it('does drop a pupil who really has left, when the list actually loaded', () => {
    const p = prunePlan(fullPlan(), ['ava', 'noah', 'mia'], true);
    equal(Object.keys(p.seats).sort(), ['d1#0', 'd1#1', 'd2#0'], 'Leo has gone, the rest stay');
  });

  it('gives up seats a shrunken desk no longer has, either way', () => {
    // This one depends on the furniture, not the roster, so it is safe even
    // when the lookup failed.
    const shrunk = fullPlan();
    shrunk.desks[1].seats = 1;
    equal(Object.keys(prunePlan(shrunk, [], false).seats).sort(), ['d1#0', 'd1#1', 'd2#0']);
  });

  it('empties the plan when the class genuinely has nobody in it', () => {
    const p = prunePlan(fullPlan(), [], true);
    equal(Object.keys(p.seats).length, 0, 'an empty class that we asked about is empty');
  });

  it('seats seven across three threes without stranding anybody', () => {
    // The reported bug: filling seats in order gives 3,3,1 and that last
    // child sits on their own all lesson.
    const { seats, standing } = finals([3, 3, 3], [0, 0, 0], 7);
    equal(seats.reduce((a, b) => a + b, 0), 7, 'everybody is seated');
    equal(standing, 0);
    equal(alone(seats), 0, 'nobody is on their own');
  });

  const empties = (seats) => seats.filter((n) => n === 0).length;

  /**
   * The best a room can be done by, by brute force over every way of
   * splitting the class across the desks — as the pair [pupils sitting alone,
   * desks left empty], compared in that order.
   *
   * Asked for as the best POSSIBLE rather than as zero, because some rooms
   * make both unavoidable: three pupils across four two-seat desks is an odd
   * number into even desks, and four pupils across three threes cannot fill
   * every table without sitting two of them on their own. Testing against the
   * genuine optimum is also what keeps the two rules honestly ordered — a
   * change that started quietly trading a lone child for a fuller room would
   * fail here rather than pass by looking plausible.
   */
  const bestPair = (caps, n) => {
    let best = null;
    const better = (a, b) => b === null || a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
    const walk = (i, left, lone, empty) => {
      if (i === caps.length) {
        if (left === 0 && better([lone, empty], best)) best = [lone, empty];
        return;
      }
      for (let take = Math.min(caps[i], left); take >= 0; take -= 1) {
        walk(i + 1, left - take, lone + (take === 1 ? 1 : 0), empty + (take === 0 ? 1 : 0));
      }
    };
    walk(0, n, 0, 0);
    return best;
  };

  it('strands as few pupils as the room allows, and then fills as many tables', () => {
    for (const caps of [[3, 3, 3], [3, 3, 3, 3], [4, 4, 4], [2, 2, 2, 2], [6, 6], [1, 3, 3], [2, 3, 4]]) {
      const total = caps.reduce((a, b) => a + b, 0);
      for (let n = 1; n <= total; n += 1) {
        const { seats, standing } = finals(caps, caps.map(() => 0), n);
        equal(standing, 0, `${n} of ${total} should all be seated`);
        equal(seats.reduce((a, b) => a + b, 0), n, `${n} of ${total} adds up`);
        assert(seats.every((s, i) => s <= caps[i]), `${n} of ${total} overfilled a desk`);
        equal([alone(seats), empties(seats)], bestPair(caps, n),
          `${n} across ${caps.join('+')} gave ${seats.join(',')} — better was possible`);
      }
    }
  });

  it('spreads the class over the tables rather than packing the first ones', () => {
    // Six across three threes: nobody is alone either way, but 3,3,0 leaves a
    // table standing empty while the class sits shoulder to shoulder.
    const { seats } = finals([3, 3, 3], [0, 0, 0], 6);
    equal(alone(seats), 0, 'still nobody on their own');
    equal(empties(seats), 0, 'and no table left out');
  });

  it('still takes an empty table over a child sitting alone', () => {
    // Four across three threes. Using every table means 2,1,1 — two children
    // on their own — so one table has to go unused.
    const { seats } = finals([3, 3, 3], [0, 0, 0], 4);
    equal(alone(seats), 0, 'nobody is stranded to fill a table');
    equal(empties(seats), 1, 'which costs one empty table, and should');
  });

  it('never seats more pupils than there are chairs', () => {
    const { seats, standing } = finals([3, 3], [0, 0], 10);
    equal(seats, [3, 3]);
    equal(standing, 4, 'the extras are reported rather than lost');
  });

  it('rescues somebody already sitting on their own', () => {
    const { seats } = finals([3, 3], [1, 0], 3);
    equal(alone(seats), 0, 'the lone pupil gets company first');
  });

  it('accepts the unavoidable rather than refusing to seat anyone', () => {
    // One pupil, or three across three twos — there is no arrangement
    // without somebody on their own, and a seat beats no seat.
    equal(finals([3, 3, 3], [0, 0, 0], 1).seats.reduce((a, b) => a + b, 0), 1);
    const five = finals([2, 2, 2], [0, 0, 0], 5);
    equal(five.standing, 0, 'all five sit down');
    equal(five.seats.reduce((a, b) => a + b, 0), 5);
    equal(alone(five.seats), 1, 'five into twos leaves exactly one on their own, and cannot do better');
  });

  it('uses single desks last, since they can only ever seat one alone', () => {
    const { seats } = finals([1, 3, 3], [0, 0, 0], 4);
    equal(seats[0], 0, 'the single desk stays empty while a table can take them');
    equal(alone(seats.filter((n) => n > 0)), 0);
  });

  // ---- not beside last time's neighbour ----

  const { _seatNeighbours: seatNeighbours, _neighbourPairs: neighbourPairs,
    _lastArrangement: lastArrangement, _seatAvoiding: seatAvoiding } = seatingDef;
  const pairs = (p) => [...neighbourPairs(p)].sort();

  it('counts deskmates and desks pushed together as neighbours, not the row in front', () => {
    const desks = [
      { id: 'a', shape: 'row', seats: 1, facing: 'up', x: 0, y: 0 },
      { id: 'b', shape: 'row', seats: 1, facing: 'up', x: 4, y: 0 },   // touching a, side by side
      { id: 'c', shape: 'row', seats: 1, facing: 'up', x: 0, y: 5 },   // directly behind a
      { id: 'd', shape: 'row', seats: 2, facing: 'up', x: 20, y: 0 },
    ];
    const edges = seatNeighbours(desks).map((e) => e.join(' ')).sort();
    equal(edges, ['a#0 b#0', 'd#0 d#1']);
  });

  it('remembers last time as the newest arrangement with most of the class in it', () => {
    const list = [
      { plan: { desks: [], seats: {} } },                       // just emptied
      { plan: { desks: [], seats: { x: 'ava', y: 'leo' } } },   // two placed by hand
      { plan: fullPlan() },
    ];
    equal(lastArrangement(list, 6).plan.seats['d1#0'], 'ava', 'two of six is not last time');
    equal(lastArrangement([], 4), null);
  });

  /** n two-seat desks in a line, far enough apart that only deskmates count. */
  const pairsRoom = (n) => ({
    desks: Array.from({ length: n }, (_, i) => ({ id: `d${i}`, shape: 'row', seats: 2, facing: 'up', x: i * 10, y: 0 })),
    seats: {}, objects: [], front: 'top',
  });
  const kids = (n) => Array.from({ length: n }, (_, i) => `k${i}`);

  it('never puts last time’s deskmates back together when the room allows it', () => {
    for (let round = 0; round < 50; round += 1) {
      const room = pairsRoom(12);
      const before = seatAvoiding(room, kids(24), new Set());
      const avoid = neighbourPairs({ ...room, seats: before.seats });
      equal(avoid.size, 12);
      const after = seatAvoiding(room, kids(24), avoid);
      equal(after.repeats, 0);
      equal(Object.keys(after.seats).length, 24, 'everybody still seated');
      assert(pairs({ ...room, seats: after.seats }).every((k) => !avoid.has(k)), 'no old pair together');
    }
  });

  it('splits tables of four too, where blind shuffling rarely manages it', () => {
    const room = {
      desks: Array.from({ length: 7 }, (_, i) => ({ id: `t${i}`, shape: 'table', seats: 4, facing: 'up', x: i * 12, y: 0 })),
      seats: {}, objects: [], front: 'top',
    };
    for (let round = 0; round < 20; round += 1) {
      const before = seatAvoiding(room, kids(28), new Set());
      const avoid = neighbourPairs({ ...room, seats: before.seats });
      equal(avoid.size, 42, 'six pairs at each of seven tables');
      equal(seatAvoiding(room, kids(28), avoid).repeats, 0);
    }
  });

  it('leaves pupils already seated where they are', () => {
    const room = pairsRoom(3);
    room.seats = { 'd0#0': 'k0' };
    const out = seatAvoiding(room, ['k1', 'k2', 'k3', 'k4', 'k5'], new Set(['k0|k1']));
    equal(out.seats['d0#0'], 'k0');
    assert(out.seats['d0#1'] !== 'k1', 'k1 does not sit back beside k0');
    equal(out.placed.length, 5);
  });

  it('owns up when the room cannot avoid a repeat', () => {
    // One desk of two, the same two children: they can only sit together.
    const room = pairsRoom(1);
    equal(seatAvoiding(room, ['k0', 'k1'], new Set(['k0|k1'])).repeats, 1);
  });

  // ---- the teacher's seating rules ----

  const { _cleanRules: cleanRules, _pruneRules: pruneRules, _addRule: addRule, _brokenRules: brokenRules } = seatingDef;
  const tablesRoom = (n, seats = 4) => ({
    desks: Array.from({ length: n }, (_, i) => ({ id: `t${i}`, shape: 'table', seats, facing: 'up', x: i * 14, y: 0 })),
    seats: {}, objects: [], front: 'top',
  });
  const deskOf = (seats, kid) => { const k = Object.keys(seats).find((x) => seats[x] === kid); return k ? k.split('#')[0] : null; };
  const countAt = (seats, desk) => Object.keys(seats).filter((k) => k.startsWith(`${desk}#`)).length;

  it('keeps pupils who can’t sit together apart, with everyone seated', () => {
    for (let round = 0; round < 30; round += 1) {
      const room = pairsRoom(12);
      const apart = [['k0', 'k1'], ['k0', 'k2'], ['k1', 'k2'], ['k3', 'k4'], ['k5', 'k6'], ['k7', 'k8'], ['k9', 'k10']];
      const out = seatAvoiding(room, kids(24), new Set(), { rules: { apart } });
      equal(out.broken, []);
      equal(Object.keys(out.seats).length, 24, 'everybody seated');
      for (const [a, b] of apart) assert(deskOf(out.seats, a) !== deskOf(out.seats, b), `${a} and ${b} apart`);
    }
  });

  it('sits pairs and groups who need to be together at one desk', () => {
    for (let round = 0; round < 20; round += 1) {
      const room = tablesRoom(7);
      const together = [['k0', 'k1', 'k2'], ['k3', 'k4'], ['k5', 'k6', 'k7', 'k8']];
      const out = seatAvoiding(room, kids(26), new Set(), { rules: { together } });
      equal(out.broken, [], 'every group kept');
      for (const g of together) equal(new Set(g.map((k) => deskOf(out.seats, k))).size, 1, g.join(','));
      equal(Object.keys(out.seats).length, 26);
    }
  });

  it('puts a pupil fixed to a desk at that desk', () => {
    for (let round = 0; round < 20; round += 1) {
      const room = pairsRoom(12);
      const out = seatAvoiding(room, kids(20), new Set(), { rules: { fixed: { k3: 'd7', k9: 'd7', k11: 'd0' } } });
      equal(out.broken, []);
      equal(deskOf(out.seats, 'k3'), 'd7');
      equal(deskOf(out.seats, 'k9'), 'd7');
      equal(deskOf(out.seats, 'k11'), 'd0');
    }
  });

  it('fills a desk marked always full, and leaves a desk’s spare seats empty', () => {
    for (let round = 0; round < 20; round += 1) {
      const room = tablesRoom(4);   // 16 seats
      room.desks[0].full = true;
      room.desks[1].empty = 4;      // keep the whole table free
      const out = seatAvoiding(room, kids(10), new Set(), { rules: {} });
      equal(out.broken, []);
      equal(countAt(out.seats, 't0'), 4, 'full');
      equal(countAt(out.seats, 't1'), 0, 'kept empty');
      equal(Object.keys(out.seats).length, 10);
    }
  });

  it('still seats everyone when the empty seats asked for are needed, and says so', () => {
    const room = pairsRoom(3);
    room.desks[0].empty = 1;
    const out = seatAvoiding(room, kids(6), new Set(), { rules: {} });
    equal(Object.keys(out.seats).length, 6, 'nobody left standing beside a free chair');
    equal(out.broken.map((b) => b.kind), ['empty']);
  });

  it('owns up when the rules cannot all be kept, and seats as well as it can', () => {
    const room = pairsRoom(1);
    const out = seatAvoiding(room, ['k0', 'k1'], new Set(), { rules: { apart: [['k0', 'k1']] } });
    equal(Object.keys(out.seats).length, 2);
    equal(out.broken.map((b) => `${b.kind}:${b.ids.join('|')}`), ['apart:k0|k1']);
    // A group bigger than any desk: kept in as few pieces as the room allows.
    const big = seatAvoiding(pairsRoom(6), kids(12), new Set(), { rules: { together: [['k0', 'k1', 'k2']] } });
    equal(big.broken.length, 1);
    equal(big.broken[0].weight, 1, 'two pieces, not three');
  });

  it('puts the teacher’s rules before last time’s neighbours, and keeps both when it can', () => {
    for (let round = 0; round < 20; round += 1) {
      const room = pairsRoom(12);
      const before = seatAvoiding(room, kids(24), new Set());
      const avoid = neighbourPairs({ ...room, seats: before.seats });
      const [a, b] = Object.values(before.seats).length ? [before.seats['d0#0'], before.seats['d0#1']] : [];
      const out = seatAvoiding(room, kids(24), avoid, { rules: { together: [[a, b]] } });
      equal(deskOf(out.seats, a), deskOf(out.seats, b), 'last time’s pair the teacher wants together stays together');
      equal(out.repeats, 0, 'and that is not counted as a repeat; nobody else repeats');
    }
  });

  it('leaves pupils already seated where they are when there are rules', () => {
    const room = pairsRoom(3);
    room.seats = { 'd0#0': 'k0' };
    const out = seatAvoiding(room, ['k1', 'k2', 'k3', 'k4', 'k5'], new Set(), { rules: { apart: [['k0', 'k1']], together: [['k2', 'k3']] } });
    equal(out.seats['d0#0'], 'k0');
    equal(out.broken, []);
    equal(out.placed.length, 5);
  });

  it('rules in a room that cannot hold them all stay quick', () => {
    const room = tablesRoom(8);
    const apart = [];
    for (let i = 0; i < 30; i += 1) apart.push([`k${i}`, `k${(i * 7 + 3) % 30}`]);
    const t = Date.now();
    seatAvoiding(room, kids(30), new Set(), { rules: { apart, together: [['k0', 'k3', 'k6', 'k9', 'k12']] } });
    assert(Date.now() - t < 4000, `took ${Date.now() - t}ms`);
  });

  it('reads stored rules defensively', () => {
    equal(cleanRules(null), { apart: [], together: [], fixed: {} });
    const r = cleanRules({ apart: [['a', 'b'], ['b', 'a'], ['a', 'a'], 'x', [1, 2]], together: [['a', 'c', 'c'], ['c', 'd'], ['e']], fixed: { a: 'd1', b: 7 } });
    equal(r.apart, [['a', 'b']], 'one copy of a pair, never yourself');
    equal(r.together, [['a', 'c']], 'a pupil in one group only; a group of one is nothing');
    equal(r.fixed, { a: 'd1' });
  });

  it('prunes rules only against a roster it actually got', () => {
    const r = { apart: [['a', 'b'], ['a', 'gone']], together: [['a', 'c', 'gone'], ['gone', 'b']], fixed: { gone: 'd1', a: 'd2' } };
    equal(pruneRules(r, [], false), cleanRules(r), 'silence is not an empty class');
    const kept = pruneRules(r, ['a', 'b', 'c'], true);
    equal(kept.apart, [['a', 'b']]);
    equal(kept.together, [['a', 'c']], 'a group left with one member goes');
    equal(kept.fixed, { a: 'd2' });
  });

  it('refuses rules that contradict each other, and joins groups that meet', () => {
    const r = cleanRules({});
    equal(addRule(r, 'together', ['a', 'b']), '');
    equal(addRule(r, 'together', ['b', 'c']), '');
    equal(r.together.length, 1);
    equal(new Set(r.together[0]), new Set(['a', 'b', 'c']));
    assert(addRule(r, 'apart', ['a', 'c']), 'cannot keep apart two who must sit together');
    equal(addRule(r, 'apart', ['a', 'd']), '');
    assert(addRule(r, 'apart', ['d', 'a']), 'not twice');
    assert(addRule(r, 'together', ['d', 'b']), 'cannot put d with a’s group');
    assert(addRule(r, 'apart', ['a', 'a']), 'not with themselves');
  });

  it('counts a desk rule broken only by how much', () => {
    const room = pairsRoom(2);
    room.desks[0].full = true;
    equal(brokenRules(room.desks, { 'd0#0': 'a' }, null).map((b) => `${b.kind}:${b.weight}`), ['full:1']);
  });

  it('never puts the rules on the plan Signify Learning draws', () => {
    const room = { ...pairsRoom(2), rules: { apart: [['k0', 'k1']] } };
    const drawn = JSON.stringify(seatingDef._drawPlan(room, {}));
    assert(!/apart|together|fixed/.test(drawn), drawn);
  });

  // ---- furniture: turned, coloured, ready made ----

  it('keeps a turned object inside the walls', () => {
    const { _objectBox: box, _fitObject: fit } = seatingDef;
    const door = fit({ shape: 'strip', x: 0, y: 4, w: 12, h: 2, angle: 90 });
    const b = box(door);
    assert(b.x >= 0 && b.y >= 0, `inside: ${JSON.stringify(b)}`);
    equal(Math.round(b.w), 2, 'a strip on its side is two cells wide');
    const slant = fit({ shape: 'rect', x: 40, y: 28, w: 8, h: 4, angle: 30 });
    const sb = box(slant);
    assert(sb.x + sb.w <= 48 + 1e-9 && sb.y + sb.h <= 32 + 1e-9, `inside: ${JSON.stringify(sb)}`);
    equal(fit({ shape: 'rect', x: 1, y: 1, w: 2, h: 2, angle: 720 }).angle, undefined, 'a full turn is straight');
    equal(fit({ shape: 'rect', x: 1, y: 1, w: 2, h: 2, angle: -15 }).angle, 345);
  });

  it('draws the class’s view of a turned, coloured object the other way round', () => {
    const p = { desks: [], seats: {}, front: 'top', objects: [{ id: 'o1', shape: 'rect', kind: 'sink', colour: 'teal', x: 2, y: 3, w: 4, h: 3, angle: 30 }] };
    const mine = seatingDef._drawPlan(p, {}).objects[0];
    const theirs = seatingDef._drawPlan(p, { flipped: true }).objects[0];
    equal([mine.angle, mine.kind, mine.colour], [30, 'sink', 'teal']);
    equal(theirs.angle, 330);
    equal(theirs.x, 48 - 2 - 4);
    equal(seatingDef._drawPlan({ ...p, objects: [{ ...p.objects[0], colour: '#ff00ff', kind: 'rocket' }] }, {}).objects[0].colour, null, 'nothing off the palette');
  });

  it('has a ready-made catalogue with sizes, labels and drawings', () => {
    const kinds = seatingDef._KINDS;
    for (const k of ['door', 'whiteboard', 'teacher', 'computer', 'bookshelf', 'window', 'sink', 'cabinet', 'rug']) {
      assert(kinds[k], k);
      assert(kinds[k].label && kinds[k].w > 0 && kinds[k].h > 0 && /<path|<rect/.test(kinds[k].art), k);
      assert(['rect', 'circle', 'strip'].includes(kinds[k].shape), `${k} is a shape every reader can draw`);
    }
    const hues = new Set(seatingDef._COLOURS.filter((c) => !c.soft).map((c) => c.key));
    for (const [k, v] of Object.entries(kinds)) if (v.colour) assert(hues.has(v.colour), `${k}'s colour is the desk's own`);
  });
});

// ===================================================================
describe('room templates', () => {
  let saved;

  const room = {
    name: '  Room 12  ',
    front: 'left',
    desks: [
      { id: 'd1', shape: 'row', seats: 2, facing: 'left', x: 3, y: 4 },
      { id: 'd2', shape: 'round', seats: 6, facing: 'up', x: 20, y: 10 },
    ],
    objects: [{ id: 'o1', shape: 'strip', label: '  Door  ', x: 0, y: 0, w: 2, h: 12 }],
  };

  it('saves the furniture', () => {
    saved = templates.create(alice, room);
    equal(saved.name, 'Room 12', 'the name is tidied');
    equal(saved.front, 'left', 'which wall the board is on comes too');
    equal(saved.desks.length, 2);
    equal(saved.objects[0].label, 'Door');
  });

  it('never carries a pupil', () => {
    // The separation is the point: a template is reusable across classes
    // *because* nobody is in it, and it can be kept indefinitely for the
    // same reason.
    assert(!('seats' in saved), 'no seating map on the template itself');
    // A desk's own `seats` is a COUNT of chairs, which is furniture. What
    // must never appear is anybody sitting in one.
    assert(saved.desks.every((d) => typeof d.seats === 'number'), 'a desk’s seats is a number of chairs');
    const asText = JSON.stringify(saved);
    assert(!/studentKey|studentName|"students"/.test(asText), 'nothing pupil-shaped anywhere in it');
  });

  it('refuses an empty room', () => {
    throws(() => templates.create(alice, { name: 'Nothing', desks: [], objects: [] }));
  });

  it('drops furniture it does not know how to draw', () => {
    const odd = templates.create(alice, {
      name: 'Odd',
      desks: [{ shape: 'trapezoid', seats: 4 }, { shape: 'row', seats: 3, facing: 'up', x: 1, y: 1 }],
      objects: [{ shape: 'hexagon', label: 'nope' }, { shape: 'circle', x: 2, y: 2, w: 5, h: 5 }],
    });
    equal(odd.desks.length, 1, 'only the desk shape the client can draw');
    equal(odd.objects.length, 1, 'and only the object shape it can draw');
    templates.remove(alice, odd.id);
  });

  it('pulls impossible geometry back into range', () => {
    const wild = templates.create(alice, {
      name: 'Wild',
      desks: [{ shape: 'row', seats: 99, facing: 'sideways', x: -40, y: 9999 }],
      objects: [],
    });
    const d = wild.desks[0];
    assert(d.seats <= 12 && d.seats >= 1, 'seats are capped');
    equal(d.facing, 'up', 'an unknown facing falls back');
    assert(d.x >= 0 && d.y >= 0, 'no negative corners');
    templates.remove(alice, wild.id);
  });

  it('keeps an object’s kind, colour and turn, and a desk’s seat rule', () => {
    const t = templates.create(alice, {
      name: 'Turned',
      desks: [{ id: 'a', shape: 'table', seats: 4, facing: 'up', x: 1, y: 1, full: true },
        { id: 'b', shape: 'row', seats: 2, facing: 'up', x: 10, y: 1, empty: 2 },
        { id: 'c', shape: 'row', seats: 2, facing: 'up', x: 20, y: 1, empty: 9, full: 'yes' }],
      objects: [{ shape: 'strip', kind: 'door', colour: 'teal', label: 'Door', x: -5, y: 4.5, w: 12, h: 2, angle: 90 },
        { shape: 'rect', kind: '<img>', colour: 'url(x)', x: 1, y: 1, w: 3, h: 3, angle: 'lots' }],
      apart: [['s1', 's2']],
    });
    equal([t.desks[0].full, t.desks[0].empty], [true, undefined]);
    equal(t.desks[1].empty, 2);
    equal([t.desks[2].full, t.desks[2].empty], [undefined, 2], 'capped at the seats it has');
    const [door, odd] = t.objects;
    equal([door.kind, door.colour, door.angle, door.x, door.y], ['door', 'teal', 90, -5, 4.5]);
    equal([odd.kind, odd.colour, odd.angle], [undefined, undefined, undefined], 'nothing that is not a name');
    assert(!/apart|s1/.test(JSON.stringify(t)), 'no pupil rule ever goes into a saved room');
    templates.remove(alice, t.id);
  });

  it('updates a saved room in place, keeping its name, for its owner only', () => {
    const t = templates.create(alice, { name: 'Lab 4', front: 'top', desks: [{ shape: 'row', seats: 2, facing: 'up', x: 1, y: 1 }], objects: [] });
    const u = templates.update(alice, t.id, { front: 'left', desks: [{ shape: 'table', seats: 6, facing: 'left', x: 4, y: 4, full: true }],
      objects: [{ shape: 'rect', kind: 'sink', colour: 'blue', x: 2, y: 2, w: 4, h: 3, angle: 15 }], seats: { 'x#0': 's_ava' } });
    equal([u.id, u.name, u.front, u.desks[0].seats, u.desks[0].full, u.objects[0].kind, u.objects[0].angle], [t.id, 'Lab 4', 'left', 6, true, 'sink', 15]);
    assert(!('seats' in u), 'still never a pupil in it');
    equal(templates.listFor(alice).filter((x) => x.name === 'Lab 4').length, 1, 'one room, not two');
    equal(templates.update(bruno, t.id, { desks: [{ shape: 'row', seats: 1 }] }), null, 'not Bruno’s to change');
    throws(() => templates.update(alice, t.id, { desks: [], objects: [] }), 'an empty room never replaces a saved one');
    equal(templates.get(alice, t.id).desks[0].seats, 6, 'and the saved one is untouched by that');
    templates.remove(alice, t.id);
  });

  it('is private to the teacher who saved it', () => {
    equal(templates.get(bruno, saved.id), null, 'not Bruno’s to read');
    equal(templates.rename(bruno, saved.id, 'Mine'), null, 'nor to rename');
    equal(templates.remove(bruno, saved.id), false, 'nor to delete');
    equal(templates.listFor(bruno).length, 0);
    equal(templates.listFor(alice).length, 1);
  });

  it('renames, and deletes on the owner’s say-so', () => {
    equal(templates.rename(alice, saved.id, 'Room 12 — exams').name, 'Room 12 — exams');
    equal(templates.remove(alice, saved.id), true);
    equal(templates.listFor(alice).length, 0);
  });
});

// ===================================================================
// The packing rules, loaded into a stub of just enough browser.
describe('the grid', () => {
  const geom = loadGeometry();
  const box = (x, y, w, h, id) => ({ id: id || `${x},${y}`, x, y, w, h });

  it('knows when two cards overlap', () => {
    assert(geom.hits(box(0, 0, 4, 4), box(2, 2, 4, 4)), 'these overlap');
    assert(!geom.hits(box(0, 0, 4, 4), box(4, 0, 4, 4)), 'side by side do not');
    assert(!geom.hits(box(0, 0, 4, 4), box(0, 4, 4, 4)), 'nor stacked');
  });

  it('pushes whatever is in the way downwards', () => {
    const dragged = box(0, 0, 4, 4, 'dragged');
    const other = box(0, 0, 4, 4, 'other');
    const items = [dragged, other];
    geom.resolve(items, dragged);
    equal(dragged.y, 0, 'the card under the cursor never moves');
    assert(other.y >= 4, 'the other one gets out of the way');
    assert(!geom.hits(dragged, other), 'and nothing overlaps afterwards');
  });

  it('settles rather than shuffling for ever', () => {
    const items = Array.from({ length: 12 }, (_, i) => box(0, 0, 4, 4, `i${i}`));
    geom.resolve(items, items[0]);
    for (let a = 0; a < items.length; a += 1) {
      for (let b = a + 1; b < items.length; b += 1) {
        assert(!geom.hits(items[a], items[b]), `${items[a].id} and ${items[b].id} still overlap`);
      }
    }
  });

  it('closes the gap when a card is taken away', () => {
    const items = [box(0, 0, 4, 4, 'top'), box(0, 9, 4, 4, 'bottom')];
    geom.compact(items);
    equal(items[1].y, 4, 'the lower card rises to meet the one above');
  });

  it('does not pull a card up through another one', () => {
    const items = [box(0, 0, 6, 4, 'wide'), box(2, 8, 4, 4, 'below')];
    geom.compact(items);
    equal(items[1].y, 4, 'it stops under the wide one, not beside it');
  });

  it('finds the first free place for a new card', () => {
    const items = [box(0, 0, 8, 4)];
    equal(geom.findSpot(items, 4, 4), { x: 8, y: 0 }, 'beside it, on the same row');
    equal(geom.findSpot(items, 6, 4), { x: 0, y: 4 }, 'or underneath when it will not fit');
  });

  it('never places a new card off the right-hand edge', () => {
    const items = [box(0, 0, 12, 4)];
    const spot = geom.findSpot(items, 5, 3);
    assert(spot.x + 5 <= 12, 'inside the grid');
  });
});

// ===================================================================
describe('what a video is called', () => {
  const video = require('../server/video');
  const realFetch = global.fetch;

  const okReply = (body) => ({ ok: true, status: 200, json: async () => body });

  it('reads the title and the channel', async () => {
    let asked = null;
    global.fetch = async (url) => { asked = String(url); return okReply({ title: '  How volcanoes  form ', author_name: 'Geology Class' }); };
    try {
      const found = await video.titleFor('dQw4w9WgXcQ');
      equal(found.title, 'How volcanoes form', 'tidied on the way through');
      equal(found.channel, 'Geology Class');
      assert(asked.startsWith('https://www.youtube.com/oembed?'), 'asked oEmbed, not the Data API');
      assert(asked.includes('dQw4w9WgXcQ'), 'for that video');
    } finally { global.fetch = realFetch; }
  });

  it('never puts anything but an id in the outgoing URL', async () => {
    let asked = false;
    global.fetch = async () => { asked = true; return okReply({ title: 'nope' }); };
    try {
      for (const bad of ['', 'short', '../../etc/passwd', 'dQw4w9WgXcQ&x=1', null]) {
        equal(await video.titleFor(bad), null, `${bad} should not be looked up`);
      }
      equal(asked, false, 'and none of them reached the network');
    } finally { global.fetch = realFetch; }
  });

  it('says nothing rather than failing when YouTube will not answer', async () => {
    global.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });
    try { equal(await video.titleFor('aaaaaaaaaaa'), null, 'a private video has no title here'); }
    finally { global.fetch = realFetch; }

    global.fetch = async () => { throw new Error('network is down'); };
    try { equal(await video.titleFor('bbbbbbbbbbb'), null, 'and neither does an unreachable one'); }
    finally { global.fetch = realFetch; }
  });

  it('asks once and remembers, because a title does not change', async () => {
    let asked = 0;
    global.fetch = async () => { asked += 1; return okReply({ title: 'Tides', author_name: 'Sea' }); };
    try {
      await video.titleFor('ccccccccccc');
      await video.titleFor('ccccccccccc');
      equal(asked, 1, 'the second one came from the cache');
    } finally { global.fetch = realFetch; }
  });
});

// ===================================================================
describe('a YouTube link', () => {
  const video = loadWidget('video');
  const id = video._videoId;
  const at = video._startAt;

  it('finds the video in whatever was pasted', () => {
    const want = 'dQw4w9WgXcQ';
    for (const link of [
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&index=2',
      'https://m.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ',
      'https://youtu.be/dQw4w9WgXcQ?t=90',
      'https://www.youtube.com/embed/dQw4w9WgXcQ',
      'https://www.youtube.com/shorts/dQw4w9WgXcQ',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
      'youtube.com/watch?v=dQw4w9WgXcQ',
      '  dQw4w9WgXcQ  ',
    ]) equal(id(link), want, `did not read ${link}`);
  });

  it('refuses anything that is not a YouTube video', () => {
    // The point of parsing to an ID rather than passing a URL through: only
    // eleven characters of YouTube's own alphabet ever reach the iframe, so
    // there is no pasted string that becomes a frame of somewhere else.
    for (const bad of [
      '', '   ', 'not a link',
      'https://example.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ',
      'javascript:alert(1)',
      'https://www.youtube.com/watch?v=../../etc/passwd',
      'https://www.youtube.com/channel/UCabcdefghijk',
      'https://youtu.be/short',
    ]) equal(id(bad), '', `${bad} should not have been accepted`);
  });

  it('picks up where the teacher meant it to start', () => {
    equal(at('https://youtu.be/dQw4w9WgXcQ?t=90'), 90);
    equal(at('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1h2m3s'), 3723);
    equal(at('https://www.youtube.com/watch?v=dQw4w9WgXcQ&start=45'), 45);
    equal(at('https://youtu.be/dQw4w9WgXcQ'), 0, 'no marker means the beginning');
    equal(at('nonsense'), 0);
  });
});

// ===================================================================
describe('what a signed-out visitor may ask of the server', () => {
  const req = (xff, remote = '10.0.0.1') => ({ headers: xff ? { 'x-forwarded-for': xff } : {}, socket: { remoteAddress: remote } });
  const res = () => { const r = { code: 200 }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; return r; };

  it('gives a visitor enough for a lesson, then stops', () => {
    visitors._reset();
    const t = 1_000_000;
    for (let i = 0; i < visitors.LIMIT; i += 1) equal(visitors.allow(req('1.2.3.4'), res(), 'weather', t), true);
    const r = res();
    equal(visitors.allow(req('1.2.3.4'), r, 'weather', t), false, 'one more is refused');
    equal(r.code, 429);
  });

  it('starts again once the window has passed', () => {
    visitors._reset();
    const t = 2_000_000;
    for (let i = 0; i <= visitors.LIMIT; i += 1) visitors.allow(req('5.6.7.8'), res(), 'video', t);
    equal(visitors.allow(req('5.6.7.8'), res(), 'video', t + visitors.WINDOW_MS + 1), true);
  });

  it('keeps each lookup and each address on its own allowance', () => {
    visitors._reset();
    const t = 3_000_000;
    for (let i = 0; i <= visitors.LIMIT; i += 1) visitors.allow(req('9.9.9.9'), res(), 'weather', t);
    equal(visitors.allow(req('9.9.9.9'), res(), 'video', t), true, 'weather used up does not use up video');
    equal(visitors.allow(req('8.8.8.8'), res(), 'weather', t), true, 'nor anybody else');
  });

  it('believes the address the proxy saw, not one the caller wrote', () => {
    // A client can put anything at the front of X-Forwarded-For. The edge
    // appends what it actually saw, so the last entry is the one to trust —
    // otherwise a scraper gets a fresh allowance by inventing an address.
    equal(visitors.addressOf(req('6.6.6.6, 203.0.113.9')), '203.0.113.9');
    equal(visitors.addressOf(req('')), '10.0.0.1', 'and falls back to the socket');
  });
});

// ===================================================================
describe("a visitor's class lists, kept in the browser", () => {
  const local = loadLocalApi();

  it('saves and updates a visitor’s room with colours, turns and desk rules', async () => {
    const store = local.make(memoryStorage());
    const t = await store.api.saveTemplate({ name: 'Lab', front: 'left',
      desks: [{ id: 'a', shape: 'table', seats: 4, x: 1, y: 1, full: true }],
      objects: [{ shape: 'strip', kind: 'door', colour: 'teal', x: -5, y: 4.5, w: 12, h: 2, angle: 90 }] });
    equal([t.desks[0].full, t.objects[0].kind, t.objects[0].colour, t.objects[0].angle, t.objects[0].x], [true, 'door', 'teal', 90, -5]);
    const u = await store.api.updateTemplate(t.id, { front: 'top', desks: [{ id: 'b', shape: 'row', seats: 2, x: 3, y: 3, empty: 1 }], objects: [] });
    equal([u.id, u.name, u.front, u.desks.length, u.desks[0].empty, u.objects.length], [t.id, 'Lab', 'top', 1, 1, 0]);
    equal((await store.api.templates()).templates.length, 1, 'updated in place, not saved twice');
    let threw = false;
    try { await store.api.updateTemplate(t.id, { desks: [], objects: [] }); } catch { threw = true; }
    assert(threw, 'an empty room does not wipe a saved one');
  });

  it('answers in the same shapes as the server', async () => {
    const store = local.make(memoryStorage());
    const list = await store.api.createList('  4B   Maths ', ['Ava B.', { name: 'Leo F.' }, '', '  ']);
    equal(list.name, '4B Maths');
    equal(list.students.length, 2, 'blank names are dropped');
    const { classes, signifyOk } = await store.api.classes();
    equal(signifyOk, true);
    equal(classes[0].key, `list:${list.id}`, 'keyed as list:<id>, like the server');
    equal(classes[0].size, 2);
    const members = await store.api.members(classes[0].key);
    equal(members.students.map((x) => x.name).join(','), 'Ava B.,Leo F.');
  });

  it('keeps a pupil the same pupil when a name is corrected', async () => {
    // Seats and groups are attached to the pupil's id, so fixing a spelling
    // must not quietly unseat them.
    const store = local.make(memoryStorage());
    const list = await store.api.createList('7C', ['Jon S.']);
    const id = list.students[0].id;
    const after = await store.api.updateList(list.id, { students: [{ id, name: 'John S.' }] });
    equal(after.students[0].id, id);
    equal(after.students[0].name, 'John S.');
  });

  it('refuses a list that is not there, the way the server does', async () => {
    const store = local.make(memoryStorage());
    let status = 0;
    try { await store.api.members('list:nope'); } catch (e) { status = e.status; }
    equal(status, 404);
  });

  it('clears everything a visitor kept after thirty days unopened', async () => {
    // On a shared classroom computer, a list of children's names should not
    // outlive the teacher who typed it.
    let now = 1_000_000_000;
    const storage = memoryStorage();
    const store = local.make(storage, () => now);
    await store.api.createList('Year 3', ['Mia D.']);
    storage.setItem('desk:guest-board:v4', '{}');
    storage.setItem('desk:something-else', 'kept');

    now += 29 * 24 * 3600 * 1000;
    equal(store.expireIfStale(), false, 'twenty-nine days is fine');
    now += 31 * 24 * 3600 * 1000;
    equal(store.expireIfStale(), true, 'thirty-one days since last opened is not');
    equal((await store.api.classes()).classes.length, 0, 'the lists are gone');
    equal(storage.getItem('desk:guest-board:v4'), null, 'and so is the board');
    equal(storage.getItem('desk:something-else'), 'kept', "but nothing that is not the visitor's");
  });

  it('counts opening the desk as using it', () => {
    let now = 2_000_000_000;
    const storage = memoryStorage();
    const store = local.make(storage, () => now);
    store.expireIfStale();                        // first visit, timers only
    now += 20 * 24 * 3600 * 1000; store.expireIfStale();
    now += 20 * 24 * 3600 * 1000;
    equal(store.expireIfStale(), false, 'forty days old, but opened twenty days ago');
  });

  it('makes an example class of twenty different made-up children', () => {
    const names = local.exampleNames(20);
    equal(names.length, 20);
    equal(new Set(names.map((n) => n.split(' ')[0])).size, 20, 'no first name twice');
    // First name and an initial — the form the class-list editor suggests,
    // so the example teaches the habit instead of contradicting it.
    equal(names.every((n) => /^[A-Z][a-z]+ [A-Z]\.$/.test(n)), true, names.join(', '));
  });

  it('gives a visitor the example once, and never offers it for their account', async () => {
    const storage = memoryStorage();
    const store = local.make(storage);
    const first = store.seedExample(local.exampleNames(20));
    equal(first.students.length, 20);
    equal(store.seedExample(local.exampleNames(20)), null, 'not twice');

    // Made-up names must not be offered for moving into a real account.
    equal(store.lists().length, 0);
    equal(store.hasLists(), false);

    // Deleted, it stays deleted — the visitor decided they did not want it.
    await store.api.deleteList(first.id);
    equal(store.seedExample(local.exampleNames(20)), null);
    equal((await store.api.classes()).classes.length, 0);
  });

  it('treats an example the visitor has made their own as theirs', async () => {
    const store = local.make(memoryStorage());
    const ex = store.seedExample(local.exampleNames(20));
    await store.api.updateList(ex.id, { name: 'My 3B' });
    equal(store.lists().length, 1, 'renamed, it is offered for keeping');
  });

  it('does not add an example to a desk that already has lists', async () => {
    const store = local.make(memoryStorage());
    await store.api.createList('Real class', ['Ada L.']);
    equal(store.seedExample(local.exampleNames(20)), null);
  });

  it('saves groups and rooms with the same limits as an account', async () => {
    const store = local.make(memoryStorage());
    let refusedEmpty = false;
    try { await store.api.saveGrouping({ groups: [] }); } catch { refusedEmpty = true; }
    equal(refusedEmpty, true);
    const g = await store.api.saveGrouping({ classKey: 'list:x', groups: [{ label: 'A', members: [{ key: 's1', name: 'Ava' }] }] });
    equal((await store.api.groupings('list:x')).groupings[0].id, g.id);
    const room = await store.api.saveTemplate({ name: 'Room 12', desks: [{ shape: 'table', seats: 4, x: 3, y: 2 }, { shape: 'sofa' }] });
    equal(room.desks.length, 1, 'an unknown desk shape is dropped');
  });
});

// ===================================================================
describe("bringing a visitor's desk into an account", () => {
  const { carryOver } = loadLocalApi();
  const { below, MAX_ITEMS } = loadGeometry();
  const defs = { notes: { size: { w: 4, h: 4 }, min: { w: 2, h: 3 } }, seating: { size: { w: 6, h: 6 }, min: { w: 4, h: 5 } }, timer: { size: { w: 3, h: 4 }, min: { w: 2, h: 3 } } };
  const defOf = (t) => defs[t] || null;
  const moved = new Map([['list_real', { id: 'list_NEW', students: new Map([['s_ada', 's_ADA'], ['s_ben', 's_BEN']]) }]]);

  it('rewrites a seating plan to the new list and the same children', () => {
    const [seat] = carryOver([{ id: 'g_seating', type: 'seating', x: 0, y: 0, w: 6, h: 6, state: {
      classKey: 'list:list_real',
      plans: { 'list:list_real': { seats: { d1a: 's_ada', d1b: 's_ben' } }, 'list:list_example': { seats: { d1a: 's_zed' } } },
    } }], { moved });
    equal(seat.state.classKey, 'list:list_NEW');
    equal(JSON.stringify(Object.keys(seat.state.plans)), '["list:list_NEW"]', "the example class's plan stays behind");
    equal(seat.state.plans['list:list_NEW'].seats.d1b, 's_BEN', 'the same child in the same seat');
  });

  it('brings a seating plan’s rules across with the same children', () => {
    const [seat] = carryOver([{ id: 'w_s', type: 'seating', state: {
      classKey: 'list:list_real',
      plans: { 'list:list_real': { seats: {} } },
      rules: { 'list:list_real': { apart: [['s_ada', 's_ben']], together: [], fixed: { s_ada: 'd1' } }, 'list:list_example': { apart: [['s_zed', 's_yan']] } },
    } }], { moved });
    equal(seat.state.rules, { 'list:list_NEW': { apart: [['s_ADA', 's_BEN']], together: [], fixed: { s_ADA: 'd1' } } });
  });

  it('never brings the example class’s pupils into an account', () => {
    const out = carryOver([
      { id: 'g_groups', type: 'groups', state: { classKey: 'list:list_example', groups: [{ members: [{ key: 's_zed', name: 'Zed Q.' }] }] } },
      { id: 'w_mine', type: 'groups', state: { classKey: 'list:list_example', groups: [{ members: [{ key: 's_zed', name: 'Zed Q.' }] }] } },
    ], { moved, worth: () => true });
    equal(out.length, 1, 'the starter copy stays behind; the one they added comes');
    equal(JSON.stringify(out[0].state), '{}', 'and it comes fresh, without the strangers in it');
  });

  it('leaves the untouched starter tools behind and brings what holds something', () => {
    const out = carryOver([
      { id: 'g_timer', type: 'timer', state: {} },
      { id: 'g_notes', type: 'notes', state: { text: 'Bring PE kit' } },
      { id: 'w_x1', type: 'timer', state: {} },
    ], { moved, worth: (i) => !!(i.state.text) });
    equal(out.map((i) => `${i.type}:${i.state.text || ''}`).join(','), 'notes:Bring PE kit,timer:');
  });

  it('adds tools under the desk without moving anything already on it', () => {
    const existing = [{ id: 'a', type: 'notes', x: 0, y: 0, w: 4, h: 4 }, { id: 'b', type: 'timer', x: 4, y: 2, w: 3, h: 6 }];
    const before = JSON.stringify(existing);
    const placed = below(existing, [
      { type: 'notes', x: 0, y: 9, w: 4, h: 4 }, { type: 'timer', x: 8, y: 20, w: 3, h: 4 }, { type: 'mystery', x: 0, y: 0, w: 2, h: 2 },
    ], defOf);
    equal(JSON.stringify(existing), before, 'the teacher’s own cards are untouched');
    equal(placed.length, 2, 'a tool this version does not know is left out');
    equal(Math.min(...placed.map((p) => p.y)), 8, 'starting where the desk ends');
    equal(placed[1].y, 8, 'and closed up among themselves');
    equal(new Set(placed.map((p) => p.id)).size, 2, 'with fresh ids of their own');
  });

  it('takes no more than the desk has room for', () => {
    const full = Array.from({ length: MAX_ITEMS - 1 }, (_, i) => ({ id: `x${i}`, type: 'timer', x: 0, y: i * 4, w: 3, h: 4 }));
    equal(below(full, [{ type: 'timer' }, { type: 'notes' }], defOf).length, 1);
  });
});

// ===================================================================
describe('the clock', () => {
  const clock = loadWidget('clock');
  it('starts digital, and moves an older clock with hands to digital once', () => {
    const fresh = {}; clock.init(fresh);
    equal(fresh.face, 'digital');
    const older = { face: 'analogue' }; clock.init(older);
    equal(older.face, 'digital', 'hands only because that used to be the default');
  });
  it('keeps hands that somebody chose', () => {
    const chosen = { face: 'analogue', facePicked: true }; clock.init(chosen);
    equal(chosen.face, 'analogue');
  });
});

// ===================================================================
describe('copying the groups', () => {
  const w = loadWidget('groups');
  const gs = [
    { label: 'Group A', members: [{ name: 'Ada' }, { name: 'Ben' }] },
    { label: 'Group B', members: [{ name: 'Cy <3' }] },
  ];
  it('pastes as headings and names in plain text', () => {
    equal(w._asText(gs, 'Science'), 'Science\n\nGroup A\n- Ada\n- Ben\n\nGroup B\n- Cy <3');
    equal(w._asText(gs, ''), 'Group A\n- Ada\n- Ben\n\nGroup B\n- Cy <3');
  });
  it('pastes as a table with a column per group, names escaped', () => {
    const h = w._asHtml(gs, 'Science');
    equal((h.match(/<tr>/g) || []).length, 3, 'a head row and two name rows');
    equal(h.includes('Cy &lt;3') && !h.includes('Cy <3'), true, 'escaped');
    equal(h.includes('<b>Science</b>'), true);
  });
});

// ===================================================================
describe('flashcards', () => {
  const fc = loadWidget('flashcards');
  const node = (id, parent, cards = 0) => ({ id, name: id, parent, cards: Array.from({ length: cards }, (_, i) => ({ id: `${id}${i}`, f: 'a', b: 'b', k: 0 })) });
  const tree = () => [node('class', null, 1), node('unit', 'class', 2), node('ch1', 'unit', 3), node('ch2', 'unit', 4), node('other', null, 5)];

  it('studying a set includes everything inside it', () => {
    equal(fc._treeIds(tree(), 'unit').sort(), ['ch1', 'ch2', 'unit']);
    equal(fc._cardsUnder(tree(), 'class').length, 1 + 2 + 3 + 4);
    equal(fc._cardsUnder(tree(), 'ch1').length, 3);
    equal(fc._cardsUnder(tree(), null).length, 15);
  });
  it('a set cannot move inside itself', () => {
    assert(!fc._canMove(tree(), 'class', 'ch1'));
    assert(!fc._canMove(tree(), 'unit', 'unit'));
    assert(fc._canMove(tree(), 'ch1', 'other'));
    assert(fc._canMove(tree(), 'ch1', null));
  });
  it('deleting a set takes what is inside it and nothing else', () => {
    equal(fc._removeTree(tree(), 'unit').map((n) => n.id), ['class', 'other']);
  });
  it('breadcrumbs run from the top down', () => {
    equal(fc._pathTo(tree(), 'ch2').map((n) => n.id), ['class', 'unit', 'ch2']);
  });
  it('pasted text: tab, comma and semicolon all split front from back', () => {
    equal(fc._parseCards('cat\tgato\ndog\tperro').cards, [{ f: 'cat', b: 'gato' }, { f: 'dog', b: 'perro' }]);
    equal(fc._parseCards('cat,gato\ndog,perro').cards.length, 2);
    equal(fc._parseCards('cat;gato\ndog;perro').sep, 'semi');
  });
  it('CSV quoting: commas, quotes and line breaks inside a cell survive', () => {
    const r = fc._parseCards('"Hello, world","He said ""hi""\nthen left"\nx,y');
    equal(r.cards[0], { f: 'Hello, world', b: 'He said "hi"\nthen left' });
    equal(r.cards.length, 2);
  });
  it('extra columns are joined back onto the back; one-sided lines are skipped and counted', () => {
    const r = fc._parseCards('mitosis, cell division, in body cells\njust one side\n\n');
    equal(r.cards, [{ f: 'mitosis', b: 'cell division, in body cells' }]);
    equal(r.skipped, 1);
  });
  it('a header row is recognised and left out', () => {
    const r = fc._parseCards('Term,Definition\na,b');
    assert(r.header);
    equal(r.cards.length, 1);
  });
  it('export then import returns the same cards', () => {
    const cards = [{ f: 'a, b', b: 'say "x"' }, { f: 'two\nlines', b: 'ok' }];
    equal(fc._parseCards(fc._toCsv(cards)).cards, cards);
  });
  it('a saved state is repaired: orphans go to the top, loops are cut, bad cards dropped', () => {
    const s = { nodes: [
      { id: 'a', name: 'A', parent: 'ghost', cards: [{ id: 'c1', f: 'x', b: 'y', k: 9 }, null, { id: 'c1', f: 'dup', b: 'dup' }] },
      { id: 'b', name: 'B', parent: 'c', cards: [] },
      { id: 'c', name: 'C', parent: 'b', cards: [] },
    ], at: 'gone' };
    fc._tidy(s);
    equal(s.nodes[0].parent, null);
    equal(s.nodes[0].cards.length, 1);
    equal(s.nodes[0].cards[0].k, 3);
    assert(s.nodes.some((n) => n.parent == null && (n.id === 'b' || n.id === 'c')), 'the loop was cut');
    equal(s.at, null);
    equal(s.opts.side, 'front');
  });
  it('the study queue honours shuffle off, only-learning and mixed sides', () => {
    const cards = [{ id: '1', k: 0 }, { id: '2', k: 3 }, { id: '3', k: 1 }];
    equal(fc._buildQueue(cards, { shuffle: false, side: 'front', weak: false }).map((q) => q.id), ['1', '2', '3']);
    equal(fc._buildQueue(cards, { shuffle: false, side: 'back', weak: true }).map((q) => `${q.id}${q.side}`), ['1back', '3back']);
    equal(new Set(fc._buildQueue(cards, { shuffle: true, side: 'mixed', weak: false }).map((q) => q.id)).size, 3);
  });
  it('a missed card comes back a few cards on, not straight away and not never', () => {
    equal(fc._reinsertAt(10), 3);
    equal(fc._reinsertAt(1), 1);
    equal(fc._reinsertAt(0), 0);
  });
  it('is on the student list and is open to visitors', () => {
    assert(fc.students === true);
    assert(fc.guest === true);
  });
});

// ===================================================================
describe('the colours tool', () => {
  const w = loadWidget('colours');
  const c = w._colour;
  it('reads the codes people type, in any common form', () => {
    equal(c.parse('#1F4FD1'), '#1f4fd1');
    equal(c.parse('1f4fd1'), '#1f4fd1');
    equal(c.parse('#abc'), '#aabbcc');
    equal(c.parse('rgb(31, 79, 209)'), '#1f4fd1');
    equal(c.parse('rgb(31 79 209)'), '#1f4fd1');
    equal(c.parse('hsl(0, 100%, 50%)'), '#ff0000');
  });
  it('refuses what is not a colour', () => {
    for (const bad of ['', 'blue-ish', '#12345', 'rgb(300, 0, 0)', 'hsl(10, 120%, 50%)', null]) equal(c.parse(bad), null, String(bad));
  });
  it('round-trips between HEX, RGB and HSL', () => {
    for (const hex of ['#ff0000', '#00ff00', '#0000ff', '#ffffff', '#000000', '#808080']) {
      equal(c.toHex(c.toRgb(hex)), hex, hex);
      equal(c.toHex(c.fromHsl(c.toHsl(hex))), hex, hex + ' via HSL');
    }
    equal(JSON.stringify(c.toHsl('#ff0000')), JSON.stringify({ h: 0, s: 100, l: 50 }));
  });
  it('finds the matching colours on the wheel', () => {
    equal(c.harmony('#ff0000', 'complementary').join(), '#ff0000,#00ffff');
    equal(c.harmony('#ff0000', 'triadic').join(), '#ff0000,#00ff00,#0000ff');
    equal(c.harmony('#ff0000', 'square').length, 4);
    equal(c.harmony('#ff0000', 'analogous').length, 3);
    equal(c.harmony('#ff0000', 'split').join(), '#ff0000,#00ff80,#007fff');
  });
  it('lays shades out dark to light with the colour itself among them', () => {
    const shades = c.harmony('#1f4fd1', 'shades');
    assert(shades.includes('#1f4fd1'), 'the colour is in its own shades');
    const l = shades.map((h) => c.toHsl(h).l);
    equal(JSON.stringify(l), JSON.stringify([...l].sort((a, b) => a - b)), 'dark to light');
  });
  it('measures contrast as WCAG does, and picks the text that reads', () => {
    equal(c.contrast('#000000', '#ffffff').toFixed(0), '21');
    equal(c.contrast('#777777', '#777777'), 1);
    equal(c.textOn('#f5c400'), '#201e1d');
    equal(c.textOn('#1f4fd1'), '#ffffff');
  });
  it('gives the three codes, upper-case HEX first', () => {
    equal(c.formats('#1f4fd1').map((f) => f.text).join(' | '), '#1F4FD1 | rgb(31, 79, 209) | hsl(224, 74%, 47%)');
  });
  it('makes random colours that are real colours, not mud or white', () => {
    let n = 0; const rand = () => ((n = (n * 9301 + 49297) % 233280) / 233280);
    for (let i = 0; i < 50; i++) {
      const { s, l } = c.toHsl(c.randomColour(rand));
      assert(s >= 45 && l >= 30 && l <= 70, `s ${s} l ${l}`);
    }
  });
  it('cleans up saved state it cannot use', () => {
    const s = { hex: 'nonsense', harmony: 'plaid', saved: ['#abc', 'x', '#123456', ...Array(20).fill('#000000')] };
    w.init(s);
    equal(s.mode, 'wheel', 'starts on the wheel');
    equal(s.sliders, 'rgb');
    equal(s.hex, '#1f4fd1');
    equal(s.harmony, 'complementary');
    equal(s.saved[0], '#aabbcc');
    assert(s.saved.length <= 12, 'twelve saved at most');
  });
  it('is open to visitors and to students', () => {
    equal(w.guest, true);
    equal(w.students, true);
  });
  it('round-trips through HSV, the wheel\'s own numbers', () => {
    for (const hex of ['#ff0000', '#1f4fd1', '#f5c400', '#0e7f89', '#ffffff', '#000000', '#808080']) equal(c.fromHsv(c.toHsv(hex)), hex, hex);
    const v = c.toHsv('#1f4fd1');
    assert(Math.abs(v.h - 223.9) < 0.2 && Math.abs(v.s - 85.2) < 0.2 && Math.abs(v.v - 82) < 0.2, JSON.stringify(v));
  });
  it('puts red at the top of the wheel, running clockwise, grey in the middle', () => {
    const top = c.wheelPoint(0, 100), right = c.wheelPoint(90, 100), mid = c.wheelPoint(200, 0);
    assert(Math.abs(top.x) < 1e-9 && Math.abs(top.y + 1) < 1e-9, 'red at the top');
    assert(Math.abs(right.x - 1) < 1e-9 && Math.abs(right.y) < 1e-9, 'yellow-green to the right');
    equal(Math.hypot(mid.x, mid.y), 0);
  });
  it('reads back the colour under any point of the wheel, and clamps past the rim', () => {
    for (const [h, sat] of [[0, 100], [45, 50], [200, 80], [330, 25]]) {
      const p = c.wheelPoint(h, sat), back = c.wheelAt(p.x, p.y);
      assert(Math.abs(back.h - h) < 1e-6 && Math.abs(back.s - sat) < 1e-6, `${h},${sat} came back ${back.h},${back.s}`);
    }
    equal(c.wheelAt(3, 0).s, 100);
  });
  it('names a colour, exactly or by the nearest name', () => {
    const red = c.nearestName('#ff0000');
    equal(red.name, 'red'); equal(red.exact, true);
    const near = c.nearestName('#4169e2');
    equal(near.name, 'royal blue'); equal(near.exact, true);
    const close = c.nearestName('#1f4fd1');
    equal(close.exact, false);
    assert(/blue/.test(close.name), close.name);
  });
  it('keeps one of each named colour, all valid', () => {
    const names = c.NAMES.map((n) => n.name);
    equal(new Set(names).size, names.length, 'no name twice');
    for (const n of c.NAMES) equal(c.parse(n.hex), n.hex, n.name);
    assert(c.NAMES.length > 130, 'the CSS list, near enough');
  });
});

// ===================================================================
describe('the word count', () => {
  const count = loadWidget('wordcount')._count;
  it('counts words, sentences and paragraphs', () => {
    const c = count('One two three. Four five!\n\nSix');
    equal(c.words, 6);
    equal(c.sentences, 3);
    equal(c.paragraphs, 2);
  });
  it('counts characters with and without spaces', () => {
    const c = count('a b\nc');
    equal(c.chars, 5);
    equal(c.charsNoSpaces, 3);
  });
  it('survives empty and whitespace-only text', () => {
    const c = count('  \n ');
    equal(c.words, 0);
    equal(c.sentences, 0);
    equal(c.paragraphs, 0);
    equal(count(null).words, 0);
  });
  it('reads 238 words in a minute', () => {
    equal(count(Array(238).fill('w').join(' ')).seconds, 60);
  });
});

describe('the passage grader', () => {
  const w = loadWidget('passage');
  const grade = w._grade;
  const R = (o = {}) => ({ punctuation: 'ignore', capitals: 'ignore', spelling: 'exact', ...o });
  const PSALM = 'The Lord is my shepherd; I shall not want.';

  it('counts a scripture reference as three points: book, chapter, verses', () => {
    const verse = 'Trust in the Lord. Proverbs 3: 7, 8';
    const r = grade(verse, 'trust in the lord proverbs 3:7,8', R());
    equal(r.total, 7, 'four words and the reference as three');
    equal(r.score, 7);
    equal(grade('Love one another. 1 John 3:11', 'love one another 1 john 3:11', R()).total, 6, 'a numbered book is one point');
    equal(grade('Song of Solomon 2:4', 'song of solomon 2:4', R()).total, 3, 'a book of several words is one point');
    equal(grade('Be kind. Eph 4:32', 'Be kind. Eph 4', R()).score, 4, 'missing verse costs one point');
  });

  it('sees through hidden characters when marking, and reports them', () => {
    const lord = 'The L\u043Erd is my sh\u200Bepherd, I shall not want.';
    const r = grade(PSALM, lord, R());
    equal(r.score, 9, 'a pasted word is still the right word');
    const seen = w._inspect(lord, r);
    equal(seen.hidden, 2, 'one letter from another alphabet, one invisible character');
    equal(w._inspect('The Lord is my shepherd I shall not want', grade(PSALM, 'The Lord is my shepherd I shall not want', R())).hidden, 0, 'typed text is clean');
    const swapped = grade(PSALM, 'The Lord is my shepherd, l shall not want.', R());
    equal(swapped.score, 9, 'an l for the I is the right word');
    equal(swapped.tally.lookalike, 1, 'and is reported');
    equal(w._inspect('x', swapped).looks, 1);
    const told = w._hiddenList(lord, r);
    equal(told.length, 2, 'each hidden character is listed');
    equal(`${told[0].before}[${told[0].ch}]${told[0].after}`, 'L[\u043E]rd', 'with the word it sits in');
    assert(/Cyrillic/.test(told[0].say) && /U\+043E/.test(told[0].say), 'and what it is');
    assert(told[1].invisible && told[1].before === 'sh' && /zero-width space/.test(told[1].say), 'an invisible one says where it is');
    const swap = w._hiddenList('x', swapped);
    assert(swap.length === 1 && /small l where the passage has a capital I/.test(swap[0].say), 'a swapped letter is named');
  });

  it('makes versions that read the same, differ in characters, and trace back', () => {
    const text = 'Trust in the Lord with all your heart and lean not on your own understanding. Proverbs 3:5';
    const a = w._makeCopy(text, 11, 'medium');
    const b = w._makeCopy(text, 11, 'medium');
    const c = w._makeCopy(text, 12, 'medium');
    assert(a.text !== text && a.count >= 3, 'something was planted');
    equal(a.text, b.text, 'the same seed makes the same version');
    assert(c.text !== a.text, 'another seed makes another');
    equal(grade(text, a.text, R()).percent, 100, 'every version marks as the full passage');
    equal(grade(a.text, text, R()).percent, 100, 'and a version can itself be set as the passage');
    const seen = w._inspect(a.text, grade(text, a.text, R()));
    assert(seen.hidden + seen.looks >= 1, 'it is noticed when pasted');
    const traced = w._tracedTo(seen.ids, [c, a]);
    equal(traced.length === 1 && traced[0].index, 1, 'and traced to the copy it came from');
  });

  it('gives full marks for the passage word for word', () => {
    const r = grade(PSALM, 'the lord is my shepherd i shall not want', R());
    equal(`${r.score}/${r.total}`, '9/9', 'punctuation and capitals ignored');
    equal(r.percent, 100);
  });

  it('counts a skipped word once, without knocking the rest out of line', () => {
    const r = grade(PSALM, 'The Lord is shepherd I shall not want', R());
    equal(`${r.score}/${r.total}`, '8/9');
    equal(r.tally.missing, 1);
  });

  it('shows added words but does not take marks for them', () => {
    const r = grade(PSALM, 'The Lord is my good shepherd I shall not want want', R());
    equal(r.score, 9);
    equal(r.tally.extra, 2);
  });

  it('marks words out of order as the ones that are out of place', () => {
    const r = grade('one two three four five', 'one two four three five', R());
    equal(r.score, 4, 'one of the swapped pair cannot line up');
  });

  it('marks a near miss by the spelling rule', () => {
    const typed = 'The Lord is my shepard I shall not want';
    equal(grade(PSALM, typed, R({ spelling: 'exact' })).score, 8, 'exact: nothing for it');
    equal(grade(PSALM, typed, R({ spelling: 'half' })).score, 8.5, 'half credit');
    equal(grade(PSALM, typed, R({ spelling: 'forgive' })).score, 9, 'forgiven');
    equal(grade(PSALM, typed, R()).tally.spelling, 1, 'and it is called a spelling slip, not a missing word');
  });

  it('never calls a different short word a misspelling', () => {
    equal(w._kinship('is', 'it'), null);
    equal(w._kinship('the', 'teh'), 'spelling', 'but two letters swapped is a typo');
    equal(w._kinship('shepherd', 'shepperd'), 'spelling');
    equal(w._kinship('shepherd', 'sheep'), null);
  });

  it('marks capitals only when asked, and does not forgive them as typos', () => {
    const typed = 'the lord is my shepherd I shall not want';
    equal(grade(PSALM, typed, R()).score, 9, 'ignored');
    equal(grade(PSALM, typed, R({ capitals: 'count' })).score, 7, 'the and lord lose their marks');
    equal(grade(PSALM, typed, R({ capitals: 'count', spelling: 'forgive' })).score, 7, 'forgiving typos is not forgiving capitals');
    equal(grade(PSALM, typed, R({ capitals: 'count', spelling: 'half' })).score, 8, 'half credit for each');
  });

  it('makes each punctuation mark a point when punctuation is marked', () => {
    const r = grade(PSALM, 'The Lord is my shepherd, I shall not want.', R({ punctuation: 'count' }));
    equal(r.total, 11, 'nine words, a semicolon and a full stop');
    equal(r.score, 10, 'a comma is not a semicolon');
    equal(`${r.marks.got}/${r.marks.total}`, '1/2');
  });

  it('reads curly quotes, long dashes and apostrophes the way pupils type them', () => {
    const passage = '“Surely goodness—and mercy,” the Lord’s word said…';
    equal(grade(passage, '"Surely goodness - and mercy," the Lord\'s word said...', R({ punctuation: 'count' })).percent, 100);
    equal(grade(passage, 'Surely goodness and mercy the Lords word said', R()).percent, 100, 'ignoring punctuation ignores the apostrophe too');
  });

  it('counts words the same way on both sides, punctuation never included', () => {
    equal(w._wordCount(PSALM), 9);
    equal(w._wordCount('The Lord’s — my shepherd... well-being!'), 5, 'a dash is not a word; an apostrophe or hyphen does not split one');
    equal(w._wordCount('   '), 0);
  });

  it('lets the teacher count a marked-down word right, or a forgiven one wrong', () => {
    const typed = 'The Lord is my shepard I shall not';          // shepherd near, want missing
    const base = grade(PSALM, typed, R({ spelling: 'half' }));
    equal(base.score, 7.5);
    const near = base.steps.find((x) => x.is === 'spelling').pos;
    const gone = base.steps.find((x) => x.is === 'missing').pos;
    equal(`${near},${gone}`, 'w4,w8', 'positions are the words’ places in the passage');
    const fixed = grade(PSALM, typed, R({ spelling: 'half' }), { [near]: 1, [gone]: 1 });
    equal(fixed.score, 9);
    equal(fixed.tally.changed, 2);
    equal(grade(PSALM, typed, R({ spelling: 'forgive' }), { [near]: 0 }).score, 7, 'a forgiven word counted wrong');
  });

  it('keeps a decision on the same word when punctuation starts to count', () => {
    // "want" comes after the semicolon, so counting the semicolon as a step
    // must not move which word "w8" means.
    const typed = 'The Lord is my shepherd; I shall not wnat.';
    const r = grade(PSALM, typed, R({ punctuation: 'count' }), { w8: 1 });
    equal(r.steps.find((x) => x.want && x.want.text === 'want').credit, 1);
    equal(r.score, r.total);
  });

  it('never lets an override touch a word the pupil got right', () => {
    equal(grade(PSALM, 'The Lord is my shepherd I shall not want', R(), { w0: 0 }).score, 9);
  });

  it('counts an added word against the pupil only when the teacher says so', () => {
    const typed = 'The Lord is my good shepherd I shall not want';   // "good" is the answer's 5th word
    const r = grade(PSALM, typed, R());
    const added = r.steps.find((x) => x.is === 'extra');
    equal(`${added.got.text}:${added.pos}`, 'good:x4', 'placed by where it sits in the answer');
    equal(r.score, 9, 'free to begin with');
    const counted = grade(PSALM, typed, R(), { x4: 1 });
    equal(counted.score, 8, 'minus one');
    equal(counted.cost, 1);
    equal(counted.tally.changed, 1);
    // A comma earlier in the answer must not move which word "x4" means.
    const withMarks = grade(PSALM, 'The Lord, is my good shepherd; I shall not want.', R({ punctuation: 'count' }), { x4: 1 });
    equal(`${withMarks.score}/${withMarks.total}`, '10/11', 'still "good" when punctuation counts');
  });

  it('never takes a score below nothing', () => {
    equal(grade('one', 'two three', R(), { x0: 1, x1: 1 }).score, 0);
  });

  it('keeps only well-formed decisions', () => {
    equal(JSON.stringify(w._cleanOverrides({ w3: 1, m2: 0, x1: 1, z1: 1, w4: 'yes', w5: 0.5, __proto__: { w9: 1 } })), '{"w3":1,"m2":0,"x1":1}');
    equal(JSON.stringify(w._cleanOverrides(null)), '{}');
  });

  it('gives nothing for an empty answer, and survives an empty passage', () => {
    equal(grade(PSALM, '', R()).score, 0);
    equal(grade('', 'anything', R()).total, 0);
    equal(grade('', 'anything', R()).percent, 0);
  });

  it('keeps saved answers tidy and within bounds', () => {
    const s = { results: [{ id: 'a', name: 'Ava', answer: 'x'.repeat(9000) }, { name: 'no id', answer: 'y' }, null] };
    w.init(s);
    equal(s.results.length, 1);
    equal(s.results[0].answer.length, 3000);
    equal(s.spelling, 'half', 'half credit to start');
  });
});

// ===================================================================
describe('the noise meter', () => {
  const colour = loadWidget('noise')._noiseColour;

  it('is green when the room is quiet, red once it is past the line', () => {
    equal(colour(0, 55).background, '#1b7f4b');
    equal(colour(15, 55).background, '#1b7f4b', 'still green a quarter of the way up');
    equal(colour(55, 55).background, '#ec3013', 'red at the line');
    equal(colour(90, 55).background, '#ec3013', 'and past it');
  });

  it('is yellow three-quarters of the way to the line', () => {
    equal(colour(55 * 0.75, 55).background, '#f5c400');
  });

  it('follows the line the teacher set, not a fixed loudness', () => {
    // The same level is calm in a room whose line is high and loud in one
    // whose line is low.
    equal(colour(40, 90).background, colour(20, 45).background);
  });

  it('puts dark ink on the yellow and white on the green and red', () => {
    equal(colour(0, 55).ink, '#ffffff');
    equal(colour(55 * 0.75, 55).ink, '#201e1d');
    equal(colour(60, 55).ink, '#ffffff');
  });
});

// ===================================================================
describe('the scoreboard', () => {
  const board = loadWidget('scoreboard');

  it('starts with each team the colour it is named after', () => {
    const s = {};
    board.init(s);
    const byName = Object.fromEntries(s.teams.map((t) => [t.name, t.colour]));
    equal(byName.Red, 'red');
    equal(byName.Blue, 'accent', 'blue is the accent — the class colour');
    equal(byName.Green, 'green');
    equal(byName.Yellow, 'yellow');
  });

  it('puts right a board saved when the names and colours disagreed', () => {
    // Every board made before this fix had Red in blue and Blue in green.
    const s = { teams: [
      { id: 'a', name: 'Red', score: 3, colour: 'accent' },
      { id: 'b', name: 'Blue', score: 1, colour: 'green' },
      { id: 'c', name: 'The Owls', score: 2, colour: 'purple' },
    ] };
    board.init(s);
    equal(s.teams[0].colour, 'red');
    equal(s.teams[1].colour, 'accent');
    equal(s.teams[2].colour, 'purple', 'a team with its own name keeps its own colour');
    equal(s.teams[0].score, 3, 'and nobody loses a point');
  });
});

// ===================================================================
describe('saved links', () => {
  const links = loadWidget('links');
  const clean = links._cleanUrl;

  it('keeps an ordinary web address, and gives a bare one https', () => {
    equal(clean('https://www.bbc.co.uk/bitesize'), 'https://www.bbc.co.uk/bitesize');
    equal(clean('  bbc.co.uk/bitesize  '), 'https://bbc.co.uk/bitesize');
    equal(clean('http://example.com'), 'http://example.com/');
  });

  it('refuses anything that is not a web page', () => {
    // A link on the board is tapped in front of a class. It must only ever go
    // to a web page — never run script, never open a file or a data blob.
    for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<script>x</script>',
      'file:///etc/passwd', 'vbscript:msgbox', 'ftp://example.com', 'mailto:a@b.co']) {
      equal(clean(bad), null, bad);
    }
  });

  it('refuses things that are not addresses at all', () => {
    for (const bad of ['', '   ', null, undefined, 'hello', 'not a url', 'https://', 'x'.repeat(2100)]) {
      equal(clean(bad), null, String(bad).slice(0, 20));
    }
  });

  it('will not save a password that was pasted in with the address', () => {
    // It would sit in the board's saved state and be shown on the projector.
    equal(clean('https://teacher:hunter2@example.com/'), null);
  });

  it('drops a saved link that no longer passes, rather than drawing it', () => {
    const s = { links: [
      { id: 'a', url: 'https://example.com/', title: 'Fine' },
      { id: 'b', url: 'javascript:alert(1)', title: 'Tampered' },
      { id: '', url: 'https://example.org/', title: 'No id' },
    ] };
    links.init(s);
    equal(s.links.length, 1);
    equal(s.links[0].title, 'Fine');
  });

  it('names an unnamed link after its site', () => {
    equal(links._nameFor('https://www.bbc.co.uk/'), 'bbc.co.uk');
    equal(links._nameFor('https://quizlet.com/join/'), 'quizlet.com/join');
  });
});

// ===================================================================
describe('the calculator', () => {
  const calc = loadWidget('calculator');
  const ev = calc._evaluate;
  const show = calc._show;
  const M = '\u00d7'; const D = '\u00f7'; const S = '\u2212';

  it('adds up', () => {
    equal(ev('2+3'), 5);
    equal(ev(`9${S}4`), 5);
    equal(ev(`6${M}7`), 42);
    equal(ev(`8${D}2`), 4);
  });

  it('does times and divide before plus and minus', () => {
    // Not a preference. In a maths lesson this is the thing being taught, and
    // a calculator that answers 20 to this one is teaching the wrong thing.
    equal(ev(`2+3${M}4`), 14);
    equal(ev(`2${M}3+4`), 10);
    equal(ev(`10${S}6${D}2`), 7);
    equal(ev(`1+2${M}3+4`), 11);
  });

  it('handles decimals, percentages and negatives', () => {
    equal(ev('0.1+0.2'), 0.30000000000000004, 'raw arithmetic is what it is');
    equal(show(ev('0.1+0.2')), '0.3', 'and the display tidies it');
    equal(ev('50%'), 0.5);
    equal(ev(`200${M}10%`), 20);
    equal(ev(`${S}5+8`), 3);
  });

  it('refuses a sum that is not finished, rather than guessing', () => {
    for (const bad of ['', '  ', '2+', `${M}5`, '2++3', '2 3', 'abc', '2+&', '.', `2${M}${D}3`]) {
      equal(ev(bad), null, `"${bad}" should not evaluate`);
    }
  });

  it('will not divide by zero', () => {
    equal(ev(`5${D}0`), null, 'no Infinity on the board');
    equal(ev(`5${D}0+1`), null);
  });

  it('never runs what it is given', () => {
    // The tokeniser is the only route from characters to a number, so a string
    // that is not arithmetic has nowhere to go.
    for (const nasty of ['alert(1)', '1;alert(1)', 'process.exit()', '__proto__', '1e400']) {
      const got = ev(nasty);
      assert(got === null || Number.isFinite(got), `${nasty} → ${got}`);
    }
  });

  it('shows an answer the way a person would write it', () => {
    equal(show(5), '5');
    equal(show(1 / 3), '0.333333333333');
    equal(show(-0), '0');
    assert(show(1e15).includes('10^'), 'very large numbers go to powers of ten');
  });

  it('does the scientific things', () => {
    equal(ev('2^3'), 8);
    equal(ev('-2^2'), -4, 'a minus in front is applied after the power, as written');
    equal(ev('2^-2'), 0.25);
    equal(ev('2^3^2'), 512, 'powers stack from the right');
    equal(ev('(1+2)(3+4)'), 21, 'brackets side by side multiply');
    equal(ev('2\u03c0'), 2 * Math.PI);
    equal(ev('\u221a(16)'), 4);
    equal(ev('5!'), 120);
    equal(ev('nCr(5,2)'), 10);
    equal(ev('nPr(5,2)'), 20);
    equal(ev('log(1000)'), 3);
    equal(ev('ln(e)'), 1);
    equal(ev('max(1,7,3)'), 7);
    equal(ev('(1+2'), 3, 'an open bracket closes itself, as on a TI');
    equal(ev('ans+1', { ans: 4 }), 5);
    equal(ev('x^2', { x: 3 }), 9);
    equal(ev('x^2'), null, 'x means nothing without a value');
  });

  it('is exact in degrees at the angles a class checks first', () => {
    equal(ev('sin(30)') && show(ev('sin(30)')), '0.5');
    equal(ev('sin(180)'), 0, 'not 1.2e-16');
    equal(ev('cos(90)'), 0);
    equal(ev('cos(180)'), -1);
    equal(ev('tan(45)') && show(ev('tan(45)')), '1');
    equal(ev('tan(90)'), null, 'no answer, rather than a huge one');
    equal(ev('asin(1)'), 90);
    equal(show(ev('sin(\u03c0/6)', { angle: 'rad' })), '0.5');
    equal(ev('sin(\u03c0)', { angle: 'rad' }), 0);
  });

  it('refuses what is not maths, however it got there', () => {
    for (const bad of ['sin(', '5!!!!x', '2+*3', 'sqrt(-1)', 'ln(0)', 'log(5,1)', '3(', ')', 'pi pi pi pi(', 'fact(3)', 'sin(1,2)', 'constructor', 'toString()', 'x'.repeat(500)]) {
      const got = ev(bad);
      assert(got === null || Number.isFinite(got), `"${bad.slice(0, 20)}" gave ${got}`);
    }
    equal(ev('sqrt(-1)'), null);
    equal(ev('ln(0)'), null);
    equal(ev('(' .repeat(300) + '1' + ')'.repeat(300)), null, 'absurd nesting is refused, not a stack overflow');
  });

  it('cleans what is typed or pasted down to maths', () => {
    equal(calc._clean('2*3/4-1'), '2\u00d73\u00f74\u22121', 'keys are drawn as the keypad draws them');
    equal(calc._clean('2*3/4-1', false, true), '2*3/4-1', 'but a function box is left as typed');
    equal(calc._clean('\u00a31,234 <b>x</b>\n+ 2').includes('<'), false);
    equal(calc._cleanPaste('1,234,567'), '1234567', 'a spreadsheet number loses its separators');
    equal(calc._cleanPaste(' 1,234.50 '), '1234.50');
    equal(calc._cleanPaste('max(1,2)'), 'max(1,2)', 'but an argument comma stays');
    equal(calc._cleanPaste('4 \u00d7 5\n'), '4 \u00d7 5');
    equal(ev(calc._cleanPaste('$12.50 * 3')), 37.5);
  });

  it('draws a function with gaps where there is no number', () => {
    const y = calc._compileY('1/x', 'rad');
    assert(!Number.isFinite(y.f(0)), 'a gap at zero');
    equal(y.f(4), 0.25);
    equal(calc._compileY('  ', 'rad'), null, 'an empty line is not an error');
    assert(calc._compileY('2 +', 'rad').bad, 'a half-typed one is');
    equal(calc._compileY('y1=x+1', 'rad').f(2), 3, 'a leading "y=" is fine');
  });

  it('finds zeros, highs and lows, slope and area', () => {
    const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= (tol || 1e-6), `${msg || ''} ${a} vs ${b}`);
    const zs = calc._roots((x) => x * x - 4, -10, 10);
    equal(zs.length, 2); near(zs[0], -2); near(zs[1], 2);
    const touch = calc._roots((x) => x * x, -10, 10);
    equal(touch.length, 1, 'a zero that only touches the axis is still a zero'); near(touch[0], 0);
    equal(calc._roots((x) => 1 / x, -10, 10).length, 0, 'a jump through zero is not a zero');
    equal(calc._roots((x) => Math.tan(x), -1, 1).length, 1);
    const lo = calc._extrema((x) => x * x - 3, -10, 10, 'min');
    equal(lo.length, 1); near(lo[0], 0, 1e-9);
    const hi = calc._extrema(Math.sin, -7, 7, 'max');
    equal(hi.length, 2); near(hi[1], Math.PI / 2, 1e-7);
    equal(calc._extrema((x) => x, -5, 5, 'max').length, 0, 'a straight line has no peak');
    near(calc._derivative((x) => x * x * x, 2), 12, 1e-6);
    near(calc._integrate(Math.sin, 0, Math.PI), 2, 1e-6);
    equal(calc._integrate((x) => 1 / x, -1, 1), null, 'no area across a gap');
    equal(calc._niceStep(3.3), 2); equal(calc._niceStep(80), 100);
  });

  it('draws parametric and polar curves', () => {
    const near = (a, b, tol) => assert(Math.abs(a - b) <= (tol || 1e-9), `${a} vs ${b}`);
    const circle = calc._compileCurve('param', { x: 'cos(t)', y: 'sin(t)' }, 'rad');
    const q = circle.f(Math.PI / 2);
    near(q.x, 0); near(q.y, 1);
    equal(calc._compileCurve('param', { x: '', y: '' }, 'rad'), null, 'an empty pair is not an error');
    assert(calc._compileCurve('param', { x: 'cos(t)', y: '' }, 'rad').bad, 'half a pair is');
    assert(calc._compileCurve('polar', { expr: '2 +' }, 'rad').bad);

    // r = 2 is a circle of radius 2, and the θ symbol works as well as "theta".
    const ring = calc._compileCurve('polar', { expr: '2' }, 'rad');
    near(ring.f(1).r, 2); near(Math.hypot(ring.f(1).x, ring.f(1).y), 2);
    const heart = calc._compileCurve('polar', { expr: '1+cos(\u03b8)' }, 'rad');
    near(heart.f(0).x, 2); near(heart.f(Math.PI).r, 0);

    // In degrees θ = 90 is straight up, exactly — not 6e-17 off.
    const deg = calc._compileCurve('polar', { expr: '3' }, 'deg');
    equal(deg.f(90).x, 0); equal(deg.f(90).y, 3);

    const pts = calc._sampleCurve(circle.f, { min: 0, max: 2 * Math.PI, step: 0.05 });
    near(pts[pts.length - 1][0], 2 * Math.PI, 1e-12);
    assert(calc._sampleCurve(circle.f, { min: 0, max: 1, step: 0 }).length === 0, 'a zero step draws nothing rather than hanging');
    assert(calc._sampleCurve(circle.f, { min: 0, max: 1e9, step: 1e-9 }).length <= 20001, 'and a huge range is capped');

    // Length and swept area of a unit circle, from the samples alone.
    const fine = calc._sampleCurve(circle.f, { min: 0, max: 2 * Math.PI, step: 0.001 });
    const tot = calc._curveTotals(fine, 0, 2 * Math.PI + 1);
    near(tot.length, 2 * Math.PI, 1e-4);
    near(tot.area, Math.PI, 1e-4);
    const cardioid = calc._sampleCurve(heart.f, { min: 0, max: 2 * Math.PI, step: 0.001 });
    near(calc._curveTotals(cardioid, 0, 7).area, 1.5 * Math.PI, 1e-3);

    equal(ev('t^2'), null, 't means nothing on the calculator itself');
    equal(ev('2\u03b8'), null);
  });
});

// ===================================================================
describe('a music link', () => {
  const music = loadWidget('music');
  const parse = music._parse;
  const embed = music._embedUrl;
  const urlFor = (link) => embed(parse(link));

  it('reads a Spotify link, however it was copied', () => {
    const id = '37i9dQZF1DXcBWIGoYBM5M';
    for (const link of [
      `https://open.spotify.com/playlist/${id}`,
      `https://open.spotify.com/playlist/${id}?si=abc123`,
      `https://open.spotify.com/intl-de/playlist/${id}`,
      `spotify:playlist:${id}`,
    ]) {
      const got = parse(link);
      equal(got && got.service, 'spotify', link);
      equal(got.kind, 'playlist');
      equal(got.id, id);
    }
    equal(urlFor(`https://open.spotify.com/track/${id}`), `https://open.spotify.com/embed/track/${id}`);
  });

  it('reads Apple Music, keeping the country it was shared from', () => {
    const got = parse('https://music.apple.com/gb/playlist/chill-mix/pl.u-abc123');
    equal(got.service, 'apple');
    equal(got.kind, 'playlist');
    equal(got.extra.country, 'gb');
    equal(embed(got), 'https://embed.music.apple.com/gb/playlist/chill-mix/pl.u-abc123');
  });

  it('reads SoundCloud, and builds the player URL from the parts', () => {
    const got = parse('https://soundcloud.com/artist/a-track');
    equal(got.service, 'soundcloud');
    equal(got.id, 'artist/a-track');
    assert(embed(got).startsWith('https://w.soundcloud.com/player/?'), 'the official player');
    assert(embed(got).includes(encodeURIComponent('https://soundcloud.com/artist/a-track')), 'with the permalink encoded');
    assert(embed(got).includes('auto_play=false'), 'and never autoplaying');
  });

  it('reads YouTube Music, songs and playlists alike', () => {
    equal(parse('https://music.youtube.com/watch?v=dQw4w9WgXcQ').kind, 'video');
    const list = parse('https://music.youtube.com/playlist?list=PLabcdefghijklmnop');
    equal(list.kind, 'playlist');
    assert(embed(list).startsWith('https://www.youtube-nocookie.com/embed/videoseries?'), 'through the no-cookie host');
  });

  it('refuses anything that is not one of the four', () => {
    // Only a known host and a validated id ever reach an iframe on this
    // origin, so no pasted string can become a frame of somewhere else.
    for (const bad of [
      '', '   ', 'not a link',
      'https://evil.test/playlist/37i9dQZF1DXcBWIGoYBM5M',
      'https://open.spotify.com.evil.test/playlist/abc',
      'https://open.spotify.com/wat/abc',
      'https://music.apple.com/us/playlist/slug',
      'javascript:alert(1)',
      'https://soundcloud.com/a/b/c/d/e',
    ]) equal(parse(bad), null, `${bad} should not have been accepted`);
  });

  it('never lets a query string ride along into the embed', () => {
    const got = parse('https://soundcloud.com/artist/track?secret=1&x=2');
    equal(got.id, 'artist/track', 'the query is dropped, not carried');
  });
});

// ===================================================================
describe('a Google Slides link', () => {
  const deck = loadWidget('slides')._deckFrom;

  it('reads the deck out of an ordinary share link', () => {
    const id = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms';
    for (const link of [
      `https://docs.google.com/presentation/d/${id}/edit#slide=id.p`,
      `https://docs.google.com/presentation/d/${id}/edit?usp=sharing`,
      `https://docs.google.com/presentation/d/${id}/view`,
      `https://docs.google.com/presentation/d/${id}/`,
      `docs.google.com/presentation/d/${id}/edit`,
    ]) {
      const got = deck(link);
      equal(got && got.id, id, `did not read ${link}`);
      equal(got.published, false, 'an ordinary deck, not a published one');
    }
  });

  it('knows a published-to-the-web deck from a normal one', () => {
    // They embed at different paths, so which it is has to survive the parse.
    const pub = '2PACX-1vQfakeidfakeidfakeidfakeidfakeidfakeid';
    const got = deck(`https://docs.google.com/presentation/d/e/${pub}/pub?start=false`);
    equal(got.id, pub);
    equal(got.published, true);
  });

  it('says what a Doc or a Form actually is, rather than failing blankly', () => {
    equal(deck('https://docs.google.com/document/d/abcdefghijklmno/edit').wrongKind, 'document');
    equal(deck('https://docs.google.com/spreadsheets/d/abcdefghijklmno/edit').wrongKind, 'spreadsheets');
    equal(deck('https://docs.google.com/forms/d/abcdefghijklmno/viewform').wrongKind, 'forms');
  });

  it('refuses anything that is not a Google deck', () => {
    // Only an id ever reaches the iframe, so no pasted string can frame
    // somewhere else on this origin.
    for (const bad of [
      '', '   ', 'not a link',
      'https://evil.test/presentation/d/abcdefghijklmno/edit',
      'https://docs.google.com.evil.test/presentation/d/abcdefghijklmno/edit',
      'javascript:alert(1)',
      'https://docs.google.com/presentation/d/short/edit',
    ]) {
      const got = deck(bad);
      assert(!got || !got.id, `${bad} should not have been accepted`);
    }
  });
});

// ===================================================================
describe('the catalogue', () => {
  const Desk = loadRegistry();
  const me = { can: { behaviour: true } };

  it('puts every widget in a drawer that exists', () => {
    const drawers = Desk.widgets.byCategory(me);
    const filed = drawers.reduce((n, d) => n + d.widgets.length, 0);
    equal(filed, Desk.widgets.available(me).length, 'nothing fell out of the catalogue');
    assert(drawers.length >= 4, 'more than one drawer');
    assert(drawers.every((d) => d.name && d.widgets.length), 'no empty drawers are shown');
  });

  it('files a widget with a nonsense category rather than losing it', () => {
    // The failure that matters: a typo in one widget silently removing it
    // from the only place anybody can add it from.
    Desk.widget({ type: 'test-oddity', name: 'Oddity', category: 'nowhere', blurb: 'x' });
    const drawers = Desk.widgets.byCategory(me);
    const found = drawers.flatMap((d) => d.widgets).find((w) => w.type === 'test-oddity');
    assert(!!found, 'it is still in the catalogue');
    equal(drawers[drawers.length - 1].widgets.some((w) => w.type === 'test-oddity'), true, 'in the last drawer');
  });

  it('searches names and blurbs, and drops drawers that empty out', () => {
    const hits = Desk.widgets.byCategory(me, 'timer');
    const names = hits.flatMap((d) => d.widgets).map((w) => w.type);
    assert(names.includes('timer'), 'the timer is found by its name');
    assert(hits.every((d) => d.widgets.length), 'no drawer comes back empty');

    const byBlurb = Desk.widgets.byCategory(me, 'sleeps').flatMap((d) => d.widgets).map((w) => w.type);
    equal(byBlurb, ['countdown'], 'a word from the blurb finds it too');

    equal(Desk.widgets.byCategory(me, 'zzzznotathing').length, 0, 'and nonsense finds nothing');
  });

  it('never offers a tool this teacher may not have', () => {
    const without = Desk.widgets.byCategory({ can: {} }).flatMap((d) => d.widgets).map((w) => w.type);
    assert(!without.includes('behaviour'), 'the behaviour tracker needs its permission');
  });

  it('can leave out the tools already on the desk', () => {
    const skip = new Set(['timer', 'clock']);
    const types = Desk.widgets.byCategory(me, '', { skip }).flatMap((d) => d.widgets).map((w) => w.type);
    assert(!types.includes('timer') && !types.includes('clock'), 'the ones on the desk are gone');
    assert(types.includes('stopwatch'), 'the rest are still there');
    equal(Desk.widgets.byCategory(me, 'timer', { skip }).flatMap((d) => d.widgets).some((w) => w.type === 'timer'), false,
      'and searching does not bring them back');
  });

  it('announces a new tool once, newest first, and stops after a while', () => {
    Desk.widget({ type: 'test-new-a', name: 'A', blurb: 'x', added: '2026-10-01', news: 'A is here.' });
    Desk.widget({ type: 'test-new-b', name: 'B', blurb: 'x', added: '2026-10-05', news: 'B is here.' });
    Desk.widget({ type: 'test-new-quiet', name: 'Q', blurb: 'x', added: '2026-10-05' });   // no line to say
    const now = Date.parse('2026-10-07T12:00:00');
    const ours = (list) => list.map((d) => d.type).filter((t) => t.startsWith('test-new'));

    equal(ours(Desk.widgets.announce(me, { now })), ['test-new-b', 'test-new-a'], 'newest first, and only with a line');
    equal(ours(Desk.widgets.announce(me, { now, seen: new Set(['test-new-b']) })), ['test-new-a'], 'not twice');
    equal(ours(Desk.widgets.announce(me, { now, onDesk: new Set(['test-new-a']) })), ['test-new-b'], 'not if already added');
    equal(ours(Desk.widgets.announce(me, { now: Date.parse('2026-12-31T12:00:00') })), [], 'not new for ever');
    equal(ours(Desk.widgets.announce(me, { now: Date.parse('2026-09-01T12:00:00') })), [], 'not before it went live');
    equal(Desk.widgets.isNew(Desk.widgets.get('timer'), now), false, 'a tool with no date is never new');
  });

  it('gives every announced tool a picture', () => {
    for (const d of Desk.widgets.all().filter((w) => w.news && !w.type.startsWith('test-'))) {
      assert(fs.existsSync(path.join(__dirname, '..', 'public', 'img', 'new', `${d.type}.png`)), `public/img/new/${d.type}.png`);
    }
  });
});

// ===================================================================
describe('countdowns to several days', () => {
  const countdown = loadWidget('countdown');

  it('carries an old single-day card over', () => {
    const s = { label: 'Trip', date: '2026-12-01', emoji: '🚌' };
    countdown.init(s);
    equal(s.events.length, 1, 'the day it was counting down to is kept');
    equal(s.events[0].date, '2026-12-01');
    equal(s.events[0].label, 'Trip');
    equal(s.date, undefined, 'and the old shape is gone');
  });

  it('starts empty, and gives every day an id to delete it by', () => {
    const s = {};
    countdown.init(s);
    equal(s.events, []);
    const withOne = { events: [{ label: 'Sports day', date: '2026-06-01' }] };
    countdown.init(withOne);
    assert(!!withOne.events[0].id, 'a day with no id gets one');
  });
});

// ===================================================================
describe('the converter', () => {
  const cv = loadWidget('convert');
  const { execFileSync } = require('child_process');
  const hasUnzip = (() => { try { execFileSync('unzip', ['-v'], { stdio: 'ignore' }); return true; } catch (_) { return false; } })();
  const enc = (t) => new TextEncoder().encode(t);

  it('computes the standard CRC-32', () => {
    equal(cv._crc32(enc('123456789')), 0xCBF43926, 'the check value every CRC-32 must give');
    equal(cv._crc32(new Uint8Array(0)), 0, 'nothing in, zero out');
  });

  it('writes a zip that unzip accepts, names and bytes intact', () => {
    const data = cv._zip([
      { name: 'a.txt', data: enc('hello') },
      { name: 'Café notes/ünï.txt', data: enc('second file') },
      { name: 'empty.bin', data: new Uint8Array(0) },
    ]);
    equal(data[0], 0x50, 'starts with the local header magic');
    if (!hasUnzip) return;
    const f = path.join(TMP, 't.zip');
    fs.writeFileSync(f, Buffer.from(data));
    execFileSync('unzip', ['-tq', f]);
    equal(execFileSync('unzip', ['-p', f, 'a.txt']).toString(), 'hello', 'the first file comes back');
    const raw = fs.readFileSync(f);
    assert(raw.includes(Buffer.from('Café notes/ünï.txt', 'utf8')), 'a UTF-8 name is stored as UTF-8');
    equal(raw.readUInt16LE(6) & 0x0800, 0x0800, 'and flagged as UTF-8 so unzippers read it so');
  });

  it('makes a .docx whose parts are well-formed and say what was given', () => {
    const files = cv._docxFiles([
      { text: 'Chapter <1> & "more"', heading: 1 },
      { text: 'Body text', heading: 0 },
      { pageBreak: true },
      { text: 'bad \u0001 control \uD800 char', heading: 0 },
    ], 'My file');
    equal(files[0].name, '[Content_Types].xml', 'content types must come first');
    const doc = new TextDecoder().decode(files.find((x) => x.name === 'word/document.xml').data);
    assert(doc.includes('Chapter &lt;1&gt; &amp; &quot;more&quot;'), 'text is escaped');
    assert(doc.includes('<w:pStyle w:val="Heading1"/>'), 'a heading gets the heading style');
    assert(doc.includes('<w:br w:type="page"/>'), 'page breaks are kept');
    assert(!/[\u0001\uD800]/.test(doc), 'characters Word refuses are removed');
    for (const x of files) {
      const xml = new TextDecoder().decode(x.data);
      assert(xml.startsWith('<?xml'), `${x.name} is XML`);
    }
    if (!hasUnzip) return;
    const f = path.join(TMP, 't.docx');
    fs.writeFileSync(f, Buffer.from(cv._zip(files)));
    execFileSync('unzip', ['-tq', f]);
  });

  // pdf.js items: [a, b, c, d, x, y]; y runs up the page.
  const item = (str, x, y, size = 10, extra = {}) => ({ str, transform: [size, 0, 0, size, x, y], width: str.length * size * 0.5, height: size, hasEOL: false, ...extra });

  it('joins wrapped lines into paragraphs and splits at a blank line', () => {
    const ps = cv._paragraphs([
      item('The quick brown fox jumps over the lazy dog and keeps', 72, 700),
      item('running into the next line.', 72, 688),
      item('A second paragraph starts after a gap.', 72, 660),
    ]);
    equal(ps.length, 2, 'two paragraphs');
    equal(ps[0].text, 'The quick brown fox jumps over the lazy dog and keeps running into the next line.', 'lines joined with a space');
    equal(ps[1].heading, 0, 'body text is not a heading');
  });

  it('spots headings by size', () => {
    const ps = cv._paragraphs([
      item('Unit 3: Supply', 72, 740, 20),
      item('Body text that is long enough to count as the body of the page.', 72, 712),
      item('More body text, also long enough to set the body size here.', 72, 700),
      item('Key terms', 72, 676, 13),
      item('Demand is what buyers want at each price, all else equal.', 72, 660),
    ]);
    equal(ps[0].heading, 1, 'much larger text is a main heading');
    equal(ps[1].heading, 0, 'body is body');
    equal(ps[2].text, 'Key terms', 'the smaller heading stands alone');
    equal(ps[2].heading, 2, 'and is a subheading');
  });

  it('mends a word hyphenated across lines, puts items on one line together, and keeps list items apart', () => {
    const ps = cv._paragraphs([
      item('An extra', 72, 700), item('ordinary', 116, 700),
      item('photo-', 160, 700),
      item('synthesis happens in leaves.', 72, 688),
      item('1. First answer', 72, 676),
      item('2. Second answer', 72, 664),
    ]);
    equal(ps[0].text, 'An extra ordinary photosynthesis happens in leaves.', 'same-line pieces joined; hyphen mended');
    equal(ps.length, 3, 'each numbered item is its own paragraph');
  });

  it('honours pdf.js end-of-line markers and ignores empty pages', () => {
    const ps = cv._paragraphs([
      item('Name:', 72, 700, 10, { hasEOL: true }),
      item('Date:', 72, 700.2),
    ]);
    equal(ps.length, 2, 'the marker ends the line even at the same height');
    equal(ps[0].text, 'Name:', 'a short label line stays on its own, as on a worksheet');
    equal(cv._paragraphs([]).length, 0, 'no items, no paragraphs');
    equal(cv._paragraphs([{ str: '   ', transform: [10, 0, 0, 10, 0, 0] }, { type: 'beginMarkedContent' }]).length, 0, 'whitespace and markers are nothing');
  });

  it('reads page ranges the way people write them', () => {
    const r = (t, n = 10) => cv._ranges(t, n);
    equal(r('').pages.length, 10, 'blank is every page');
    equal(r('all').pages.join(), '0,1,2,3,4,5,6,7,8,9', '"all" too');
    equal(r('1-3, 5, 8-').pages.join(), '0,1,2,4,7,8,9', 'mixed ranges, open end');
    equal(r('-2').pages.join(), '0,1', 'open start');
    equal(r('3–1').pages.join(), '2,1,0', 'an en dash, and a backwards range runs backwards');
    equal(r('2 2').pages.join(), '1,1', 'repeats are allowed');
    assert(/no page 11/.test(r('11').error), 'past the end says so');
    assert(/start at 1/.test(r('0').error), 'zero is refused');
    assert(r('one').error, 'words are refused');
    assert(r('-').error, 'a lone dash is refused');
    assert(r('1', 0).error, 'no pages at all is an error, not a crash');
  });

  it('finds which PDF a combined page number belongs to', () => {
    const at = (i) => cv._locate([3, 2, 4], i);
    equal(JSON.stringify(at(0)), '{"file":0,"page":0}', 'first page');
    equal(JSON.stringify(at(3)), '{"file":1,"page":0}', 'first page of the second file');
    equal(JSON.stringify(at(8)), '{"file":2,"page":3}', 'last page');
    equal(at(9), null, 'past the end');
  });

  it('shrinks to a longest side but never enlarges', () => {
    equal(JSON.stringify(cv._fit(4000, 3000, 1600)), '{"w":1600,"h":1200}', 'landscape');
    equal(JSON.stringify(cv._fit(3000, 4000, 1600)), '{"w":1200,"h":1600}', 'portrait');
    equal(JSON.stringify(cv._fit(800, 600, 1600)), '{"w":800,"h":600}', 'small stays small');
    equal(JSON.stringify(cv._fit(800, 600, 0)), '{"w":800,"h":600}', '0 means as it is');
  });

  it('names output files sensibly, and never twice the same in a zip', () => {
    equal(cv._outName('IMG_0042.HEIC', 'jpg'), 'IMG_0042.jpg', 'extension swapped');
    equal(cv._outName('worksheet.v2.pdf', 'docx'), 'worksheet.v2.docx', 'only the last extension');
    equal(cv._outName('', 'png'), 'file.png', 'a nameless file still gets a name');
    equal(cv._uniqueNames(['a.jpg', 'A.jpg', 'b.png', 'a.jpg']).join('|'), 'a.jpg|A (2).jpg|b.png|a (3).jpg', 'repeats numbered');
  });

  it('recognises iPhone photos by name, type or contents', () => {
    equal(cv._isHeic({ name: 'IMG_1.HEIC', type: '' }), true, 'by name');
    equal(cv._isHeic({ name: 'x', type: 'image/heif' }), true, 'by type');
    const head = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
    equal(cv._isHeic({ name: 'photo', type: '' }, head), true, 'by the ftyp brand');
    equal(cv._isHeic({ name: 'photo.jpg', type: 'image/jpeg' }, new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0])), false, 'a JPEG is not');
  });

  it('turns pdf.js image data into RGBA', () => {
    equal(Array.from(cv._toRGBA(2, new Uint8Array([1, 2, 3, 4, 5, 6]), 2, 1)).join(), '1,2,3,255,4,5,6,255', 'RGB gains opaque alpha');
    equal(Array.from(cv._toRGBA(1, new Uint8Array([0b10000000]), 2, 1)).join(), '255,255,255,255,0,0,0,255', '1-bit, high bit first');
    equal(Array.from(cv._toRGBA(3, new Uint8Array([9, 8, 7, 6]), 1, 1)).join(), '9,8,7,6', 'RGBA passes through');
    equal(cv._toRGBA(9, new Uint8Array(4), 1, 1), null, 'an unknown kind is refused, not guessed');
  });

  it('works for visitors, and keeps no files in its state', () => {
    equal(cv.guest, true, 'open to visitors');
    const s = {};
    cv.init(s);
    const kept = JSON.stringify(s);
    assert(kept.length < 200 && !/file|blob|data/i.test(Object.keys(s).join()), 'only settings are state');
    equal(s.tab, 'pics', 'starts on pictures');
  });
});

// ===================================================================
describe('Bible references', () => {
  const B = require('../public/js/bible-books');
  const ids = (q) => B.parse(q).refs.map(B.toId);

  it('reads several references at once, separated by commas or semicolons', () => {
    equal(ids('John 3:16, Rom 8:28-30; Ps 23'), ['JHN.3.16', 'ROM.8.28-ROM.8.30', 'PSA.23']);
  });

  it('carries the book and chapter on after a comma', () => {
    equal(ids('John 3:16, 18, 20-21'), ['JHN.3.16', 'JHN.3.18', 'JHN.3.20-JHN.3.21']);
    equal(ids('Rom 8:28, 12:1-2'), ['ROM.8.28', 'ROM.12.1-ROM.12.2']);
  });

  it('knows the usual abbreviations, numbered books and one-chapter books', () => {
    equal(ids('jn 3:16'), ['JHN.3.16']);
    equal(ids('1 Cor 13'), ['1CO.13']);
    equal(ids('I John 4:8'), ['1JN.4.8']);
    equal(ids('1jn 1:9'), ['1JN.1.9']);
    equal(ids('Phil 4:13'), ['PHP.4.13']);
    equal(ids('Philem 1:6'), ['PHM.1.6']);
    equal(ids('Jude 5'), ['JUD.1.5']);
    equal(ids('Song of Solomon 2:4'), ['SNG.2.4']);
    equal(ids('Psalms 119:105'), ['PSA.119.105']);
    equal(ids('Gen'), ['GEN.1']);
    equal(ids('Matt 5:3–12'), ['MAT.5.3-MAT.5.12'], 'an en dash is a hyphen');
    equal(ids('John 3:16b'), ['JHN.3.16'], 'half a verse is the verse');
    equal(ids('Rev 21-22'), ['REV.21-REV.22']);
    equal(ids('John 3:16-4:2'), ['JHN.3.16-JHN.4.2']);
  });

  it('says what it could not read, and still reads the rest', () => {
    const r = B.parse('Hezekiah 3:1, John 3:16, Ps 151');
    equal(r.refs.map(B.toId), ['JHN.3.16']);
    equal(r.errors.length, 2);
    assert(/Psalms has 150 chapters/.test(r.errors[1]), r.errors[1]);
    assert(B.parse('16').errors.length === 1, 'a number with no book');
    assert(B.parse('Gen 1-10').errors.length === 1, 'too many chapters at once');
  });

  it('labels a reference the way a teacher writes it', () => {
    const label = (q) => B.label(B.parse(q).refs[0]);
    equal(label('jn 3:16-18'), 'John 3:16–18');
    equal(label('ps 23'), 'Psalms 23');
    equal(label('jude 3'), 'Jude 3');
    equal(label('rom 8:28-9:1'), 'Romans 8:28–9:1');
  });

  it('the server only accepts ids it could have made itself', () => {
    for (const q of ['John 3:16', 'John 3', 'John 3:16-18', 'Rev 21-22', 'John 3:16-4:2']) {
      const ref = B.parse(q).refs[0];
      equal(B.fromId(B.toId(ref)), ref, `${q} round-trips`);
    }
    for (const bad of ['', 'JHN', 'XYZ.1', 'JHN.22', 'JHN.3.16-ROM.1.1', 'JHN.3.0', 'GEN.1-GEN.9', 'JHN.3.18-JHN.3.16',
      'JHN.3.16&x=1', '../JHN.3', 'JHN.3.16-JHN.4', 'jhn.3.16']) {
      equal(B.fromId(bad), null, `refused ${bad}`);
    }
  });

  it('links to Blue Letter Bible in the same translation, or the KJV', () => {
    const ref = B.parse('John 3:16-18').refs[0];
    equal(B.blbUrl(ref, 'ESV'), 'https://www.blueletterbible.org/esv/jhn/3/16/');
    equal(B.blbUrl(ref, 'NIV', 3, 17), 'https://www.blueletterbible.org/niv/jhn/3/17/');
    equal(B.blbUrl(B.parse('Song 1').refs[0], 'XYZ'), 'https://www.blueletterbible.org/kjv/sng/1/1/');
    equal(B.blbUrl(B.parse('Phil 4:13').refs[0], 'nkjv'), 'https://www.blueletterbible.org/nkjv/phl/4/13/');
    equal(new Set(B.BOOKS.map((b) => b.blb)).size, 66, 'every book has its own code');
  });

  it('links to the places in a passage on Classroom Atlas', () => {
    equal(B.mapsUrl(B.parse('John 4').refs[0]), 'https://maps.signify.one/?passage=John%204');
    equal(B.mapsUrl(B.parse('Jn 3:16-18').refs[0]), 'https://maps.signify.one/?passage=John%203%3A16-18');
    equal(B.mapsUrl(B.parse('Acts 13:1-14:28').refs[0]), 'https://maps.signify.one/?passage=Acts%2013%3A1-14%3A28');
    equal(B.mapsUrl(B.parse('Song 1').refs[0]), 'https://maps.signify.one/?passage=Song%20of%20Solomon%201');
    equal(B.mapsUrl(null), 'https://maps.signify.one/');
  });

  it('steps chapter by chapter across books, and stops at the ends', () => {
    equal(B.toId(B.adjacent('GEN', 50, 1)), 'EXO.1');
    equal(B.toId(B.adjacent('EXO', 1, -1)), 'GEN.50');
    equal(B.toId(B.adjacent('JHN', 3, 1)), 'JHN.4');
    equal(B.adjacent('GEN', 1, -1), null);
    equal(B.adjacent('REV', 22, 1), null);
  });
});

// ===================================================================
describe('parallel passages and cross references (Bible card)', () => {
  const B = require('../public/js/bible-books');
  const P = require('../public/js/bible-parallels');
  const X = require('../server/xrefs');
  const one = (q) => B.parse(q).refs[0];
  const labels = (refs) => refs.map(B.label);

  it('reads "Isa" and "Is" as Isaiah, not "I Sa" (1 Samuel)', () => {
    equal(B.label(one('Isa 40')), 'Isaiah 40');
    equal(B.label(one('Is 53:5')), 'Isaiah 53:5');
    equal(B.label(one('I Sam 3')), '1 Samuel 3');
    equal(B.label(one('II Kings 2')), '2 Kings 2');
    equal(B.label(one('I John 1')), '1 John 1');
    equal(B.label(one('1 Sa 17')), '1 Samuel 17');
  });

  it('every parallel opens like a typed lookup: its label reads back to the same passage', () => {
    assert(P.GROUPS.length > 150, `only ${P.GROUPS.length} groups`);
    for (const g of P.GROUPS) {
      assert(g.length > 1, 'a group needs two passages');
      for (const r of g) {
        const id = B.toId(r);
        assert(B.fromId(id), `${id} passes the server's gate`);
        const back = B.parse(B.label(r));
        equal(back.errors, [], B.label(r));
        equal(B.toId(back.refs[0]), id, `${B.label(r)} reads back`);
      }
    }
  });

  it('finds the other tellings of a section, both ways round', () => {
    const at = (q) => P.forPassage(one(q)).map((x) => `${x.at.c}:${x.at.v} ${labels(x.refs).join('; ')}`);
    equal(at('Matt 3'), [
      '3:1 Mark 1:1–8; Luke 3:1–18; John 1:19–28',
      '3:13 Mark 1:9–11; Luke 3:21–22; John 1:29–34',
    ]);
    equal(at('Ps 18'), ['18:1 2 Samuel 22:1–51']);
    equal(at('2 Sam 22'), ['22:1 Psalms 18:1–50']);
    equal(at('Ps 53'), ['53:1 Psalms 14:1–7']);
    assert(at('Isa 36')[0].includes('2 Kings 18:13–37'), 'Isaiah 36 → 2 Kings 18');
    assert(at('2 Kgs 18').some((x) => x.includes('Isaiah 36:1–22')), '2 Kings 18 → Isaiah 36');
    assert(at('1 Kgs 8').some((x) => x.startsWith('8:22 2 Chronicles 6:12–42')), 'Solomon’s prayer in Chronicles');
    equal(at('Matt 4:4'), ['4:4 Mark 1:12–13; Luke 4:1–13'], 'a lookup inside a section shows it at its first verse');
    equal(at('John 3:16'), []);
    // Every pair can be found from either side.
    for (const g of P.GROUPS) for (const r of g) {
      const got = P.forPassage(r).flatMap((x) => x.refs.map(B.toId));
      for (const o of g) if (o !== r) assert(got.includes(B.toId(o)), `${B.label(r)} finds ${B.label(o)}`);
    }
  });

  it('puts a parallel under its section heading, or at its verse when there is none', () => {
    const v = (c, n) => ({ c, v: n, num: true, br: false, text: 'x' });
    const list = P.forPassage(one('Matt 3'));
    const withHeads = [
      { t: 'h', text: 'John the Baptist Prepares the Way' },
      { t: 'p', pieces: [v(3, 1), v(3, 2)] },
      { t: 'h', text: 'The Baptism of Jesus' },
      { t: 'p', pieces: [v(3, 13), v(3, 14)] },
    ];
    let got = P.place(withHeads, list, true);
    equal([...got.heads.keys()], [0, 2]);
    equal(labels(got.heads.get(2)), ['Mark 1:9–11', 'Luke 3:21–22', 'John 1:29–34']);
    equal(got.verses.size, 0);
    const plain = [{ t: 'p', pieces: [v(3, 1), v(3, 2), v(3, 13), v(3, 14)] }];
    got = P.place(plain, list, true);
    equal(got.heads.size, 0);
    equal([...got.verses.keys()], ['3.1', '3.13'], 'no headings (WEB, KJV): at the verse');
    got = P.place(withHeads, list, false);
    equal([...got.verses.keys()], ['3.1', '3.13'], 'headings turned off: at the verse');
    // A section beginning before the first heading on screen goes at its verse.
    got = P.place([{ t: 'p', pieces: [v(3, 1)] }, { t: 'h', text: 'Later' }, { t: 'p', pieces: [v(3, 13)] }], list, true);
    equal([...got.verses.keys()], ['3.1']);
    equal([...got.heads.keys()], [1]);
  });

  it('cross references: the strongest few per verse, references only, credited', () => {
    const got = X.forPassage('MAT.4.4');
    equal(Object.keys(got.verses), ['4.4']);
    equal(got.verses['4.4'][0], 'DEU.8.3', 'Matthew 4:4 quotes Deuteronomy 8:3');
    assert(X.forPassage('MAT.4').verses['4.4'], 'a whole chapter carries its verses');
    equal(Object.keys(X.forPassage('JHN.3.16-JHN.3.17').verses).every((k) => k === '3.16' || k === '3.17'), true);
    assert(/OpenBible\.info/.test(got.credit.text) && /CC BY/.test(got.credit.text), 'credit the licence asks for');
    for (const bad of ['', 'JHN', 'JHN.3.16&x=1', '../JHN.3', 'GEN.1-GEN.9']) equal(X.forPassage(bad), null, `refused ${bad}`);
    const text = fs.readFileSync(path.join(__dirname, '..', 'server', 'bible-xrefs.txt'), 'utf8');
    let verses = 0;
    for (const line of text.split('\n')) {
      if (!line || line[0] === '#') continue;
      const [key, list] = line.split('\t');
      assert(B.fromId(key), `${key} is a verse`);
      const ids = list.split(' ');
      assert(ids.length >= 1 && ids.length <= 4, `${key}: 1 to 4`);
      for (const id of ids) assert(B.fromId(id), `${key} → ${id}`);
      verses += 1;
    }
    assert(verses > 5000, `${verses} verses`);
  });

  it('the route is signed-in and behind the Bible tool, like the passage route', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert(/app\.get\('\/api\/bible\/xrefs', wrap\(async \(req, res\) => \{\n\s+if \(!auth\.requireTool\(req, res, 'bible'\)\) return;/.test(src));
  });

  it('the card keeps its cross-reference choices: on in the card, off in reading mode', () => {
    const w = loadWidget('bible', ['bible-text.js']);
    const s = {};
    w.init(s);
    equal([s.xrefs, s.xrefsFull], [true, false]);
    const t = { xrefs: false, xrefsFull: true };
    w.init(t);
    equal([t.xrefs, t.xrefsFull], [false, true]);
  });
});

// ===================================================================
describe('the Bible widget', () => {
  const bible = loadWidget('bible', ['bible-text.js']);
  const plain = (x) => JSON.parse(JSON.stringify(x));

  it('is for signed-in people only, students included', () => {
    equal(bible.guest, undefined, 'not a visitor tool: it uses the desk’s own keys');
    equal(bible.students, true, 'turned on for students 2026-11-22, at the owner’s request');
  });

  it('merges, recolours and rubs out highlights by word', () => {
    let r = bible._mark([], 2, 5, 'y');
    equal(plain(r), [[2, 5, 'y']]);
    r = bible._mark(r, 6, 8, 'y');
    equal(plain(r), [[2, 8, 'y']], 'touching ranges of one colour join up');
    r = bible._mark(r, 4, 5, 'g');
    equal(plain(r), [[2, 3, 'y'], [4, 5, 'g'], [6, 8, 'y']]);
    r = bible._mark(r, 3, 6, null);
    equal(plain(r), [[2, 2, 'y'], [7, 8, 'y']], 'the eraser takes out the middle');
    r = bible._mark(r, 9, 7, 'b');
    equal(plain(r), [[2, 2, 'y'], [7, 9, 'b']], 'a drag backwards is the same drag');
  });

  it('a saved highlight with a colour it does not know is dropped, not drawn', () => {
    const s = { marks: { 'esv|JHN.3.16': [[0, 3, 'y'], [5, 6, 'zz']], 'nonsense': [[0, 1, 'y']], 'esv|JHN.3.17': [[0, 1, 'q']] } };
    bible.init(s);
    equal(plain(s.marks), { 'esv|JHN.3.16': [[0, 3, 'y']] });
  });

  it('builds a reader from plain verses, a paragraph per chapter', () => {
    const blocks = bible._fromVerses([{ c: 3, v: 16, text: ' For God  so loved ' }, { c: 3, v: 17, text: 'For God sent' }, { c: 4, v: 1, text: 'Now when' }]);
    equal(blocks.length, 2);
    equal(blocks[0].pieces.map((p) => `${p.c}:${p.v}`), ['3:16', '3:17']);
    equal(blocks[0].pieces[0].text, 'For God so loved');
    equal(blocks[1].pieces[0].c, 4);
  });
});

// ===================================================================
describe('Bible side by side (bible-compare.js)', () => {
  const CMP = require('../public/js/bible-compare');
  const T = require('../public/js/bible-text');
  const plain = (x) => JSON.parse(JSON.stringify(x));
  const piece = (c, v, text, extra = {}) => ({ c, v, num: true, br: false, text, ...extra });

  it('keeps up to two more translations, cleaned, no repeats', () => {
    equal(CMP.tidy(['kjv', 'kjv', 'ab-123', 'web']), ['kjv', 'ab-123']);
    equal(CMP.tidy(['<script>', 7, null, 'niv']), ['niv']);
    equal(CMP.tidy('kjv'), []);
    equal(CMP.MAX_EXTRA, 2, 'three columns in all');
  });

  it('the card remembers its choice, and drops a bad one', () => {
    const w = loadWidget('bible', ['bible-text.js', 'bible-compare.js']);
    const s = { compare: ['kjv', 'ab-x', 'web', '../etc'] };
    w.init(s);
    equal(plain(s.compare), ['kjv', 'ab-x']);
    const t = {};
    w.init(t);
    equal(plain(t.compare), []);
  });

  it('lines verses up by number when one translation leaves a verse out or joins it', () => {
    const a = CMP.units(T.fromVerses([{ c: 17, v: 20, text: 'A twenty' }, { c: 17, v: 21, text: 'A twenty-one' }, { c: 17, v: 22, text: 'A twenty-two' }]));
    const b = CMP.units(T.fromVerses([{ c: 17, v: 20, text: 'B twenty' }, { c: 17, v: 22, text: 'B twenty-two' }]));
    const c = CMP.units(T.fromVerses([{ c: 17, v: 20, text: 'C twenty and twenty-one' }, { c: 17, v: 22, text: 'C twenty-two' }, { c: 17, v: 23, text: 'C extra' }]));
    const rows = CMP.align([a, b, c]);
    equal(rows.map((r) => `${r.c}:${r.v}`), ['17:20', '17:21', '17:22', '17:23']);
    equal(rows.map((r) => r.cells.map((u) => (u ? u.parts.map((p) => p.piece.text).join(' ') : null))), [
      ['A twenty', 'B twenty', 'C twenty and twenty-one'],
      ['A twenty-one', null, null],
      ['A twenty-two', 'B twenty-two', 'C twenty-two'],
      [null, null, 'C extra'],
    ]);
  });

  it('keeps chapter order across a chapter break, whatever order the columns come in', () => {
    const a = CMP.units(T.fromVerses([{ c: 3, v: 36, text: 'x' }, { c: 4, v: 1, text: 'y' }]));
    const b = CMP.units(T.fromVerses([{ c: 4, v: 1, text: 'y' }, { c: 3, v: 36, text: 'x' }]));
    equal(CMP.align([b, a]).map((r) => `${r.c}:${r.v}`), ['3:36', '4:1']);
  });

  it('a heading stays in its own column, at the verse it comes before', () => {
    const blocks = [
      { t: 'h', text: 'The Lord Is My Shepherd' },
      { t: 'p', poetry: true, indent: 1, pieces: [piece(23, 1, 'The Lord is my shepherd;'), { c: 23, v: 1, num: false, br: true, text: 'I shall not want.' }] },
      { t: 'h', text: 'Later' },
      { t: 'p', poetry: false, indent: 0, pieces: [piece(23, 2, 'He makes me lie down')] },
    ];
    const u = CMP.units(blocks);
    equal([...u.keys()], ['23.1', '23.2']);
    const v1 = u.get('23.1');
    equal(v1.parts[0].h, 'The Lord Is My Shepherd');
    equal(v1.parts[0].bi, 0, 'the block index, for "Also in" at the heading');
    equal(v1.parts.slice(1).map((p) => p.br), [false, true], 'a poetry line part-way through a verse keeps its break');
    equal(v1.poetry, true);
    equal(u.get('23.2').parts[0].h, 'Later');
  });

  it('a verse that runs on into the next paragraph breaks there and stays one row', () => {
    const blocks = [
      { t: 'p', pieces: [piece(1, 1, 'First part')] },
      { t: 'p', pieces: [{ c: 1, v: 1, num: false, br: false, text: 'second part' }, piece(1, 2, 'Next')] },
    ];
    const u = CMP.units(blocks);
    equal(u.get('1.1').parts.map((p) => [p.piece.text, p.br]), [['First part', false], ['second part', true]]);
    equal(CMP.align([u]).length, 2);
  });

  it('both pages load it, its stylesheet, and before the Bible card', () => {
    for (const f of ['index.html', 'embed.html']) {
      const html = fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      const at = html.indexOf('/js/bible-compare.js?v=');
      assert(at > 0 && at < html.indexOf('/js/widgets/bible.js?v='), `${f} loads bible-compare.js before the card`);
      assert(html.includes('/css/bible-compare.css?v='), `${f} links its stylesheet`);
    }
  });

  it('the ESV keeps its notice and its page limit, column by column', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'bible-compare.js'), 'utf8');
    assert(/esvVerses \+ verses\.size > 500 \|\| chs\.size > half/.test(src), 'the same 500-verse / half-a-book rule as the single page');
    assert(/foot\[ci\]\.copy\.add\(col\.data\.copyright\)/.test(src), 'each copyright line under its own column');
    assert(/env\.citation\(id, data\)/.test(src), "API.Bible's citation and Copyright information, as on the single page");
  });
});

// ===================================================================
describe('memory verse mode', () => {
  const M = require('../public/js/bible-memory');
  const B = require('../public/js/bible-books');
  const T = require('../public/js/bible-text');
  const plain = (x) => JSON.parse(JSON.stringify(x));
  const toks = (text) => text.split(' ').map((w) => ({ w }));

  it('turns a passage into words, leaving out headings, titles and verse numbers', () => {
    const blocks = [
      { t: 'h', text: 'For God So Loved the World' },
      { t: 'p', poetry: false, indent: 0, pieces: [{ c: 3, v: 0, num: false, text: 'A title' }, { c: 3, v: 16, num: true, text: '“For God so loved' }, { c: 3, v: 17, num: true, text: 'the world,”' }] },
    ];
    const got = M.tokens(blocks);
    equal(got.tokens.map((t) => t.w), ['“For', 'God', 'so', 'loved', 'the', 'world,”']);
    equal(got.verses, 2);
    equal(M.tokens(T.fromVerses([{ c: 23, v: 1, text: 'The LORD is my shepherd' }])).tokens.length, 5);
    equal(M.tokens(T.fromVerses([{ c: 3, v: 16, text: '¶ For God' }])).tokens.map((t) => t.w), ['For', 'God'], 'the KJV’s ¶ is not a word');
  });

  it('keeps the lines of poetry', () => {
    const blocks = [
      { t: 'p', poetry: true, indent: 1, pieces: [{ c: 23, v: 1, num: true, text: 'The LORD is my shepherd;' }, { c: 23, v: 1, num: false, br: true, text: 'I shall not want.' }] },
      { t: 'p', poetry: true, indent: 1, pieces: [{ c: 23, v: 2, num: true, text: 'He makes me' }] },
    ];
    const t = M.tokens(blocks).tokens;
    equal(t.filter((x) => x.br).length, 2, 'a break inside the verse and one between the lines');
    assert(!t[0].br && !t[t.length - 1].br, 'never starts or ends on a break');
  });

  it('splits punctuation off a word, so it always shows', () => {
    equal(plain(M.split('“For')), { lead: '“', core: 'For', trail: '' });
    equal(plain(M.split('world,”')), { lead: '', core: 'world', trail: ',”' });
    equal(plain(M.split('God’s')), { lead: '', core: 'God’s', trail: '' });
    equal(plain(M.split('—')), { lead: '', core: '—', trail: '' });
  });

  it('keeps the first word and about one in six as anchors, the same ones every time', () => {
    const t = toks('For God so loved the world that he gave his only Son that whoever believes in him should not perish');
    const a = [...M.anchors(t)].sort((x, y) => x - y);
    assert(a[0] === 0, 'the first word');
    assert(a.length >= 3 && a.length <= 5, `a few anchors, not ${a.length}`);
    equal(a, [...M.anchors(t)].sort((x, y) => x - y));
    assert(a.includes(3), 'the longest in the first run of six: “loved”');
  });

  it('takes the words away a step at a time, punctuation staying', () => {
    const t = toks('Jesus wept, and loved them.');
    const full = M.show(t, 0);
    equal(full.map((p) => p.hidden), ['', '', '', '', '']);
    const letters = M.show(t, 1);
    equal(letters.map((p) => p.shown), ['J', 'w', 'a', 'l', 't']);
    equal(letters[1].hidden, 'ept');
    equal(letters[1].trail, ',');
    const keep = M.anchors(t);
    const anchors = M.show(t, 2, keep);
    anchors.forEach((p, i) => assert(keep.has(i) ? !p.hidden : !p.shown, `word ${i}`));
    const ref = M.show(t, 3);
    assert(ref.every((p) => p.shown === ''), 'nothing but the reference');
    equal(ref[4].trail, '.');
    equal(M.STEPS.map((x) => x.key), ['full', 'letters', 'anchors', 'ref']);
  });

  it('takes a typed verse or short passage, not a chapter or a long run', () => {
    equal(M.choose('John 3:16-17', B).id, 'JHN.3.16-JHN.3.17');
    equal(M.choose('Ps 23:1', B).label, 'Psalms 23:1');
    assert(M.choose('John 3', B).error, 'a whole chapter');
    assert(M.choose('Ps 119:1-40', B).error, 'too long');
    assert(M.choose('John 3:16, Rom 8:28', B).error, 'two at once');
    assert(M.choose('', B).error);
  });

  it('suggests the passage on screen, cut short when it is long', () => {
    equal(M.suggest(B.parse('John 3:16-17').refs, B), 'John 3:16–17');
    equal(M.suggest(B.parse('John 3').refs, B), 'John 3:1');
    equal(M.suggest(B.parse('Ps 119:1-40').refs, B), 'Psalms 119:1');
    equal(M.suggest([], B), '');
  });

  it('a pinned verse keeps its reference and translation, never words', () => {
    const s = { ref: 'JHN.3.16-JHN.3.17', version: 'esv', abbrev: 'ESV', pinned: '2026-12-12', theme: 'night', text: 'For God so loved', tokens: [{ w: 'For' }] };
    M.tidyPin(s);
    equal(plain(s), { ref: 'JHN.3.16-JHN.3.17', version: 'esv', abbrev: 'ESV', pinned: '2026-12-12', theme: 'night' });
    const bad = { ref: '<script>', version: 'a b', theme: 'neon' };
    M.tidyPin(bad);
    equal([bad.ref, bad.version, bad.theme], ['', '', 'page']);
  });

  it('the weekly card is its own tool, on for students (owner’s choice, 2026-12-12)', () => {
    const w = loadWidget('memoryverse', ['bible-memory.js']);
    equal(w.type, 'memoryverse');
    assert(w.students === true, 'turned on for students at the owner’s request');
    assert(!w.guest, 'it asks the desk’s server for the text');
    const s = { ref: 'PSA.23.1', version: 'esv', text: 'The LORD is my shepherd' };
    w.init(s);
    equal(s.text, undefined, 'ESV words are never kept in the card');
  });

  it('both pages load memory mode and the weekly card', () => {
    for (const page of ['index.html', 'embed.html']) {
      const html = fs.readFileSync(path.join(__dirname, '..', 'public', page), 'utf8');
      for (const f of ['/js/bible-memory.js', '/js/widgets/memoryverse.js', '/css/bible-memory.css']) assert(html.includes(`${f}?v=`), `${page}: ${f}`);
      assert(html.indexOf('/js/bible-memory.js') < html.indexOf('/js/widgets/bible.js'), `${page}: before the Bible card, so it hears the keys first`);
    }
  });
});

// ===================================================================
describe('companion books', () => {
  const C = require('../public/js/companion-books');
  const B = require('../public/js/bible-books');
  const ids = (text) => C.readBased(text).ranges.map((r) => `${r.code}.${r.c1}${r.v1 != null ? `:${r.v1}` : ''}-${r.c2}${r.v2 != null ? `:${r.v2}` : ''}`);
  const on = (q) => C.parallels(B.parse(q).refs[0], 12, ['egw']).map((ch) => `${ch.book.code} ${ch.n}`);
  const egw = C.books.filter((b) => b.collection.id === 'egw');

  it('holds only whole books she wrote and saw published, no compilations', () => {
    // Not Prophets and Kings: published in 1917, two years after her death.
    equal(egw.map((b) => b.code), ['PP', 'DA', 'AA', 'GC', 'SC', 'COL', 'MB', 'MH', 'Ed']);
    for (const b of egw) assert(b.chapters.length >= 6 && b.chapters.every((ch, i) => ch.n === i + 1), `${b.code} has its chapters in order`);
  });

  it('says plainly that they are not Scripture', () => {
    for (const col of C.COLLECTIONS) assert(/^Not Scripture\./.test(col.notice) && /tested by (it|them)\./.test(col.notice), col.id);
  });

  it('reads every “This chapter is based on” note as printed, with nothing left over', () => {
    let notes = 0;
    for (const b of C.books) for (const ch of b.chapters) {
      if (!ch.based) { equal(ch.ranges, [], `${b.code} ${ch.n} has no note, so no passage`); continue; }
      notes += 1;
      const { ranges, errors } = C.readBased(ch.based);
      equal(errors, [], `${b.code} ${ch.n}: ${ch.based}`);
      assert(ranges.length, `${b.code} ${ch.n}`);
    }
    assert(notes > 200, `${notes} notes`);
  });

  it('knows a comma from a semicolon, and “to” and “and” as the books print them', () => {
    equal(ids('Luke 1:5-23, 57-80; 3:1-18; Matthew 3:1-12'), ['LUK.1:5-1:23', 'LUK.1:57-1:80', 'LUK.3:1-3:18', 'MAT.3:1-3:12']);
    equal(ids('Luke 2:39, 40'), ['LUK.2:39-2:39', 'LUK.2:40-2:40']);
    equal(ids('Genesis 34; 35; 37'), ['GEN.34-34', 'GEN.35-35', 'GEN.37-37']);
    equal(ids('Genesis 1 and 2'), ['GEN.1-1', 'GEN.2-2']);
    equal(ids('Genesis 13; to 15;; 17: 1-16; 18'), ['GEN.13-15', 'GEN.17:1-17:16', 'GEN.18-18']);
    equal(ids('Exodus 1 to Exodus 4'), ['EXO.1-4']);
    equal(ids('Genesis 4:25 to 6:2'), ['GEN.4:25-6:2']);
    equal(ids('Joshua 1 to 5:12'), ['JOS.1:1-5:12']);
    equal(ids('1 Samuel 22:20- 23; 23-27.'), ['1SA.22:20-22:23', '1SA.23-27']);
    equal(ids('Acts 4:32-37 to 5:11'), ['ACT.4:32-5:11']);
    equal(ids('the Epistles to the Thessalonians'), ['1TH.1-5', '2TH.1-3']);
    equal(ids('the Epistles of John'), ['1JN.1-5', '2JN.1-1', '3JN.1-1']);
    equal(ids('the Second Epistle to Timothy'), ['2TI.1-4']);
    equal(ids('Acts 28:11-31 and the Epistle to Philemon'), ['ACT.28:11-28:31', 'PHM.1-1']);
    equal(ids('the Epistles to the Colossians and the Philippians'), ['COL.1-4', 'PHP.1-4']);
    equal(C.readBased('Hezekiah 4').errors.length, 1);
  });

  it('finds the chapters written on a passage, and only those', () => {
    equal(on('John 4'), ['DA 19', 'DA 20']);
    equal(on('John 4:7'), ['DA 19']);
    equal(on('John 3:16'), ['DA 17']);
    equal(on('Genesis 1'), ['PP 2']);
    equal(on('Daniel 3:25'), []);
    equal(on('Luke 10:30'), ['DA 54', 'COL 27']);
    equal(on('Jude 3'), []);
    const well = C.parallels(B.parse('John 4:7').refs[0], 12, ['egw'])[0];
    equal(C.chapterLabel(well), 'Ch. 19 · At Jacob’s Well');
    equal(C.readUrl(well), 'https://egwwritings.org/read?panels=p130.815');
    equal(C.basedLabel(well), 'John 4:1–42');
  });

  it('says honestly which Bible books it has nothing on', () => {
    assert(C.coversBook('JHN', ['egw']) && C.coversBook('GEN', ['egw']));
    assert(!C.coversBook('JUD', ['egw']));
    assert(C.coversBook('JUD'), 'Clarke covers every chapter');
  });

  it('corrects a plain misprint openly, keeping what was printed', () => {
    const calvary = C.books.find((b) => b.code === 'DA').chapters[77];
    equal(calvary.title, 'Calvary');
    assert(/Mark 14:20-38/.test(calvary.printed) && /Mark 15:20-38/.test(calvary.based) && calvary.fixed);
    assert(on('Mark 15:24').includes('DA 78') && !on('Mark 14:22').includes('DA 78'));
    const agrippa = C.books.find((b) => b.code === 'AA').chapters[40];
    equal([agrippa.printed, agrippa.based], ['25:13-27; 26', 'Acts 25:13-27; 26']);
    equal(C.basedLabel(agrippa), 'Acts 25:13–27; Acts 26');
  });

  it('is its own tool, on for students too (the owner said yes) unless the school turns it off', () => {
    const w = loadWidget('companions');
    assert(w.students === true, 'students: the owner said yes on 2026-12-05');
    equal(w.guest, undefined);
    const policy = require('../server/policy');
    assert(policy.resolve('student', null, {}).has('companions'), 'students: on by default');
    assert(policy.resolve('teacher', null, {}).has('companions'), 'teachers: on');
  });

  it('gives each author a switch of its own in Tools by role: teachers and students on, a school can turn it off', () => {
    const tools = require('../server/tools');
    const policy = require('../server/policy');
    const keys = ['egw', 'clarke', 'wesley', 'henry', 'barnes', 'bunyan', 'spurgeon', 'murray', 'smith', 'andrews', 'waggoner'].map((k) => `companions-${k}`);
    equal(tools.COMPANION_FEATURES.map((f) => f.type), keys);
    for (const k of keys) {
      const f = tools.FEATURES.find((x) => x.key === k);
      assert(f && f.students === true && /not Scripture/i.test(f.group) && /^Not Scripture\./.test(f.description), k);
      assert(/^[a-z0-9][a-z0-9_-]{0,39}$/.test(k), 'a key Signify ID accepts');
      assert(policy.resolve('teacher', null, {}).has(k), `${k}: teachers by default`);
      assert(policy.resolve('student', null, {}).has(k), `${k}: students on by default`);
    }
    // A school that has turned Adam Clarke off for teachers (and so for everyone).
    const school = { 'companions-clarke': false };
    assert(!policy.resolve('teacher', school, {}).has('companions-clarke'));
    assert(policy.resolve('teacher', school, {}).has('companions-egw'));
    equal(C.allowedFrom([...policy.resolve('teacher', school, {})]), ['egw', 'wesley', 'henry', 'barnes', 'bunyan', 'spurgeon', 'murray', 'smith', 'andrews', 'waggoner']);
    equal(C.allowedFrom(undefined), []);
  });

  it('names each author’s tradition, and says each is not Scripture', () => {
    equal(C.COLLECTIONS.map((c) => C.authorLabel(c)), [
      'Ellen G. White · Seventh-day Adventist', 'Adam Clarke · Methodist (Wesleyan)', 'John Wesley · Methodist (Anglican)',
      'Matthew Henry · English Presbyterian (Nonconformist)', 'Albert Barnes · Presbyterian',
      'John Bunyan · Reformed (Particular Baptist)', 'Charles H. Spurgeon · Reformed Baptist', 'Andrew Murray · Dutch Reformed',
      'Uriah Smith · Seventh-day Adventist', 'J. N. Andrews · Seventh-day Adventist', 'E. J. Waggoner · Seventh-day Adventist',
    ]);
  });

  it('says who every author was and what every book is, for any Christian reader', () => {
    for (const col of C.COLLECTIONS) {
      assert(col.about.length > 150 && /\(\w*\s*\d{4}–\d{4}\)/.test(col.about), `${col.id}: dates and a real introduction`);
      assert(!/\b(we|our|us)\b/i.test(col.about), `${col.id}: written about the author, not from inside one church`);
    }
    for (const b of C.books) {
      assert(b.about.length > 60, `${b.code}: says what the book is`);
      assert(/edition|text|Opens|printing/i.test(b.about), `${b.code}: says which edition or text the link opens`);
      assert(!/\b(we|our|us)\b/i.test(b.about.replace(/“[^”]*”/g, '')), `${b.code}: no “we” outside a quotation`);
    }
  });

  it('leaves out compilations and anything finished by others after the author’s death', () => {
    const titles = C.books.map((b) => b.title).join(' | ');
    for (const no of [/Prophets and Kings/, /My Utmost/, /Adventist Home/, /Last Day Events/, /Divine Healing/]) assert(!no.test(titles), String(no));
    equal(C.COLLECTIONS.find((c) => c.id === 'chambers'), undefined);
    assert(/1897/.test(C.books.find((b) => b.code === 'DAR').about) && /not the 1944/.test(C.books.find((b) => b.code === 'DAR').about));
    assert(/1873/.test(C.books.find((b) => b.code === 'HSFD').about) && /Conradi/.test(C.books.find((b) => b.code === 'HSFD').about));
    assert(/Bengel/.test(C.books.find((b) => b.code === 'WEN').about), 'Wesley says he drew on Bengel');
  });

  it('links each commentary only where it is the author’s own work', () => {
    const hits = (q, id) => C.parallels(B.parse(q).refs[0], 12, [id]).map((ch) => C.readUrl(ch));
    // Matthew Henry finished Genesis to Acts; Romans on were written by others.
    equal(hits('Acts 28', 'henry'), ['https://biblehub.com/commentaries/mhcw/acts/28.htm']);
    equal(hits('Genesis 1', 'henry'), ['https://biblehub.com/commentaries/mhcw/genesis/1.htm']);
    equal(hits('Romans 8', 'henry'), []);
    // Wesley and Barnes: the New Testament.
    equal(hits('John 4', 'wesley'), ['https://biblehub.com/commentaries/wes/john/4.htm']);
    equal(hits('Psalm 23', 'wesley'), []);
    equal(hits('1 Cor 13', 'barnes'), ['https://biblehub.com/commentaries/barnes/1_corinthians/13.htm']);
    equal(hits('Isaiah 53', 'barnes'), []);
    assert(C.coversBook('GEN', ['henry']) && !C.coversBook('ROM', ['henry']) && !C.coversBook('GEN', ['wesley']));
  });

  it('opens Uriah Smith on his chapter for each chapter of Daniel and Revelation', () => {
    const dar = C.books.find((b) => b.code === 'DAR');
    equal(dar.chapters.length, 34);
    equal(C.parallels(B.parse('Daniel 3:25').refs[0], 12, ['smith']).map((ch) => [C.chapterLabel(ch), C.readUrl(ch)]),
      [['On Daniel 3: The Fiery Ordeal', 'https://egwwritings.org/read?panels=p12861.487']]);
    equal(C.parallels(B.parse('Rev 14:6-12').refs[0], 12, ['smith']).map((ch) => ch.title), ['On Revelation 14: The Three Messages']);
    equal(C.books.find((b) => b.code === 'HSFD').chapters.length, 27);
    equal(C.books.find((b) => b.code === 'CHR').chapters.length, 13);
  });

  it('opens Adam Clarke on every Bible chapter a passage touches', () => {
    const at = (q) => C.parallels(B.parse(q).refs[0], 12, ['clarke']).map((ch) => C.readUrl(ch));
    equal(at('John 3:16-4:2'), ['https://biblehub.com/commentaries/clarke/john/3.htm', 'https://biblehub.com/commentaries/clarke/john/4.htm']);
    equal(at('Song 2:1'), ['https://biblehub.com/commentaries/clarke/songs/2.htm']);
    equal(at('1 Sam 17'), ['https://biblehub.com/commentaries/clarke/1_samuel/17.htm']);
    equal(at('Ps 119:105'), ['https://biblehub.com/commentaries/clarke/psalms/119.htm']);
    equal(C.chapterLabel(C.parallels(B.parse('Jude 3').refs[0], 12, ['clarke'])[0]), 'On Jude 1');
  });

  it('keeps Bunyan to the three books asked for, never his tract against the seventh-day Sabbath', () => {
    const bunyan = C.books.filter((b) => b.collection.id === 'bunyan');
    equal(bunyan.map((b) => b.title), ['The Pilgrim’s Progress (Parts 1 and 2)', 'Grace Abounding to the Chief of Sinners', 'The Holy War']);
    for (const b of bunyan) assert(!/sabbath/i.test(b.title), b.title);
    for (const b of bunyan) assert(/^https:\/\/(ccel\.org|www\.gutenberg\.org)\//.test(b.url), b.url);
  });

  it('keeps Murray to the three books asked for, in editions printed in his lifetime', () => {
    equal(C.books.filter((b) => b.collection.id === 'murray').map((b) => [b.title, b.year]),
      [['Abide in Christ', 1882], ['With Christ in the School of Prayer', 1885], ['Humility: The Beauty of Holiness', 1895]]);
  });

  it('the Bible widget keeps a show/hide choice for the companion box', () => {
    const s = {};
    loadWidget('bible').init(s);
    equal(s.companions, true);
  });
});

// ===================================================================
describe('companion books kept on the desk (read and searched in the Bible card)', () => {
  const comp = require('../server/companions');
  const C = require('../public/js/companion-books');

  it('Clarke on John 3:16 is his note on that verse; Henry on John 3 starts with his note on the chapter', () => {
    const d = comp.notes('clarke', 'JHN.3.16');
    equal(d.label, 'John 3:16');
    assert(d.notes.some((n) => n.v <= 16 && n.to >= 16 && /^For God so loved/i.test(n.text)), 'has the verse, without a repeated "Verse 16" heading');
    const ch = comp.notes('henry', 'JHN.3');
    equal(ch.notes[0].v, 0, 'a note on the whole chapter comes first');
    assert(ch.notes.every((n, i, a) => !i || n.v >= a[i - 1].v), 'in verse order');
    assert(/^https:\/\//.test(d.link));
  });

  it('keeps each commentary to what its author wrote on', () => {
    throws(() => comp.notes('henry', 'ROM.1'), /did not write/);
    throws(() => comp.notes('wesley', 'GEN.1'), /did not write/);
    throws(() => comp.notes('barnes', 'PSA.23'), /did not write/);
    assert(comp.notes('henry', 'ACT.2').notes.length > 0, 'Henry reaches Acts');
    assert(comp.notes('clarke', 'REV.22').notes.length > 0, 'Clarke reaches Revelation');
    throws(() => comp.notes('egw', 'JHN.3'), /not kept/);
  });

  it('Clarke, Wesley, Henry and Barnes have a text for every book they cover', () => {
    const B = require('../public/js/bible-books');
    for (const id of ['clarke', 'wesley', 'henry', 'barnes']) {
      const col = C.COLLECTIONS.find((c) => c.id === id);
      for (const b of B.BOOKS.filter((x) => !col.covers || col.covers(x))) {
        assert(fs.existsSync(path.join(__dirname, '..', 'texts', id, `${b.code}.json.gz`)), `${id} ${b.code}`);
      }
    }
  });

  it('every book marked as kept here has its text, with titled chapters', () => {
    for (const b of C.books.filter((x) => x.local)) {
      const d = comp.book(b.collection.id, b.code);
      assert(d.chapters.length > 1, b.code);
      assert(d.chapters.every((ch) => ch.title), b.code);
      const one = comp.book(b.collection.id, b.code, 1);
      assert(one.chapter.text.length > 500, `${b.code} chapter 1`);
    }
    throws(() => comp.book('bunyan', 'PILG', 999), /no such chapter/);
    throws(() => comp.book('egw', 'MB'), /not kept/);
    throws(() => comp.book('../x', 'PILG'), /not kept/);
  });

  it('Morning and Evening: 732 readings, each on its passage, shown beside the Bible', () => {
    const d = comp.book('spurgeon', 'MORN');
    equal(d.chapters.length, 732);
    assert(d.chapters.every((ch) => ch.based), 'every reading has its text');
    const B = require('../public/js/bible-books');
    const ref = B.parse('Psalm 23').refs[0];
    assert(C.parallels(ref, 1, ['spurgeon']).length > 0, 'a reading on Psalm 23');
  });

  it('search finds the companion books, best first, only from the authors allowed', () => {
    const r = comp.search('born again', ['clarke', 'bunyan', 'spurgeon']);
    assert(r.results.length > 0);
    assert(r.results.every((g) => ['clarke', 'bunyan', 'spurgeon'].includes(g.collection)));
    const clarke = r.results.find((g) => g.collection === 'clarke');
    assert(clarke && clarke.hits.length <= 8 && clarke.total >= clarke.hits.length);
    assert(clarke.hits.every((h) => h.kind === 'notes' && /born/i.test(h.snippet)));
    equal(comp.search('born again', []).results, []);
    throws(() => comp.search(' ', ['clarke']), /Type a word/);
  });

  it('a readable item is a kept commentary or a kept book; Mount of Blessing stays a link', () => {
    const B = require('../public/js/bible-books');
    const ref = B.parse('John 3').refs[0];
    const all = C.parallels(ref, 1, C.COLLECTIONS.map((c) => c.id));
    assert(all.some((ch) => ch.book.code === 'DA' && C.readable(ch)), 'The Desire of Ages reads here');
    assert(all.some((ch) => ch.book.collection.id === 'clarke' && C.readable(ch)), 'Clarke reads here');
    const mb = C.books.find((b) => b.code === 'MB');
    assert(!mb.local && mb.chapters.every((ch) => !C.readable(ch)), 'no public-domain copy of MB: a link');
  });

  it('every kept book says which printing its text is, and none of it comes from EGW Writings', () => {
    for (const b of C.books.filter((x) => x.local)) {
      assert(b.textFrom && !/EGW Writings/i.test(b.textFrom), b.code);
      if (b.collection.id === 'egw' || ['smith', 'andrews', 'waggoner'].includes(b.collection.id)) {
        const d = comp.book(b.collection.id, b.code);
        equal(d.chapters.length, b.chapters.length, `${b.code} chapters line up with the list`);
        assert(d.chapters.every((ch, i) => comp.book(b.collection.id, b.code, i).chapter.text.length > 1000), `${b.code}: no empty chapter`);
      }
    }
  });

  it('the kept Desire of Ages chapter is the one the passage link names', () => {
    const B = require('../public/js/bible-books');
    const ch = C.parallels(B.parse('John 4:1-42').refs[0], 1, ['egw']).find((x) => x.book.code === 'DA');
    const n = ch.book.chapters.indexOf(ch);
    const d = comp.book('egw', 'DA', n);
    assert(/Samaria|Sychar|Jacob/.test(d.chapter.text), d.chapter.title);
  });

  it('every kept book chapter opens on a whole first word, with no picture markers', () => {
    for (const b of C.books.filter((x) => x.local && !x.collection.perChapter)) {
      const n = comp.book(b.collection.id, b.code).chapters.length;
      for (let i = 0; i < n; i++) {
        const t = comp.book(b.collection.id, b.code, i).chapter.text;
        assert(/^["“‘’'(]*[A-Z0-9]/.test(t) && !/^\[(Illustration|Picture)/m.test(t), `${b.code} ${i}: ${t.slice(0, 40)}`);
      }
    }
    // the scans' first words, put back by hand
    equal(comp.book('egw', 'DA', 0).chapter.text.slice(0, 8), 'HIS name');
    equal(comp.book('egw', 'COL', 1).chapter.text.slice(0, 6), 'BY the');
    assert(comp.book('bunyan', 'PILG').chapters.some((c, i) => comp.book('bunyan', 'PILG', i).chapter.text.startsWith('Courteous Companions,')), 'Pilgrim’s Progress Part 2 opening');
  });

  it('The Great Controversy is the 1911 edition, with its own chapter names', () => {
    const d = comp.book('egw', 'GC');
    equal([3, 28, 34, 35].map((i) => d.chapters[i - 1].title), ['The Apostasy', 'The Investigative Judgment', 'Spiritualism', 'Aims of the Papacy']);
  });

  it('the Bible card keeps an open companion reading, and drops a bad one', () => {
    const w = loadWidget('bible');
    let s = { read: { c: 'clarke', r: 'JHN.3.16' } }; w.init(s); equal(s.read, { c: 'clarke', r: 'JHN.3.16' });
    s = { read: { c: 'bunyan', b: 'PILG', n: 3 } }; w.init(s); equal(s.read, { c: 'bunyan', b: 'PILG', n: 3 });
    s = { read: { c: 'bunyan', b: '../x', n: 3 } }; w.init(s); equal(s.read, null);
    s = { read: { c: 'clarke', r: '<b>' } }; w.init(s); equal(s.read, null);
    s = {}; w.init(s); equal(s.read, null);
  });

  it('Bible word search: KJV/WEB without a searchable twin say so; one word is not enough', async () => {
    const bible = require('../server/bible');
    let msg = '';
    try { await bible.search('kjv', 'so loved'); } catch (e) { msg = e.message; }
    assert(/search/i.test(msg), msg);
    msg = '';
    try { await bible.search('kjv', 'a'); } catch (e) { msg = e.message; }
    assert(/word or two/.test(msg), msg);
  });
});

// ===================================================================
describe('Bible places (links to Classroom Atlas)', () => {
  const T = require('../public/js/bible-text');
  const Places = require('../public/js/bible-places');
  const B = require('../public/js/bible-books');
  const names = (blocks) => blocks.flatMap((b) => (b.pieces || []).flatMap((p) => p.places.map((x) => `${p.text.slice(x.from, x.to)}=${x.place.name}`)));

  it('the place list is the atlas’s own, generated, and names only located places', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'bible-places.js'), 'utf8');
    assert(src.startsWith('// GENERATED'), 'made by classroom-atlas/tools/emit-desk-places.js, not edited by hand');
    assert(Places.count > 300, `${Places.count} places`);
    equal(Places.unlocated, []);
    equal(!!Places.find('Sychar'), true);
  });

  it('finds the places in a passage by the atlas’s rules', () => {
    const blocks = T.fromVerses([
      { c: 4, v: 4, text: 'He needed to pass through Samaria.' },
      { c: 4, v: 5, text: 'So he came to a city of Samaria, called Sychar, near the parcel of ground that Jacob gave to his son Joseph.' },
    ]);
    T.findPlaces(blocks, Places);
    equal(names(blocks), ['Samaria=Samaria', 'Samaria=Samaria', 'Sychar=Sychar']);
  });

  it('a name that is a person or a tribe is not a place without a cue', () => {
    const blocks = T.fromVerses([{ c: 1, v: 1, text: 'Judah begot Perez. The sons of Benjamin went into the land of Judah.' }]);
    T.findPlaces(blocks, Places);
    equal(names(blocks), ['Judah=Judah']);
  });

  it('a two-word place split across two verses is still one place', () => {
    const blocks = T.fromVerses([{ c: 16, v: 12, text: 'And they came to Caesarea' }, { c: 16, v: 13, text: 'Philippi, and he asked.' }]);
    T.findPlaces(blocks, Places);
    equal(names(blocks), ['Caesarea=Caesarea Philippi', 'Philippi=Caesarea Philippi']);
  });

  it('cuts a word where the place is, leaving its punctuation outside the link', () => {
    const spans = [{ from: 10, to: 16, place: { name: 'Sychar' } }];
    equal(T.cut('Sychar,', 10, spans).map((r) => [r.text, r.place && r.place.name]), [['Sychar', 'Sychar'], [',', null]]);
    equal(T.cut('called', 3, spans).map((r) => r.text), ['called']);
  });

  it('with no place list (it failed to load) nothing is linked', () => {
    const blocks = T.findPlaces(T.fromVerses([{ c: 4, v: 5, text: 'a city of Samaria' }]), null);
    equal(names(blocks), []);
  });

  it('links to the passage on Classroom Atlas, flown to the place', () => {
    const ref = B.parse('John 4:1-6').refs[0];
    equal(B.mapsUrl(ref), 'https://maps.signify.one/?passage=John%204%3A1-6');
    equal(B.mapsUrl(ref, 'Sychar'), 'https://maps.signify.one/?passage=John%204%3A1-6&place=Sychar');
    equal(B.mapsUrl(ref, 'Caesarea Philippi'), 'https://maps.signify.one/?passage=John%204%3A1-6&place=Caesarea%20Philippi');
  });

  it('plain text is the reading alone, without headings', () => {
    const blocks = [{ t: 'h', text: 'Jesus and the Woman of Samaria' }, ...T.fromVerses([{ c: 4, v: 5, text: 'Sychar.' }])];
    equal(T.plainText(blocks), 'Sychar.');
  });
});

// ===================================================================
describe('Bible text from the server', () => {
  const bibleSrv = require('../server/bible');
  const env = { ...process.env };
  const restore = () => { bibleSrv._setFetch(null); process.env.ESV_API_KEY = env.ESV_API_KEY || ''; process.env.API_BIBLE_KEY = env.API_BIBLE_KEY || ''; bibleSrv._reset(); };
  // These share the module's keys and cache, so they take turns.
  let turn = Promise.resolve();
  const inTurn = (name, fn) => it(name, () => (turn = turn.catch(() => {}).then(fn)));
  const mock = (fn) => bibleSrv._setFetch(fn);
  const reply = (status, body) => ({ ok: status < 400, status, json: async () => body });

  inTurn('with no keys offers the free KJV and WEB, and fetches from bible-api.com', async () => {
    process.env.ESV_API_KEY = ''; process.env.API_BIBLE_KEY = '';
    const asked = [];
    mock(async (url) => { asked.push(String(url)); return reply(200, { verses: [{ chapter: 3, verse: 16, text: 'For God so loved\n' }], translation_name: 'King James Version', translation_note: 'Public Domain' }); });
    try {
      const v = await bibleSrv.versions();
      equal(v.versions.map((x) => x.id), ['kjv', 'web']);
      equal(v.keys, { esv: false, apiBible: false });
      const p = await bibleSrv.passage('kjv', 'JHN.3.16');
      equal(p.kind, 'verses');
      equal(p.verses, [{ c: 3, v: 16, text: 'For God so loved' }]);
      equal(p.label, 'John 3:16');
      equal(asked, ['https://bible-api.com/John%203%3A16?translation=kjv']);
      await bibleSrv.passage('kjv', 'JHN.3.16');
      equal(asked.length, 1, 'the second came from the cache');
    } finally { restore(); }
  });

  inTurn('refuses a reference or translation it does not know, before asking anyone', async () => {
    let asked = 0;
    mock(async () => { asked += 1; return reply(200, {}); });
    try {
      for (const [v, r] of [['kjv', 'JHN.3.16;DROP'], ['kjv', 'https://evil.test/'], ['esv', 'JHN.3.16'], ['ab-nope', 'JHN.3.16'], ['../x', 'JHN.3']]) {
        let status = 0;
        try { await bibleSrv.passage(v, r); } catch (e) { status = e.status; }
        equal(status, 400, `${v} ${r} refused`);
      }
      equal(asked, 0, 'nothing reached the network');
    } finally { restore(); }
  });

  inTurn('sends the ESV key to Crossway only, as a header, and hands back the HTML', async () => {
    process.env.ESV_API_KEY = 'esv-test-key'; process.env.API_BIBLE_KEY = '';
    const seen = [];
    mock(async (url, opts) => { seen.push({ url: String(url), auth: opts.headers.authorization }); return reply(200, { passages: ['<p><b class="verse-num" id="v43003016-1">16 </b>For God</p>'] }); });
    try {
      const v = await bibleSrv.versions();
      equal(v.default, 'esv', 'the ESV comes first when there is a key');
      const p = await bibleSrv.passage('esv', 'JHN.3.16-JHN.3.18');
      equal(p.kind, 'html');
      assert(/verse-num/.test(p.html));
      assert(/Crossway/.test(p.copyright), 'the ESV notice travels with the text');
      equal(seen.length, 1);
      assert(seen[0].url.startsWith('https://api.esv.org/v3/passage/html/?q=John+3%3A16-18&'), seen[0].url);
      assert(!seen[0].url.includes('esv-test-key'), 'the key is never in the URL');
      equal(seen[0].auth, 'Token esv-test-key');
    } finally { restore(); }
  });

  inTurn('lists API.Bible’s translations with the familiar ones first, and reads a passage', async () => {
    process.env.ESV_API_KEY = ''; process.env.API_BIBLE_KEY = 'ab-test-key';
    const seen = [];
    mock(async (url, opts) => {
      const u = String(url);
      seen.push({ u, key: opts.headers['api-key'] });
      if (u.includes('/bibles?')) {
        return reply(200, { data: [
          { id: 'aaaaaaaaaaaaaaaa-01', abbreviationLocal: 'TPT', nameLocal: 'The Passion Translation' },
          { id: '78a9f6124f344018-01', abbreviationLocal: 'NIV', nameLocal: 'New International Version' },
          { id: '78a9f6124f344018-02', abbreviationLocal: 'NIV', nameLocal: 'New International Version' },
          { id: 'de4e12af7f28f599-02', abbreviationLocal: 'KJV', nameLocal: 'King James (Authorised) Version' },
          { id: 'bad id!', abbreviationLocal: 'X', nameLocal: 'Broken' },
        ] });
      }
      return reply(200, { data: { content: '<p class="p"><span data-number="16" data-sid="JHN 3:16" class="v">16</span>For God</p>', copyright: 'NIV® ©' } });
    });
    try {
      const v = await bibleSrv.versions();
      equal(v.versions.map((x) => x.abbrev), ['NIV', 'KJV', 'WEB', 'TPT'], 'one NIV, the free KJV not repeated, the familiar ones first');
      const niv = v.versions[0].id;
      equal(niv, 'ab-78a9f6124f344018-01');
      const p = await bibleSrv.passage(niv, 'JHN.3.16');
      equal(p.kind, 'html');
      equal(p.copyright, 'NIV® ©');
      equal(p.link, 'https://api.bible', 'a visible link to api.bible, as its terms ask');
      assert(/NIV · New International Version · Bible text from API\.Bible/.test(p.cite), p.cite);
      const last = seen[seen.length - 1];
      assert(last.u.startsWith('https://rest.api.bible/v1/bibles/78a9f6124f344018-01/passages/JHN.3.16?'), last.u);
      equal(last.key, 'ab-test-key');
    } finally { restore(); }
  });

  inTurn('keeps to Crossway’s terms: no stored ESV text, and no more than half a book', async () => {
    process.env.ESV_API_KEY = 'esv-test-key'; process.env.API_BIBLE_KEY = '';
    let asked = 0;
    mock(async () => { asked += 1; return reply(200, { passages: ['<p><b class="verse-num" id="v50001001-1">1 </b>Paul</p>'] }); });
    try {
      const p = await bibleSrv.passage('esv', 'PHP.1');
      await bibleSrv.passage('esv', 'PHP.1');
      equal(asked, 2, 'asked Crossway both times: the ESV is never cached');
      equal(p.link, 'https://www.esv.org/', 'with the link Crossway asks for');
      let status = 0;
      try { await bibleSrv.passage('esv', 'PHP.1-PHP.3'); } catch (e) { status = e.status; }
      equal(status, 400, 'three of Philippians’ four chapters is more than half');
      await bibleSrv.passage('esv', 'PHP.1-PHP.2');
      await bibleSrv.passage('esv', '2JN.1');
      equal(asked, 4, 'half a book, and a one-chapter book, are fine');
    } finally { restore(); }
  });

  inTurn('reports every API.Bible view, cached or not, with random ids and nothing else', async () => {
    process.env.ESV_API_KEY = ''; process.env.API_BIBLE_KEY = 'ab-test-key';
    const fums = [];
    let passagesAsked = 0;
    mock(async (url) => {
      const u = String(url);
      if (u.startsWith('https://fums.api.bible/')) { fums.push(new URL(u)); return reply(200, {}); }
      if (u.includes('/bibles?')) return reply(200, { data: [{ id: '78a9f6124f344018-01', abbreviationLocal: 'NIV', nameLocal: 'New International Version' }] });
      passagesAsked += 1;
      assert(u.includes('fums-version=3'), u);
      return reply(200, { data: { content: '<p>For God</p>', copyright: 'NIV' }, meta: { fumsToken: 'tok.en+123/abc=' } });
    });
    try {
      const viewer = { device: '11111111-2222-3333-4444-555555555555', session: 'someone@school.example' };
      const first = await bibleSrv.passage('ab-78a9f6124f344018-01', 'JHN.3.16', viewer);
      const second = await bibleSrv.passage('ab-78a9f6124f344018-01', 'JHN.3.16', viewer);
      await new Promise((r) => setTimeout(r, 5));
      equal(passagesAsked, 1, 'the second came from the cache');
      equal(fums.length, 2, 'and was reported all the same');
      assert(!('fums' in first) && !('fums' in second), 'the token stays on the server');
      equal([...fums[1].searchParams.keys()], ['t', 'dId', 'sId']);
      equal(fums[1].searchParams.get('t'), 'tok.en+123/abc=');
      equal(fums[1].searchParams.get('dId'), viewer.device);
      assert(!fums[1].href.includes('school'), 'anything that is not a random id is replaced');
    } finally { restore(); }
  });

  inTurn('a failed usage report never costs anybody the passage', async () => {
    process.env.ESV_API_KEY = ''; process.env.API_BIBLE_KEY = 'ab-test-key';
    mock(async (url) => {
      const u = String(url);
      if (u.startsWith('https://fums.api.bible/')) throw new Error('down');
      if (u.includes('/bibles?')) return reply(200, { data: [{ id: '78a9f6124f344018-01', abbreviationLocal: 'NIV', nameLocal: 'NIV' }] });
      return reply(200, { data: { content: '<p>For God</p>' }, meta: { fumsToken: 'token-123456' } });
    });
    const err = console.error; const logged = []; console.error = (...a) => logged.push(a.join(' '));
    try {
      equal((await bibleSrv.passage('ab-78a9f6124f344018-01', 'JHN.3.16')).kind, 'html');
      await new Promise((r) => setTimeout(r, 5));
      equal(logged.length, 1);
      assert(!logged[0].includes('token-123456'), logged[0]);
    } finally { console.error = err; restore(); }
  });

  inTurn('hands back where the ESV audio is, and nothing but that address', async () => {
    process.env.ESV_API_KEY = 'esv-test-key'; process.env.API_BIBLE_KEY = '';
    let to = 'https://audio.esv.org/hw/John%203.mp3';
    const seen = [];
    mock(async (url, opts) => { seen.push({ url: String(url), opts }); return { ok: false, status: 302, headers: { get: () => to } }; });
    const err = console.error; console.error = () => {};
    try {
      const a = await bibleSrv.audio('esv', 'JHN.3');
      equal(a.tracks, [{ label: 'John 3', url: to }]);
      equal(a.link, 'https://www.esv.org/');
      assert(/Crossway/.test(a.credit));
      equal(seen[0].url, 'https://api.esv.org/v3/passage/audio/?q=John+3');
      equal(seen[0].opts.redirect, 'manual', 'the MP3 itself is never fetched here');
      equal(seen[0].opts.headers.authorization, 'Token esv-test-key');
      await bibleSrv.audio('esv', 'JHN.3');
      equal(seen.length, 2, 'not stored');
      for (const bad of ['https://evil.test/x.mp3', 'http://audio.esv.org/x.mp3', 'https://audio.esv.org.evil.test/x.mp3', null]) {
        to = bad;
        let status = 0;
        try { await bibleSrv.audio('esv', 'JHN.3'); } catch (e) { status = e.status; }
        equal(status, 502, `${bad} refused`);
      }
      const asked = seen.length;
      for (const [v, r] of [['esv', 'PHP.1-PHP.3'], ['kjv', 'JHN.3'], ['esv', 'JHN.3;x']]) {
        let status = 0;
        try { await bibleSrv.audio(v, r); } catch (e) { status = e.status; }
        equal(status, 400, `${v} ${r}`);
      }
      equal(seen.length, asked, 'refused before asking');
    } finally { console.error = err; restore(); }
  });

  inTurn('offers the World English Bible recording a chapter at a time, from eBible.org', async () => {
    process.env.ESV_API_KEY = ''; process.env.API_BIBLE_KEY = '';
    mock(async () => { throw new Error('nothing to ask'); });
    try {
      const v = await bibleSrv.versions();
      equal(v.versions.map((x) => [x.id, !!x.audio]), [['kjv', false], ['web', true]]);
      const a = await bibleSrv.audio('web', 'PSA.119.1-PSA.119.8');
      equal(a.tracks, [{ label: 'Psalms 119', url: 'https://ebible.org/eng-web/audio/19_Psalms/0597%20Psalms-One%20Hundred%20Nineteen.mp3' }]);
      assert(/whole chapter/.test(a.note));
      equal((await bibleSrv.audio('web', 'JHN.3-JHN.4')).tracks.map((t) => t.label), ['John 3', 'John 4']);
      const table = require('../server/web-audio.json');
      for (const book of require('../public/js/bible-books').BOOKS) {
        equal(table[book.code].files.length, book.chapters, book.name);
        assert(table[book.code].files.every((f) => /^[\w%.-]+\.mp3$/.test(f)), book.name);
      }
    } finally { restore(); }
  });

  it('has a BibleProject overview for every book, none of it contacted until Play', () => {
    const Vids = require('../public/js/bible-videos');
    const B = require('../public/js/bible-books');
    for (const book of B.BOOKS) {
      const list = Vids.forBook(book.code, 1, book.name);
      assert(list.length, book.name);
      assert(list.every((v) => /^[\w-]{11}$/.test(v.id)), book.name);
    }
    equal(Vids.forBook('JHN', 3, 'John')[0].label, 'John overview, part 1');
    equal(Vids.forBook('JHN', 14, 'John')[0].label, 'John overview, part 2');
    equal(Vids.forBook('2KI', 20, '2 Kings')[0].label, '1–2 Kings overview');
    equal(Vids.forBook('JHN', 3, 'John').map((v) => v.short), ['John video 1', 'John video 2']);
    equal(Vids.forBook('RUT', 1, 'Ruth')[0].short, 'Ruth video');
    assert(Vids.embedUrl('GQI72THyO5I').startsWith('https://www.youtube-nocookie.com/embed/GQI72THyO5I?'));
  });

  it('students get the audio and the videos, turned on at the owner’s request', () => {
    equal(bibleSrv.mediaFor('student'), { audio: true, video: true });
    equal(bibleSrv.mediaFor('teacher'), { audio: true, video: true });
    const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert(/media-src 'self' https:\/\/audio\.esv\.org https:\/\/ebible\.org/.test(src));
  });

  inTurn('says plainly when a service refuses the key', async () => {
    process.env.ESV_API_KEY = 'wrong'; process.env.API_BIBLE_KEY = '';
    mock(async () => reply(403, { detail: 'Invalid token.' }));
    const err = console.error; console.error = () => {};
    try {
      let msg = '';
      try { await bibleSrv.passage('esv', 'PSA.23'); } catch (e) { msg = e.message; }
      assert(/refused this desk/.test(msg), msg);
    } finally { console.error = err; restore(); }
  });
});

/** Runs a widget file with a stub browser and hands back its definition. */
// ===================================================================
describe('the Bible read-along spotlight', () => {
  const S = require('../public/js/bible-spotlight');
  const k = (v) => `esv|JHN.3.${v}`;

  it('lists each verse once, in reading order', () => {
    equal(S.verseKeys([k(1), k(1), k(2), k(2), k(3), k(1)]), [k(1), k(2), k(3)]);
  });

  it('steps a verse on and back, and says when it runs off either end', () => {
    const ks = [k(1), k(2), k(3)];
    equal(S.step(ks, k(1), 1), { key: k(2) });
    equal(S.step(ks, k(2), -1), { key: k(1) });
    equal(S.step(ks, k(3), 1), { edge: 'end' });
    equal(S.step(ks, k(1), -1), { edge: 'start' });
    equal(S.step(ks, 'gone', 1), { key: k(1) }, 'a verse no longer on the page starts again at the top');
    equal(S.step([], null, 1), { edge: 'end' });
  });

  it('keeps the lit verse when the page is redrawn, and lands on a new chapter’s first or last', () => {
    const ks = [k(1), k(2), k(3)];
    equal(S.settle(ks, k(2), null), k(2));
    equal(S.settle(ks, 'esv|JHN.2.9', null), k(1));
    equal(S.settle(ks, null, 'last'), k(3));
    equal(S.settle(ks, k(2), 'first'), k(1));
    equal(S.settle([], k(2), null), null);
  });

  it('a clicker’s PageDown/PageUp and the arrows move the verse; Shift + arrows are left for the chapter', () => {
    const a = (key, more = {}) => S.keyAction({ key, ...more });
    equal(['PageDown', 'ArrowRight', 'ArrowDown'].map((x) => a(x)), ['next', 'next', 'next']);
    equal(['PageUp', 'ArrowLeft', 'ArrowUp'].map((x) => a(x)), ['prev', 'prev', 'prev']);
    equal(a('ArrowRight', { shiftKey: true }), null);
    equal(a('ArrowLeft', { metaKey: true }), null);
    equal(a('f'), null);
    equal(a('Escape'), null);
    assert(/Shift/.test(S.HINT) && /clicker/.test(S.HINT), 'the hint names both');
  });

  it('is off until turned on, and remembered in the card’s state', () => {
    const w = loadWidget('bible', ['bible-text.js']);
    const s = {};
    w.init(s);
    equal(s.spot, false);
    const t = { spot: true };
    w.init(t);
    equal(t.spot, true);
    const u = { spot: 'yes' };
    w.init(u);
    equal(u.spot, false);
  });

  it('is loaded before the widget on the desk and in the Learning frame', () => {
    for (const page of ['index.html', 'embed.html']) {
      const html = fs.readFileSync(path.join(__dirname, '..', 'public', page), 'utf8');
      const a = html.indexOf('/js/bible-spotlight.js?v=');
      const b = html.indexOf('/js/widgets/bible.js?v=');
      assert(a > 0 && b > a, `${page}: bible-spotlight.js before widgets/bible.js`);
    }
  });

  it('only ever reads verse keys off the page, never its words', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'bible-spotlight.js'), 'utf8');
    assert(!/textContent\s*\)|innerText|innerHTML|\.data\b/.test(src.replace(/live\.textContent = [^;]+;/g, '').replace(/hint\.textContent = HINT;/, '')), 'no Bible text is read');
    assert(!/fetch\(|localStorage|console\.log/.test(src), 'nothing sent, stored or logged');
  });
});

function loadWidget(name, scripts = []) {
  const noop = () => {};
  const sandbox = { console, setTimeout, clearTimeout, URL, URLSearchParams, TextEncoder };
  sandbox.window = sandbox;
  sandbox.document = fakeDom();
  let captured = null;
  sandbox.Desk = Object.assign(loadUtil(), {
    widget: (def) => { captured = def; },
    icon: () => '',
    iconEl: () => ({}),
    roster: { picker: () => ({}), members: async () => [], onChange: () => noop },
    api: {},
    sound: { play: noop },
    widgets: { get: () => null },
  });
  vm.createContext(sandbox);
  for (const f of scripts) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', f), 'utf8'), sandbox, { filename: f });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'widgets', `${name}.js`), 'utf8'), sandbox, { filename: `${name}.js` });
  return captured;
}

/**
 * Just enough DOM to hold children and text.
 *
 * Only what the helpers under test actually touch — but children and
 * textContent are real, because the bug this exists to catch was the DOM
 * turning a null child into the word "null".
 */
function fakeDom() {
  const noop = () => {};
  const text = (data) => ({ nodeType: 3, data, get textContent() { return this.data; } });

  const element = (tag) => ({
    tagName: tag, nodeType: 1,
    style: { setProperty: noop }, dataset: {}, attributes: {}, childNodes: [],
    className: '', innerHTML: '', value: '',
    // Every real input has these; the stub needs them or keepFocus has
    // nothing to restore and the test proves less than it looks like it does.
    selectionStart: 0, selectionEnd: 0,
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; },
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
    setAttribute(k, v) { this.attributes[k] = v; },
    addEventListener: noop,
    append(...kids) { for (const k of kids) this.childNodes.push(k); },
    get firstChild() { return this.childNodes[0] || null; },
    removeChild(k) { this.childNodes = this.childNodes.filter((c) => c !== k); },
    get textContent() { return this.childNodes.map((c) => c.textContent).join(''); },
    set textContent(v) { this.childNodes = v === '' ? [] : [text(String(v))]; },
  });

  const doc = {
    createElement: element,
    createTextNode: text,
    body: element('body'),
    addEventListener: noop,
    activeElement: null,
  };
  // Focus, just enough of it: keepFocus reads activeElement, calls focus(),
  // and asks whether a node is inside a root.
  const withFocus = (node) => {
    node.focus = () => { doc.activeElement = node; };
    node.contains = function contains(other) {
      if (this === other) return true;
      return this.childNodes.some((c) => c.nodeType === 1 && contains.call(c, other));
    };
    node.querySelectorAll = function all(sel) {
      const want = String(sel).split(',').map((s) => s.trim().toUpperCase());
      const out = [];
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType !== 1) continue;
          if (want.includes(c.tagName.toUpperCase())) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    };
    return node;
  };
  const plain = doc.createElement;
  doc.createElement = (tag) => withFocus(plain(tag));
  withFocus(doc.body);
  return doc;
}

/** Runs public/js/util.js with a stub browser, and hands back its helpers. */
/** local-api.js loaded on its own, with an in-memory stand-in for localStorage. */
function loadLocalApi() {
  const sandbox = { console, Date, Math, JSON, Promise };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'local-api.js'), 'utf8'), sandbox, { filename: 'local-api.js' });
  return sandbox.Desk.localApi;
}

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    key: (i) => [...m.keys()][i] || null,
    get length() { return m.size; },
    _map: m,
  };
}

function loadUtil() {
  const sandbox = { console, setTimeout, clearTimeout, document: fakeDom() };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'util.js'), 'utf8'), sandbox, { filename: 'util.js' });
  // The helpers build nodes in the sandbox's DOM, so tests need that one
  // rather than anything in Node's own scope.
  sandbox.Desk._doc = sandbox.document;
  return sandbox.Desk;
}

/**
 * The real registry with every widget file loaded into it.
 *
 * The catalogue is the only way anybody adds a tool, so "is every widget
 * actually in it" is worth asserting against the real list rather than a
 * hand-written one that would drift the first time somebody adds a file.
 */
function loadRegistry() {
  // Memoised on the function itself: `describe` blocks run before a `let` at
  // the bottom of this file has been initialised, and a top-level cache
  // variable would be in its temporal dead zone when they call this.
  if (loadRegistry.cache) return loadRegistry.cache;
  const noop = () => {};
  const sandbox = { console, setTimeout, clearTimeout, URL, URLSearchParams };
  sandbox.window = sandbox;
  sandbox.document = fakeDom();
  vm.createContext(sandbox);

  const run = (rel) => vm.runInContext(
    fs.readFileSync(path.join(__dirname, '..', 'public', 'js', rel), 'utf8'), sandbox, { filename: rel });

  run('util.js');
  run('registry.js');
  Object.assign(sandbox.Desk, {
    icon: () => '', iconEl: () => ({}),
    roster: { picker: () => ({}), members: async () => [], onChange: () => noop },
    api: {}, sound: { play: noop },
  });

  const dir = path.join(__dirname, '..', 'public', 'js', 'widgets');
  for (const f of fs.readdirSync(dir).sort()) run(path.join('widgets', f));

  loadRegistry.cache = sandbox.Desk;
  return loadRegistry.cache;
}

/** Runs public/js/board.js with a stub browser, and hands back its geometry. */
function loadGeometry() {
  const noop = () => {};
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => ({ unref: noop }),
    requestAnimationFrame: noop,
    CSS: { escape: (s) => s },
    navigator: {},
    document: { body: { classList: { toggle: noop, add: noop, remove: noop } }, addEventListener: noop, removeEventListener: noop, createElement: () => ({ style: {}, classList: { toggle: noop, add: noop, remove: noop }, append: noop, setAttribute: noop, addEventListener: noop }) },
  };
  sandbox.window = sandbox;
  sandbox.window.addEventListener = noop;
  sandbox.Desk = {
    debounce: (fn) => Object.assign(() => {}, { flush: noop, cancel: noop }),
    el: () => ({ style: {}, classList: { toggle: noop }, append: noop, querySelector: () => null }),
    icon: () => '',
    clamp: (n, lo, hi) => Math.min(hi, Math.max(lo, n)),
    toast: noop,
    clear: (n) => n,
    ask: async () => false,
    widgets: { get: () => null },
    api: {},
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'board.js'), 'utf8'), sandbox, { filename: 'board.js' });
  return sandbox.Desk.board._geom;
}

// ===================================================================
describe('the economics graphs', () => {
  const econ = loadWidget('econgraphs');
  const M = econ._math;
  const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg || 'expected'} ${a} to be within ${tol} of ${b}`);
  const model = (k) => econ._models.find((m) => m.key === k);

  it('covers every graph the CED appendix lists', () => {
    const keys = econ._models.map((m) => m.key);
    for (const k of ['ppc', 'utility', 'sd', 'trade', 'production', 'costs', 'lrcosts', 'perfcomp', 'monopoly', 'natural', 'game', 'labor', 'firmfactor', 'monopsony', 'externality', 'lorenz']) {
      assert(keys.includes(k), `missing the ${k} graph`);
    }
    equal(new Set(keys).size, keys.length, 'every graph has its own key');
  });

  describe('supply and demand', () => {
    const mk = (o) => M.marketCalc(Object.assign({ d: 0, s: 0, mode: 'free', lvl: 3, amt: 2 }, o));
    it('starts at P = 5, Q = 50', () => { const m = mk({}); equal(m.Pe, 5); equal(m.Qe, 50); });
    it('an increase in demand raises both price and quantity', () => {
      const m = mk({ d: 20 }); equal(m.Qe, 60); equal(m.Pe, 6);
    });
    it('equal increases in both leave the price alone', () => { equal(mk({ d: 20, s: 20 }).Pe, 5); });
    it('a ceiling below equilibrium makes a shortage', () => {
      const m = mk({ mode: 'ceil', lvl: 3 });
      equal(m.qsAt(3), 30); equal(m.qdAt(3), 70); equal(m.shortage, 40); equal(m.Q, 30);
    });
    it('a ceiling above equilibrium does nothing', () => { assert(!mk({ mode: 'ceil', lvl: 7 }).binding); });
    it('a floor above equilibrium makes a surplus', () => {
      const m = mk({ mode: 'floor', lvl: 7 }); equal(m.surplus, 40); equal(m.Q, 30);
    });
    it('a tax opens a wedge and loses deadweight', () => {
      const m = mk({ mode: 'tax', amt: 2 });
      near(m.Q, 40, 1e-9); near(m.Pb - m.Ps, 2, 1e-9); near(m.gov, 80, 1e-6); near(m.DWL, 10, 0.01);
    });
    it('surplus, revenue and deadweight loss add back up to the free-market total', () => {
      const free = mk({}); const t = mk({ mode: 'tax', amt: 3 });
      near(t.CS + t.PS + t.gov + t.DWL, free.CS + free.PS, 0.05);
    });
    it('a subsidy raises quantity and costs the government', () => {
      const m = mk({ mode: 'sub', amt: 2 }); near(m.Q, 60, 1e-9); assert(m.gov < 0, 'the government pays');
    });
  });

  describe('costs', () => {
    const C = M.costFns(30, 1);
    it('MC meets AVC at its minimum', () => { near(C.MC(7.5), C.AVC(7.5), 1e-9); near(C.AVC(7.5), C.minAVC, 1e-9); });
    it('MC meets ATC at its minimum', () => { near(C.MC(C.qMinATC), C.ATC(C.qMinATC), 0.01); });
    it('ATC = AVC + AFC and TC = TFC + TVC', () => { near(C.ATC(6), C.AVC(6) + C.AFC(6), 1e-9); near(C.TC(6), 30 + C.TVC(6), 1e-9); });
    it('a firm supplies along MC above the shutdown point only', () => {
      equal(C.supplyQ(C.minAVC - 0.1), 0);
      near(C.supplyQ(C.minAVC), 7.5, 1e-6);
      near(C.MC(C.supplyQ(9)), 9, 1e-6);
    });
  });

  describe('perfect competition', () => {
    const base = { shift: 0, n: 20, fc: 30 };
    it('starts in long-run equilibrium with zero profit', () => {
      const e = M.pcEq(base); near(e.profit, 0, 0.05); near(e.P, e.C.minATC, 0.01);
    });
    it('more demand brings profit, and entry takes it away again', () => {
      const p = Object.assign({}, base, { shift: 30 });
      assert(M.pcEq(p).profit > 0, 'profit after demand rises');
      const n = M.pcLongRunN(p);
      assert(n > 20, 'firms enter');
      near(M.pcEq(p, n).profit, 0, 0.05);
      near(M.pcEq(p, n).P, M.pcEq(p, n).C.minATC, 0.02);
    });
    it('less demand brings losses, and exit takes them away', () => {
      const p = Object.assign({}, base, { shift: -25 });
      assert(M.pcEq(p).profit < 0, 'loss after demand falls');
      assert(M.pcLongRunN(p) < 20, 'firms leave');
    });
  });

  describe('monopoly', () => {
    const p = { kind: 'mono', pd: 'none', mc0: 2, fc: 20, s: 0 };
    it('produces where MR = MC and prices off the demand curve', () => {
      const m = M.monoCalc(p); near(m.qm, 14.4, 1e-9); near(m.pm, 12.8, 1e-9); near(m.MR(m.qm), m.MC(m.qm), 1e-9);
    });
    it('restricts output below the competitive level, with deadweight loss', () => {
      const m = M.monoCalc(p); assert(m.qm < m.qc, 'less than competition'); assert(m.dwl > 0, 'deadweight loss');
    });
    it('perfect price discrimination removes the deadweight loss', () => {
      const m = M.monoCalc(Object.assign({}, p, { pd: 'perfect' })); equal(m.dwl, 0); near(m.q, m.qc, 1e-9);
    });
    it('long-run entry leaves a monopolistic competitor with zero profit', () => {
      const q = Object.assign({}, p, { kind: 'mc' }); q.s = M.monoZeroProfitShift(q);
      near(M.monoCalc(q).profit, 0, 0.01);
      assert(M.monoCalc(q).qm < M.monoCalc(q).qMinATC, 'excess capacity');
    });
  });

  describe('natural monopoly', () => {
    const p = { c: 3, F: 60 };
    it('has three outputs in the right order', () => {
      const m = M.naturalCalc(Object.assign({ reg: 'none' }, p)); assert(m.qU < m.qF && m.qF < m.qS, `${m.qU} ${m.qF} ${m.qS}`);
    });
    it('fair-return pricing breaks even; marginal-cost pricing loses the fixed cost', () => {
      near(M.naturalCalc(Object.assign({ reg: 'fair' }, p)).profit, 0, 1e-6);
      near(M.naturalCalc(Object.assign({ reg: 'optimal' }, p)).profit, -60, 1e-6);
    });
  });

  describe('game theory', () => {
    it('finds the dominant strategies and the dilemma', () => {
      const g = M.analyseGame([5, 5, 15, 2, 2, 15, 10, 10]);
      equal(g.domRow, 0); equal(g.domCol, 0); equal(g.nash.length, 1); equal(g.nash[0].join(), '0,0'); assert(g.dilemma, 'prisoner’s dilemma');
    });
    it('finds two equilibria in a coordination game', () => {
      equal(M.analyseGame([5, 5, 0, 0, 0, 0, 3, 3]).nash.length, 2);
    });
    it('finds no pure equilibrium in matching pennies', () => {
      equal(M.analyseGame([1, -1, -1, 1, -1, 1, 1, -1]).nash.length, 0);
    });
  });

  describe('the MU-per-dollar rule', () => {
    it('spends all the income and equalizes MU/P', () => {
      const g = M.greedyBuy(24, 2, 4, [20, 16, 12, 8, 5, 3, 1], [36, 28, 20, 16, 8, 4, 2]);
      equal(g.nx, 4); equal(g.ny, 4); near(g.left, 0, 1e-9);
    });
    it('buys less X when X gets dearer', () => {
      const g = M.greedyBuy(24, 4, 4, [20, 16, 12, 8, 5, 3, 1], [36, 28, 20, 16, 8, 4, 2]);
      assert(g.nx < 4, 'fewer X');
    });
  });

  describe('trade and comparative advantage', () => {
    it('imports when the world price is below the domestic price', () => {
      const t = M.tradeCalc({ pw: 3, tariff: 0 }); equal(t.trade, 40); assert(t.cs > t.cs0 && t.ps < t.ps0, 'consumers gain, producers lose');
    });
    it('a tariff earns revenue and loses deadweight', () => {
      const t = M.tradeCalc({ pw: 3, tariff: 1 }); equal(t.pt, 4); near(t.rev, 20, 1e-9); near(t.dwl, 10, 1e-9);
    });
    it('the country with the lower opportunity cost has the comparative advantage', () => {
      const m = M.compCalc({ ax: 40, ay: 40, bx: 10, by: 20, tot: 1.5, q: 4 });
      equal(m.exporter, 'A'); assert(m.inRange, 'terms of trade in range'); equal(m.A.x + m.B.x, 40);
    });
  });

  describe('factor markets and externalities', () => {
    it('a monopsony hires fewer workers at a lower wage than a competitive market', () => {
      const m = M.monopsonyCalc({ wmin: 0 }); assert(m.Lm < m.Lc && m.Wm < m.Wc, 'fewer and lower');
    });
    it('a minimum wage between the two can raise employment, a high one cuts it', () => {
      const lo = M.monopsonyCalc({ wmin: 9 }); assert(lo.L > lo.Lm, 'employment rises');
      const hi = M.monopsonyCalc({ wmin: 13 }); assert(hi.L < hi.Lm, 'employment falls'); assert(hi.unemployed > 0, 'unemployment');
    });
    it('a firm in a competitive factor market hires where MRP = W', () => {
      const m = M.factorCalc({ pi: 1.2, s: 0 }); near(m.MRP(m.lf), m.We, 1e-9);
    });
    it('externalities: negative ones overproduce, positive ones underproduce', () => {
      const f = (kind, e) => M.extCalc({ kind, e: e == null ? 2 : e, policy: false });
      assert(f('negprod').Qm > f('negprod').Qs, 'negative production');
      assert(f('negcons').Qm > f('negcons').Qs, 'negative consumption');
      assert(f('posprod').Qm < f('posprod').Qs, 'positive production');
      assert(f('poscons').Qm < f('poscons').Qs, 'positive consumption');
    });
    it('a tax equal to the externality removes the deadweight loss', () => {
      const m = M.extCalc({ kind: 'negprod', e: 2, policy: true }); near(m.dwl, 0, 1e-6);
    });
    it('a monopolist with an external cost can still produce too little', () => {
      const m = M.extCalc({ kind: 'mono', e: 2, policy: false }); assert(m.Qm < m.Qs, 'below the social optimum');
    });
  });

  describe('drawing', () => {
    const K = { chart: (o) => M.makeChart(Object.assign({ labels: true, numbers: false }, o)) };
    const bad = /NaN|undefined|Infinity|null/;
    const check = (m, p, what) => {
      M.sanitize(m, p);
      const out = m.draw(p, K);
      assert(out.charts.length >= 1, `${m.key} (${what}) drew nothing`);
      for (const c of out.charts) assert(!bad.test(c.svg('x')), `${m.key} (${what}) put NaN or undefined in the picture`);
      for (const f of out.facts) assert(!bad.test(`${f.k} ${f.v}`), `${m.key} (${what}) has a bad fact: ${f.k} = ${f.v}`);
      assert(!bad.test(out.say || ''), `${m.key} (${what}) has bad text`);
    };
    for (const m of econ._models.filter((x) => x.draw)) {
      it(`${m.name}: default, every class question, and both extremes of every slider`, () => {
        check(m, M.fresh(m.defaults), 'default');
        for (const numbers of [false, true]) {
          K.chart = (o) => M.makeChart(Object.assign({ labels: !numbers, numbers }, o));
          check(m, M.fresh(m.defaults), `numbers=${numbers}`);
        }
        for (const sc of m.scenarios) {
          const p = Object.assign(M.fresh(m.defaults), M.fresh(sc.setup || {}));
          Object.assign(p, M.fresh(typeof sc.set === 'function' ? sc.set(p) : sc.set));
          check(m, p, `scenario "${sc.name}"`);
        }
        for (const spec of m.controls.filter((c) => !c.type && !c.head)) {
          for (const v of [spec.min, spec.max]) {
            const p = M.fresh(m.defaults); p[spec.k] = v;
            check(m, p, `${spec.k} = ${v}`);
          }
        }
        for (const spec of m.controls.filter((c) => c.type === 'seg')) {
          for (const [v] of spec.opts) { const p = M.fresh(m.defaults); p[spec.k] = v; check(m, p, `${spec.k} = ${v}`); }
        }
      });
    }
  });
});

// ===================================================================
store.flushSync();
fs.rmSync(TMP, { recursive: true, force: true });
// ===================================================================
describe('tools by role', () => {
  const tools = require('../server/tools');
  const policy = require('../server/policy');
  const Desk = loadRegistry();

  it('the server reads the same tools the catalogue offers', () => {
    const widgets = tools.TOOLS.filter((t) => !t.feature);
    equal(widgets.map((t) => t.type).sort(), Desk.widgets.all().map((d) => d.type).filter((t) => !t.startsWith('test-')).sort());
    for (const t of widgets) equal(t.students, Desk.widgets.get(t.type).students === true, `${t.type} agrees on students`);
  });

  it('groups tools under the catalogue’s own drawer names', () => {
    for (const c of Desk.widgets.CATEGORIES) equal(tools.GROUPS[c.key], c.name, c.key);
  });

  // Deliberately a written-out list. A new widget is off for students until
  // somebody decides otherwise (and asks Desmond), which means editing this.
  it('students get exactly these tools by default', () => {
    equal(tools.TOOLS.filter((t) => t.students).map((t) => t.type).sort(), [
      'alarms', 'atlas', 'bible', 'breathing', 'calculator', 'calendar', 'clock', 'colours', 'companions',
      'companions-andrews', 'companions-barnes', 'companions-bunyan', 'companions-clarke', 'companions-egw', 'companions-henry',
      'companions-murray', 'companions-smith', 'companions-spurgeon', 'companions-waggoner', 'companions-wesley', 'convert', 'countdown', 'econgraphs',
      'emoji', 'flashcards', 'helpdesk', 'links', 'memoryverse', 'message', 'music', 'noise', 'notes', 'picture', 'qr', 'random',
      'scoreboard', 'slides', 'soundboard', 'stopwatch', 'timer', 'video', 'weather', 'whiteboard', 'wordcount',
    ]);
  });

  it('and never these, unless the school turns them on', () => {
    const mine = policy.resolve('student', null, { behaviour: true });
    for (const t of ['behaviour', 'passage', 'randomiser', 'groups', 'seating', 'jobs']) assert(!mine.has(t), t);
    assert(mine.has('timer'), 'but the timer, yes');
  });

  it('a widget that says nothing is off for students', () => {
    Desk.widget({ type: 'test-unmarked', name: 'Unmarked' });
    equal(Desk.widgets.get('test-unmarked').students, false);
  });

  it('staff get everything their permissions allow', () => {
    const teacher = policy.resolve('teacher', null, { behaviour: true });
    equal(teacher.size, tools.TOOLS.length);
    assert(!policy.resolve('teacher', null, { behaviour: false }).has('behaviour'), 'behaviour still needs desk:behaviour');
  });

  it('follows the school where it has decided', () => {
    const got = policy.resolve('student', { seating: true, timer: false });
    assert(got.has('seating') && !got.has('timer'), 'seating on, timer off');
    assert(got.has('clock') && !got.has('groups'), 'the rest stay on their defaults');
    assert(!policy.resolve('student', { behaviour: true }, { behaviour: false }).has('behaviour'),
      'a school cannot give behaviour notes to a role without desk:behaviour');
  });

  it('the class-list routes cover every tool that reads a class list', () => {
    for (const t of ['randomiser', 'groups', 'seating', 'jobs', 'behaviour', 'passage']) assert(tools.ROSTER_TOOLS.includes(t), t);
    assert(!tools.ROSTER_TOOLS.includes('timer'), 'and nothing else');
  });

  it('the catalogue and board leave out what the school has not allowed', () => {
    const me = { can: { behaviour: true }, tools: ['timer', 'clock'] };
    equal(Desk.widgets.available(me).map((d) => d.type).sort(), ['clock', 'timer']);
    assert(Desk.widgets.available({ can: {} }).length > 2, 'a visitor, with no list, is not narrowed');
  });

  const pupil = { uid: 'u-pupil-tools', email: 'pupil@school.test', tenantId: 't1' };
  const forPupil = policy.resolve('student', null);

  it('a student’s first desk holds only tools they get', () => {
    const b = board.boardFor(pupil, forPupil);
    assert(b.items.length > 0, 'not empty');
    assert(b.items.every((i) => forPupil.has(i.type)), b.items.map((i) => i.type).join());
  });

  it('a card the person cannot see survives their saves, unseen, and cannot be added', () => {
    const t = { uid: 'u-tools-teacher', email: 't@school.test', tenantId: 't1' };
    let b = board.boardFor(t);
    board.saveBoard(t, { rev: b.rev, items: [
      { id: 's1', type: 'seating', x: 0, y: 0, w: 6, h: 6, state: { keep: 1 } },
      { id: 'k1', type: 'clock', x: 6, y: 0, w: 4, h: 4 },
    ] });
    const noSeating = new Set(['clock', 'timer']);
    b = board.boardFor(t, noSeating);
    const seen = board.visibleTo(b, noSeating);
    equal(seen.items.map((i) => i.type), ['clock'], 'seating is not sent');
    board.saveBoard(t, { rev: b.rev, items: [...seen.items, { id: 'g1', type: 'groups', x: 0, y: 8, w: 4, h: 4 }] }, noSeating);
    const after = board.boardFor(t);
    equal(after.items.map((i) => i.type).sort(), ['clock', 'seating'], 'seating kept, groups refused');
    equal(after.items.find((i) => i.id === 's1').state.keep, 1, 'with its state');
  });
});

report();
