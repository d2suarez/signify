// Teacher's Desk — word study and word search (server/words.js,
// public/js/bible-words.js) on the Berean Standard Bible tables and
// STEPBible's lexicons in server/bible-words/. No server or network needed.
//
//   node test/words.js

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const W = require('../server/words');
const C = require('../public/js/bible-words');
const B = require('../public/js/bible-books');

let passed = 0;
let failed = 0;
function check(name, fn) {
  try { fn(); passed += 1; console.log(`  pass  ${name}`); } catch (e) { failed += 1; console.log(`  FAIL  ${name}\n        ${e && e.stack ? e.stack.split('\n').slice(0, 3).join('\n        ') : e}`); }
}
const keys = (r) => r.groups.map((g) => g.key);
const DIR = path.join(__dirname, '..', 'server', 'bible-words');

console.log('word study and word search');

check('the data covers the whole Bible: 66 books, every verse id one the widget could send', () => {
  const lines = fs.readFileSync(path.join(DIR, 'text.txt'), 'utf8').split('\n').filter((l) => l && l[0] !== '#');
  assert(lines.length > 31000, `${lines.length} verses`);
  const books = new Set();
  for (const l of lines) {
    const id = l.split('\t')[0];
    assert(B.fromId(id), id);
    books.add(id.split('.')[0]);
  }
  assert.strictEqual(books.size, 66);
  assert.strictEqual(fs.readdirSync(path.join(DIR, 'orig')).length, 66);
});

check('every file says where it came from and under what licence', () => {
  assert(/Berean Standard Bible.*public domain/.test(fs.readFileSync(path.join(DIR, 'text.txt'), 'utf8').split('\n')[0]));
  assert(/STEPBible.*Tyndale House.*CC BY 4\.0.*stepbible\.github\.io/i.test(fs.readFileSync(path.join(DIR, 'lexicon.txt'), 'utf8').split('\n')[0]));
  assert(/Berean Standard Bible.*public domain/.test(fs.readFileSync(path.join(DIR, 'orig', 'JHN.txt'), 'utf8').split('\n')[0]));
  assert(/public domain/.test(W.CREDIT.words.text) && /CC BY 4\.0/.test(W.CREDIT.lexicon.text));
  assert.strictEqual(W.CREDIT.lexicon.url, 'https://stepbible.github.io/STEPBible-Data');
});

check('lexicon entries: lemma, transliteration, gloss, meaning and how often', () => {
  const e = W.entry('G25');
  assert.strictEqual(e.lemma, 'ἀγαπάω');
  assert.strictEqual(e.translit, 'agapaō');
  assert.strictEqual(e.gloss, 'to love');
  assert(e.def.length > 5 && e.def.length < 260, e.def);
  assert(e.count > 100 && e.verses > 100 && e.count >= e.verses, `${e.count}/${e.verses}`);
  assert.strictEqual(e.lang, 'grc');
  const h = W.entry('H157');
  assert.strictEqual(h.lemma, 'אָהֵב');
  assert.strictEqual(h.translit, 'ahav');
  assert.strictEqual(h.lang, 'hbo');
  assert.strictEqual(W.entry('H1254').gloss, 'to create', 'an entry STEP splits (H1254A) is still found');
  assert.strictEqual(W.entry('G99999'), null);
});

check('a verse comes back in BSB order with forms, transliterations and parsings', () => {
  const v = W.verse('JHN.3.16');
  assert.strictEqual(v.label, 'John 3:16');
  const loved = v.words.find((w) => w.e === 'loved');
  assert.strictEqual(loved.s, 'G25');
  assert.strictEqual(loved.f, 'ἠγάπησεν');
  assert.strictEqual(loved.t, 'ēgapēsen');
  assert(/Aorist/.test(loved.p), loved.p);
  assert.strictEqual(v.lex.G25.lemma, 'ἀγαπάω');
  assert(v.words.some((w) => !w.e && w.s === 'G3588'), 'a word translated with its neighbour keeps its place');
  assert.strictEqual(W.verse('GEN.1.1').words[0].s, 'H7225');
});

check('only a single verse can be asked for', () => {
  for (const bad of ['JHN.3', 'JHN.3.16-JHN.3.18', 'JHN.3.16-JHN.4.1', 'nope', '', '../../etc/passwd', 'XYZ.1.1']) assert.strictEqual(W.verse(bad), null, bad);
  const past = W.verse('JHN.3.99');
  assert.deepStrictEqual(past.words, []);
});

