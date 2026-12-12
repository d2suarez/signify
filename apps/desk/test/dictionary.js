// Tests for the Bible dictionary: Easton's (1897) entries, the server's
// lookup and search, and the widget's marking of names in a passage.
// Its own file so the Bible widget's other work can change test/run.js freely.

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { describe, it, assert, equal, report } = require('./harness');
const B = require('../public/js/bible-books');
const dictionary = require('../server/dictionary');
const D = require('../public/js/bible-dict');

const root = path.join(__dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(root, 'server', 'bible-dict.json'), 'utf8'));
const byId = new Map(data.entries.map((e) => [e.id, e]));

// The generated word lists, read the way the page reads them.
const words = (() => {
  const box = {};
  vm.createContext(box);
  vm.runInContext(`${fs.readFileSync(path.join(root, 'public', 'js', 'bible-dict-words.js'), 'utf8')}
    this.out = { names: BIBLE_DICT_NAMES, terms: BIBLE_DICT_TERMS, places: BIBLE_DICT_PLACES };`, box);
  return box.out;
})();
D.use(words);

describe('the dictionary data (Easton’s, 1897)', () => {
  it('is Easton’s public-domain text, and says so', () => {
    assert(/Easton/.test(data.source) && /1897/.test(data.source) && /Public domain/i.test(data.source), data.source);
    assert(data.entries.length > 3900, `${data.entries.length} entries`);
    assert(/1897/.test(dictionary.CREDIT) && /dated/.test(dictionary.CREDIT));
  });

  it('every reference opens in the widget, and every pointer is to a real entry', () => {
    let refs = 0;
    for (const e of data.entries) {
      for (const p of e.p) {
        for (const m of p.matchAll(/\{([^|}]+)\|[^}]*\}/g)) { refs += 1; assert(B.fromId(m[1]), `${e.id}: ${m[1]}`); }
        for (const m of p.matchAll(/\[\[([^|\]]+)\|/g)) assert(byId.has(m[1]), `${e.id} points to ${m[1]}`);
      }
      for (const a of e.also || []) assert(byId.has(a), `${e.id} also ${a}`);
    }
    assert(refs > 20000, `${refs} references`);
  });

  it('reads references again from Easton’s words, carrying the book and chapter on', () => {
    const aaron = byId.get('aaron').p[0];
    assert(aaron.includes('{EXO.6.20|Ex. 6:20}'));
    assert(aaron.includes('{EXO.2.1|2:1},{EXO.2.4|4}'), 'a bare "(2:1, 4" is still Exodus');
    assert(aaron.includes('{1CH.2.10|1 Chr. 2:10}'), 'a new book after a semicolon starts its own run');
    assert(aaron.includes('{EXO.4.14|Ex. 4:14},{EXO.4.27-EXO.4.30|27-30}'));
    const a = byId.get('a').p[0];
    assert(a.includes('{REV.1.8|Rev. 1:8},{REV.1.11|11}'), 'the module tagged this "11" as Gen 1:11');
    assert(!/GEN\.1\.11/.test(a));
    assert(byId.get('zephaniah').p.join(' ').includes('{ZEP.1.1-ZEP.1.6|1:1-6}'), 'a book’s own entry quotes it bare');
    assert(byId.get('agony').p[0].includes('{LUK.22.44|22:44}'), '"Luke (22:44)"');
  });

  it('every word the widget marks opens an entry that exists', () => {
    for (const list of [words.names, words.terms, words.places]) {
      for (const [k, id] of Object.entries(list)) assert(byId.has(id), `${k} → ${id}`);
    }
    assert(Object.keys(words.names).length > 2000);
    for (const w of ['god', 'lord', 'jesus', 'christ', 'on', 'no', 'grace', 'altar']) assert(!words.names[w], `${w} is not marked as a name`);
    for (const w of ['aaron', 'moses', 'david', 'pharaoh', 'pilate', 'bethlehem']) assert(words.names[w], `${w} is a name`);
    equal(words.places.Bethlehem, 'bethlehem');
  });
});

describe('the dictionary on the server', () => {
  it('gives an entry by id, and nothing for anything else', () => {
    const e = dictionary.entry('aaron');
    equal(e.head, 'Aaron');
    assert(e.paras.length > 3 && /Easton/.test(e.credit));
    equal(dictionary.entry('no-such-entry'), null);
    equal(dictionary.entry('../server'), null);
    equal(dictionary.entry(''), null);
    equal(dictionary.entry('x'.repeat(200)), null);
    equal(dictionary.entry('agrippa-i').also.map((a) => a.id), ['agrippa-ii']);
  });

  it('searches headwords first, then the entries’ text', () => {
    equal(dictionary.search('aaron').results[0].id, 'aaron');
    equal(dictionary.search('AARON').results[0].id, 'aaron', 'case does not matter');
    assert(dictionary.search('pontius').results.some((r) => r.id === 'pilate-pontius'));
    assert(dictionary.search('golden stream').results.some((r) => r.id === 'abana'), 'words inside an entry');
    equal(dictionary.search('a').results, [], 'one letter is not a search');
    assert(dictionary.search('the').results.length <= 20);
    const hit = dictionary.search('aaron').results[0];
    assert(!/[{}[\]]/.test(hit.snippet), 'snippets are plain text');
  });

  it('the routes are signed-in and behind the Bible tool', () => {
    const src = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
    for (const r of ['/api/bible/dict', '/api/bible/dict/search']) {
      const re = new RegExp(`app\\.get\\('${r.replace(/\//g, '\\/')}', wrap\\(async \\(req, res\\) => \\{\\n\\s+if \\(!auth\\.requireTool\\(req, res, 'bible'\\)\\) return;`);
      assert(re.test(src), r);
    }
  });
});