check('"love" is grouped by the word behind it: agapaō, agapē, phileō, ʾāhab, ʾahăbâ, ḥesed', () => {
  const r = W.search({ q: 'love' });
  assert.strictEqual(r.kind, 'english');
  for (const k of ['G25', 'G26', 'G5368', 'H157', 'H160', 'H2617']) assert(keys(r).includes(k), `${k} in ${keys(r).slice(0, 12)}`);
  const g = r.groups.find((x) => x.key === 'G25');
  assert(g.verses > 80, `${g.verses}`);
  assert.strictEqual(g.words[0].gloss, 'to love');
  for (let i = 1; i < r.groups.length; i++) {
    const [a, b] = [r.groups[i - 1], r.groups[i]];
    if (a.key && b.key) assert(a.verses >= b.verses, 'biggest group first');
    if (!a.key) assert(!b.key, 'English with no word behind it comes last');
  }
  assert(r.total >= Math.max(...r.groups.map((x) => x.verses)));
  assert.strictEqual(r.hits.key, r.groups[0].key, 'the biggest group’s first page comes with it');
});

check('"word" and "spirit": dabar, logos, rhema; ruach and pneuma', () => {
  const w = W.search({ q: 'word' });
  for (const k of ['H1697', 'G3056', 'G4487']) assert(keys(w).includes(k), k);
  const s = W.search({ q: 'spirit' });
  assert.deepStrictEqual(keys(s).slice(0, 2).sort(), ['G4151', 'H7307']);
});

check('forms: love finds loves, loved, loving; "This word only" does not', () => {
  const re = W.pattern(['love'], false);
  for (const w of ['love', 'loves', 'loved', 'loving', 'lover', 'Love']) { re.lastIndex = 0; assert(re.test(w), w); }
  for (const w of ['glove', 'lovely', 'beloved']) { re.lastIndex = 0; assert(!re.test(w), w); }
  const ex = W.pattern(['love'], true);
  ex.lastIndex = 0;
  assert(!ex.test('loved'));
  const sin = W.pattern(['sin'], false);
  for (const w of ['sins', 'sinned', 'sinning']) { sin.lastIndex = 0; assert(sin.test(w), w); }
  assert(W.search({ q: 'love', exact: true }).total < W.search({ q: 'love' }).total);
});

check('a phrase groups by every word it spans', () => {
  const r = W.search({ q: 'living water' });
  assert(keys(r).includes('G2198+G5204'), keys(r).join());
  assert(r.groups.find((g) => g.key === 'G2198+G5204').words.length === 2);
  assert(r.hits.items.every((h) => h.marks.length >= 1));
});

check('a Strong’s number or a Hebrew or Greek word searches that word directly', () => {
  for (const q of ['G26', 'g0026', 'G 26', 'ἀγάπη', 'αγαπη']) {
    const r = W.search({ q });
    assert.deepStrictEqual(keys(r), ['G26'], q);
    assert.strictEqual(r.groups[0].verses, W.entry('G26').verses, q);
  }
  assert.deepStrictEqual(keys(W.search({ q: 'H157' })), ['H157']);
  assert(keys(W.search({ q: 'אהב' })).includes('H157'));
  assert.deepStrictEqual(W.search({ q: 'agape' }).also.map((e) => e.s), ['G26'], 'a transliteration is offered');
});

check('filters: testament, one book', () => {
  const all = W.search({ q: 'love' });
  const nt = W.search({ q: 'love', scope: 'NT' });
  const ot = W.search({ q: 'love', scope: 'OT' });
  assert(!keys(nt).some((k) => k.startsWith('H')), 'no Hebrew in the NT');
  assert(!keys(ot).some((k) => k.startsWith('G')), 'no Greek in the OT');
  assert.strictEqual(nt.total + ot.total, all.total);
  const jhn = W.search({ q: 'love', scope: 'JHN', group: 'G5368' });
  assert.strictEqual(jhn.scope.label, 'John');
  assert(jhn.hits.items.length > 0 && jhn.hits.items.every((h) => h.label.startsWith('John ')));
  assert.strictEqual(W.search({ q: 'love', scope: 'nonsense' }).scope.key, 'all');
});

check('results come a page at a time, each a reference and a short marked snippet', () => {
  const r1 = W.search({ q: 'word', group: 'H1697', page: 1 });
  const r2 = W.search({ q: 'word', group: 'H1697', page: 2 });
  assert.strictEqual(r1.hits.items.length, W.PAGE);
  assert(r1.hits.pages > 2);
  assert.notStrictEqual(r1.hits.items[0].id, r2.hits.items[0].id);
  for (const h of [...r1.hits.items, ...r2.hits.items]) {
    assert(B.parse(h.label).refs.length === 1, h.label);
    assert(h.text.length <= 160, `${h.text.length}`);
    for (const [a, b] of h.marks) assert(/word/i.test(h.text.slice(a, b)), `${h.label}: ${h.text.slice(a, b)}`);
  }
  assert.strictEqual(W.search({ q: 'word', group: 'H1697', page: 999 }).hits.page, r1.hits.pages, 'past the end is the last page');
  assert.strictEqual(W.search({ q: 'word', group: 'G0' }).hits, null);
});