describe('marking names in a passage', () => {
  const para = (...texts) => ({ t: 'p', pieces: texts.map((text, i) => ({ c: 1, v: i + 1, num: true, text, places: [] })) });
  const marked = (b) => b.pieces.map((p) => p.dict.map((d) => `${p.text.slice(d.from, d.to)}=${d.id}`));

  it('marks capitalised names and listed terms, once a paragraph', () => {
    const b = para('Then Aaron and Moses went in to Pharaoh, and Aaron cast down his rod.', 'The priest wore an ephod.');
    D.find([b]);
    equal(marked(b), [['Aaron=aaron', 'Moses=moses', 'Pharaoh=pharaoh'], ['ephod=ephod']]);
  });

  it('leaves ordinary words, sentence starts and capitals alone', () => {
    const b = para('On that day the LORD spoke. No one came. Grace and peace.');
    D.find([b]);
    equal(marked(b), [[]]);
  });

  it('reads two words together, and possessives and plurals', () => {
    const b = para('They crossed the Red Sea; David’s men were Philistines? No: Christians.');
    D.find([b]);
    const got = marked(b)[0];
    assert(got.includes('Red Sea=red-sea'), got.join(' '));
    assert(got.includes('David’s=david'), got.join(' '));
    assert(got.some((x) => /^Christians=christian/.test(x)), got.join(' '));
  });

  it('a name running across two verses is cut at the verse', () => {
    const b = para('and came to the Red', 'Sea.');
    D.find([b]);
    equal(marked(b), [['Red=red-sea'], ['Sea=red-sea']]);
  });

  it('a place keeps its atlas link and carries its entry', () => {
    const b = para('Jesus was born in Bethlehem of Judea.');
    const place = { name: 'Bethlehem' };
    b.pieces[0].places = [{ from: 17, to: 26, place }];
    D.find([b]);
    assert(!b.pieces[0].dict.some((d) => d.id === 'bethlehem'), 'not marked twice');
    const runs = D.runs('Bethlehem', 17, b.pieces[0]);
    equal(runs.map((r) => [r.text, r.place && r.place.name, r.dict]), [['Bethlehem', 'Bethlehem', 'bethlehem']]);
  });

  it('cuts a word where its names are', () => {
    const piece = { text: 'Aaron’s rod', places: [], dict: [{ from: 0, to: 7, id: 'aaron' }] };
    equal(D.runs('Aaron’s', 0, piece).map((r) => [r.text, r.dict]), [['Aaron’s', 'aaron']]);
    equal(D.runs('rod', 8, piece).map((r) => [r.text, r.dict]), [['rod', null]]);
  });

  it('turns an entry’s paragraph into text, references and pointers', () => {
    equal(D.parts('See {JHN.3.16|John 3:16} and [[aaron|AARON]].'), [
      { text: 'See ' }, { ref: 'JHN.3.16', text: 'John 3:16' }, { text: ' and ' }, { entry: 'aaron', text: 'AARON' }, { text: '.' },
    ]);
  });
});

describe('the dictionary in the widget', () => {
  it('names are on in the card and big view, off in reading mode, and remembered', () => {
    const src = fs.readFileSync(path.join(root, 'public', 'js', 'widgets', 'bible.js'), 'utf8');
    assert(/if \(typeof s\.dict !== 'boolean'\) s\.dict = true;/.test(src));
    assert(/if \(typeof s\.dictFull !== 'boolean'\) s\.dictFull = false;/.test(src));
  });

  it('both pages load the word list and the dictionary before the widget', () => {
    for (const page of ['index.html', 'embed.html']) {
      const html = fs.readFileSync(path.join(root, 'public', page), 'utf8');
      const at = (s) => html.indexOf(s);
      assert(at('/js/bible-dict-words.js?v=') > 0 && at('/js/bible-dict.js?v=') > at('/js/bible-dict-words.js?v='), page);
      assert(at('/js/bible-dict.js?v=') < at('/js/widgets/bible.js?v='), page);
      assert(at('/css/bible-dict.css?v=') > 0, page);
    }
  });
});

report();