check('snippets cut around the first mark and move the marks with it', () => {
  const text = `${'a '.repeat(150)}target ${'b '.repeat(150)}`;
  const at = text.indexOf('target');
  const s = W.snippet(text, [[at, at + 6]]);
  assert(s.text.length <= 152);
  assert.strictEqual(s.text.slice(s.marks[0][0], s.marks[0][1]), 'target');
  assert(s.text.startsWith('…') && s.text.endsWith('…'));
  assert.deepStrictEqual(W.snippet('short one', [[0, 5]]), { text: 'short one', marks: [[0, 5]] });
});

check('nothing it cannot read', () => {
  for (const q of ['', '   ', '123', '!!!']) assert.strictEqual(W.search({ q }), null, q);
});

// ---------- lining up a tapped word (browser side) ----------
const verse = W.verse('JHN.21.15').words;

check('stems meet across translations: loved/loveth/loving, thee/you, saith/said', () => {
  assert.strictEqual(C.stem('loved'), C.stem('love'));
  assert.strictEqual(C.stem('loveth'), C.stem('love'));
  assert.strictEqual(C.stem('Loving,'), C.stem('love'));
  assert.strictEqual(C.stem('thee'), C.stem('you'));
  assert.strictEqual(C.stem('saith'), C.stem('said'));
  assert.strictEqual(C.stem('sinned'), C.stem('sin'));
  assert.strictEqual(C.stem('God’s'), C.stem('God'));
});

check('a tapped word with one Greek word behind it is sure', () => {
  const v = W.verse('JHN.3.16').words;
  const m = C.match('loved', 4, 25, v);
  assert.strictEqual(v[m.sure].s, 'G25');
  const w = C.match('world', 7, 25, v);
  assert.strictEqual(v[w.sure].s, 'G2889');
});

check('"love" twice in John 21:15, from two Greek words, is not guessed: both offered, nearest first', () => {
  const m = C.match('love', 30, 36, verse);
  assert.strictEqual(m.sure, null);
  const offered = m.options.map((i) => verse[i].s);
  assert(offered.includes('G25') && offered.includes('G5368'), offered.join());
  assert.strictEqual(verse[m.options[0]].s, 'G5368', 'Peter’s “I love You” comes late in the verse');
  const early = C.match('love', 18, 36, verse);
  assert.strictEqual(verse[early.options[0]].s, 'G25');
});

check('a word the BSB does not have gives no guess (then every word is listed)', () => {
  const m = C.match('zebra', 1, 10, verse);
  assert.deepStrictEqual(m, { sure: null, options: [] });
});

check('Blue Letter Bible lexicon links, how often, and marked snippet runs', () => {
  assert.strictEqual(C.blbLexicon('G25'), 'https://www.blueletterbible.org/lexicon/g25/kjv/tr/0-1/');
  assert.strictEqual(C.blbLexicon('H157'), 'https://www.blueletterbible.org/lexicon/h157/kjv/wlc/0-1/');
  assert.strictEqual(C.howOften({ count: 3, verses: 2 }), '3 times in 2 verses');
  assert.strictEqual(C.howOften({ count: 1, verses: 1 }), '1 time');
  assert.deepStrictEqual(C.runs('God so loved the world', [[7, 12]]), [['God so ', false], ['loved', true], [' the world', false]]);
  assert.deepStrictEqual(C.runs('abc', [[1, 9]]), [['abc', false]], 'a mark past the end is dropped');
});

check('the routes sit behind the Bible tool, as the cross references do', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  for (const r of ['/api/bible/words/verse', '/api/bible/words/search']) {
    const re = new RegExp(`app\\.get\\('${r.replace(/\//g, '\\/')}', wrap\\(async \\(req, res\\) => \\{\\n\\s+if \\(!auth\\.requireTool\\(req, res, 'bible'\\)\\) return;`);
    assert(re.test(src), r);
  }
});

check('the widget scripts load it, and nothing of the ESV or API.Bible goes to it', () => {
  for (const f of ['index.html', 'embed.html']) {
    const html = fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    assert(/<script src="\/js\/bible-words\.js\?v=\d+"><\/script>/.test(html), f);
    assert(/<link rel="stylesheet" href="\/css\/bible-words\.css\?v=\d+">/.test(html), f);
  }
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'bible-words.js'), 'utf8');
  const calls = js.match(/Desk\.api\.\w+\([^)]*\)/g) || [];
  assert(calls.length >= 2);
  for (const c of calls) assert(!/textContent|innerText|tapped/.test(c), `sends only ids and the search box: ${c}`);
});

console.log(failed ? `✗ ${failed} of ${passed + failed} word checks failed` : `✓ ${passed}/${passed} word checks passed`);
if (failed) process.exitCode = 1;
