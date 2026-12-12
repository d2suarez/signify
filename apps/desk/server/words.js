// ===================================================================
// Teacher's Desk — the Bible widget's original-language words
//
// Word study (tap a word: the Hebrew or Greek behind it) and word search
// (an English word, grouped by the Hebrew and Greek words it translates).
// Both read server/bible-words/, built by tools/build-words.js from two
// openly licensed sources:
//   - the Berean Standard Bible's translation tables (public domain): the
//     original words with Strong's numbers and the BSB English for each;
//   - STEPBible.org's brief lexicons by Tyndale House (CC BY 4.0, credit
//     and a link required, shortened here): lemma, transliteration, meaning.
// Nothing here comes from, or is matched against, the ESV or API.Bible: the
// search runs on the public-domain BSB, and a tapped word is lined up with
// the BSB in the browser, never sent here.
// ===================================================================

'use strict';

const fs = require('fs');
const path = require('path');
const B = require('../public/js/bible-books');

const DIR = path.join(__dirname, 'bible-words');
const PAGE = 20;
const MAX_Q = 60;

const CREDIT = {
  words: { text: 'Original words: Berean Standard Bible translation tables, public domain', url: 'https://berean.bible/terms.htm' },
  lexicon: { text: 'Meanings: STEPBible.org brief lexicons, Tyndale House, CC BY 4.0 (shortened)', url: 'https://stepbible.github.io/STEPBible-Data' },
};

let data = null;

/** Everything but the original-language forms, read once on first use. */
function load() {
  if (data) return data;
  const lex = new Map();
  for (const line of fs.readFileSync(path.join(DIR, 'lexicon.txt'), 'utf8').split('\n')) {
    if (!line || line[0] === '#') continue;
    const [s, lemma, translit, gloss, def] = line.split('\t');
    lex.set(s, { s, lemma, translit, gloss, def: def || '', lang: s[0] === 'G' ? 'grc' : 'hbo', count: 0, verses: 0 });
  }
  const verses = [];
  const index = new Map();
  const byStrong = new Map();     // strong -> [verse index], each verse once
  const intern = new Map();
  for (const line of fs.readFileSync(path.join(DIR, 'text.txt'), 'utf8').split('\n')) {
    if (!line || line[0] === '#') continue;
    const parts = line.split('\t');
    const id = parts[0];
    const code = id.split('.')[0];
    const book = B.BY_CODE.get(code);
    if (!book) continue;
    // Kept small: 440,000 words. s[i] the word's Strong's number ('' for
    // none), at[2i]/at[2i+1] where its English runs in `text` (-1: none).
    const n = parts.length - 1;
    const s = new Array(n);
    const at = new Int32Array(n * 2);
    let text = '';
    for (let i = 0; i < n; i++) {
      const p = parts[i + 1];
      const bar = p.lastIndexOf('|');
      const e = p.slice(0, bar);
      const num = p.slice(bar + 1);
      if (!intern.has(num)) intern.set(num, num);
      s[i] = intern.get(num);
      at[2 * i] = -1;
      at[2 * i + 1] = -1;
      if (e) {
        if (text) text += ' ';
        at[2 * i] = text.length;
        text += e;
        at[2 * i + 1] = text.length;
      }
    }
    const toks = { s, at };
    const vi = verses.length;
    verses.push({ id, code, nt: book.testament === 'new', text: text.slice(0), toks });
    index.set(id, vi);
    const seen = new Set();
    for (const num of s) {
      if (!num) continue;
      const entry = lex.get(num);
      if (entry) entry.count += 1;
      if (seen.has(num)) continue;
      seen.add(num);
      if (entry) entry.verses += 1;
      if (!byStrong.has(num)) byStrong.set(num, []);
      byStrong.get(num).push(vi);
    }
  }
  data = { lex, verses, index, byStrong };
  return data;
}

const parsings = (() => {
  let list = null;
  return () => {
    if (!list) list = fs.readFileSync(path.join(DIR, 'parsing.txt'), 'utf8').split('\n');
    return list;
  };
})();

// A few books' original-language forms at a time, read when asked for.
const origCache = new Map();
function origBook(code) {
  if (origCache.has(code)) {
    const m = origCache.get(code);
    origCache.delete(code);
    origCache.set(code, m);
    return m;
  }
  const m = new Map();
  const file = path.join(DIR, 'orig', `${code}.txt`);
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line || line[0] === '#') continue;
      const tab = line.indexOf('\t');
      m.set(line.slice(0, tab), line.slice(tab + 1));
    }
  }
  origCache.set(code, m);
  if (origCache.size > 6) origCache.delete(origCache.keys().next().value);
  return m;
}

const entry = (s) => {
  const e = load().lex.get(s);
  return e ? { ...e } : null;
};

/**
 * One verse's words, in BSB English order, for lining up with the word the
 * teacher tapped: [{ e: BSB English, s: Strong's, f: form, t: translit,
 * p: parsing }], plus the lexicon entries they use. Null for anything but
 * a single verse the tables have.
 */
function verse(refId) {
  const ref = B.fromId(refId);
  if (!ref || ref.v1 == null || ref.c1 !== ref.c2 || ref.v1 !== ref.v2) return null;
  const d = load();
  const id = `${ref.code}.${ref.c1}.${ref.v1}`;
  const vi = d.index.get(id);
  if (vi == null) return { id, label: B.label(ref), words: [], lex: {}, credit: CREDIT };
  const v = d.verses[vi];
  const orig = (origBook(ref.code).get(id) || '').split('\t');
  const P = parsings();
  const lex = {};
  const words = v.toks.s.map((s, i) => {
    const [f, tr, p] = (orig[i] || '').split('|');
    if (s && !lex[s]) { const x = entry(s); if (x) lex[s] = x; }
    const a = v.toks.at[2 * i];
    return { e: a >= 0 ? v.text.slice(a, v.toks.at[2 * i + 1]) : '', s, f: f || '', t: tr || '', p: p !== '' && p != null ? P[+p] || '' : '' };
  });
  return { id, label: B.label(ref), words, lex, credit: CREDIT };
}

// ---------- search ----------

const MARKS = /[̀-֑ͯ-ׇ]/g;
/** Greek and Hebrew without accents, breathings or points; Latin without diacritics. */
const plain = (s) => String(s || '').normalize('NFD').replace(MARKS, '').replace(/ς/g, 'σ').replace(/[ʼʾʿ’'·.\-]/g, '').toLowerCase();

const ORIGINAL = /[Ͱ-Ͽἀ-῿֐-׿]/;

/** What kind of search: a Strong's number, an original word, or English. */
function readQuery(raw) {
  const q = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, MAX_Q);
  if (!q) return null;
  const m = /^([GH])0*(\d{1,5})[a-z]?$/i.exec(q.replace(/\s/g, ''));
  if (m) return { q, kind: 'strong', strongs: [`${m[1].toUpperCase()}${+m[2]}`] };
  if (ORIGINAL.test(q)) {
    const want = plain(q);
    const strongs = [];
    for (const e of load().lex.values()) if (plain(e.lemma) === want) strongs.push(e.s);
    return { q, kind: 'original', strongs };
  }
  const words = q.toLowerCase().replace(/[“”"]/g, '').match(/[a-z][a-z’']*/g);
  if (!words) return null;
  return { q, kind: 'english', words: words.slice(0, 6) };
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * One English word and its usual forms: love → loves, loved, loving, lover…;
 * sin → sins, sinned, sinning; holy → holiness is a word of its own.
 */
function forms(w) {
  w = w.replace(/’/g, "'");
  const x = esc(w);
  if (w.length < 3) return x;
  if (/e$/.test(w)) return `(?:${x}(?:s|d|r|rs|st|th)?|${esc(w.slice(0, -1))}(?:ing|eth|est))`;
  if (/[^aeiou]y$/.test(w)) return `(?:${x}|${esc(w.slice(0, -1))}(?:ies|ied|ier|iest|ieth))`;
  const dbl = /[^aeiou][aeiou][bdgklmnprt]$/.test(w) ? `|${x}${esc(w.slice(-1))}(?:ed|ing|er|ers|est)` : '';
  return `(?:${x}(?:s|es|ed|ing|er|ers|eth|est|'s)?${dbl})`;
}

/** The pattern for an English search: a word in its forms, or a phrase (forms on its last word). */
function pattern(words, exact) {
  const parts = words.map((w, i) => (exact || i < words.length - 1 ? esc(w.replace(/’/g, "'")) : forms(w)));
  return new RegExp(`(?<![A-Za-z'’])${parts.join("[\\s,;:’'\"“”—-]+")}(?![A-Za-z])`, 'gi');
}

/** Which verses a filter keeps: all, OT, NT, or one book's code. */
function scopeTest(scope) {
  const s = String(scope || 'all').toUpperCase();
  if (s === 'OT') return { key: 'OT', label: 'Old Testament', ok: (v) => !v.nt };
  if (s === 'NT') return { key: 'NT', label: 'New Testament', ok: (v) => v.nt };
  const book = B.BY_CODE.get(s);
  if (book) return { key: book.code, label: book.name, ok: (v) => v.code === book.code };
  return { key: 'all', label: 'the whole Bible', ok: () => true };
}

const searchCache = new Map();

/**
 * Every match of a query, grouped by the original word(s) behind it:
 * Map key -> Map verseIndex -> [[from, to] marks in the verse's BSB text].
 * The key is a Strong's number, several joined by '+' for a phrase that runs
 * over more than one word, or '' for English with no original word behind it.
 */
function matches(read, exact) {
  const ck = `${read.kind}|${exact ? 1 : 0}|${read.words ? read.words.join(' ') : read.strongs.join(',')}`;
  if (searchCache.has(ck)) return searchCache.get(ck);
  const d = load();
  const groups = new Map();
  const add = (key, vi, mark) => {
    if (!groups.has(key)) groups.set(key, new Map());
    const g = groups.get(key);
    if (!g.has(vi)) g.set(vi, []);
    if (mark) g.get(vi).push(mark);
  };
  if (read.kind === 'english') {
    const re = pattern(read.words, exact);
    d.verses.forEach((v, vi) => {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(v.text))) {
        const a = m.index;
        const b = a + m[0].length;
        const keys = [];
        const { s, at } = v.toks;
        for (let i = 0; i < s.length; i++) if (at[2 * i] >= 0 && at[2 * i] < b && at[2 * i + 1] > a && s[i] && !keys.includes(s[i])) keys.push(s[i]);
        add(keys.join('+'), vi, [a, b]);
        if (m[0].length === 0) re.lastIndex += 1;
      }
    });
  } else {
    for (const s of read.strongs) {
      for (const vi of d.byStrong.get(s) || []) {
        const v = d.verses[vi];
        add(s, vi, null);
        const { s: nums, at } = v.toks;
        for (let i = 0; i < nums.length; i++) if (nums[i] === s && at[2 * i] >= 0) groups.get(s).get(vi).push([at[2 * i], at[2 * i + 1]]);
      }
    }
  }
  searchCache.set(ck, groups);
  if (searchCache.size > 40) searchCache.delete(searchCache.keys().next().value);
  return groups;
}

/** About 150 characters of a verse around its first mark, the marks moved to fit. */
function snippet(text, marks, width = 150) {
  const sorted = [...marks].sort((x, y) => x[0] - y[0]);
  const first = sorted.length ? sorted[0] : [0, 0];
  if (text.length <= width) return { text, marks: sorted };
  let from = Math.max(0, first[0] - Math.floor((width - (first[1] - first[0])) / 3));
  if (from > 0) { const sp = text.indexOf(' ', from); from = sp >= 0 && sp < first[0] ? sp + 1 : from; }
  let to = Math.min(text.length, from + width);
  if (to < text.length) { const sp = text.lastIndexOf(' ', to); if (sp > first[1]) to = sp; }
  const pre = from > 0 ? '…' : '';
  const post = to < text.length ? '…' : '';
  const out = [];
  for (const [a, b] of sorted) {
    const x = Math.max(a, from);
    const y = Math.min(b, to);
    if (y > x) out.push([x - from + pre.length, y - from + pre.length]);
  }
  return { text: `${pre}${text.slice(from, to)}${post}`, marks: out };
}

/**
 * Search the BSB. `group` picks the group whose verses come back, a page of
 * PAGE at a time (`page` from 1); without it, the biggest group's first page.
 * Answer: { q, kind, scope, total, groups: [{ key, words: [lexicon entry],
 * verses }], hits: { key, page, pages, items: [{ id, label, text, marks }] },
 * also: [lexicon entries whose transliteration is the query], credit }, or
 * null for a query it cannot read.
 */
function search({ q, scope, group, page, exact } = {}) {
  const read = readQuery(q);
  if (!read) return null;
  const d = load();
  const sc = scopeTest(scope);
  const all = matches(read, !!exact);
  const groups = [];
  const verses = new Set();
  for (const [key, byVerse] of all) {
    const keep = [...byVerse.keys()].filter((vi) => sc.ok(d.verses[vi]));
    if (!keep.length) continue;
    keep.forEach((vi) => verses.add(vi));
    groups.push({ key, words: key ? key.split('+').map((s) => entry(s) || { s, lemma: '', translit: '', gloss: '', def: '', lang: s[0] === 'G' ? 'grc' : 'hbo' }) : [], verses: keep.length, list: keep });
  }
  groups.sort((x, y) => (!x.key - !y.key) || y.verses - x.verses || x.key.localeCompare(y.key));
  for (const s of read.strongs || []) {
    if (!groups.some((g) => g.key === s) && d.lex.has(s)) groups.push({ key: s, words: [entry(s)], verses: 0, list: [] });
  }
  const pick = group == null ? groups[0] : groups.find((g) => g.key === String(group));
  let hits = null;
  if (pick) {
    const pages = Math.max(1, Math.ceil(pick.list.length / PAGE));
    const p = Math.min(pages, Math.max(1, Number.parseInt(page, 10) || 1));
    const items = pick.list.slice((p - 1) * PAGE, p * PAGE).map((vi) => {
      const v = d.verses[vi];
      const [, c, n] = v.id.split('.');
      const sn = snippet(v.text, all.get(pick.key).get(vi));
      return { id: v.id, label: B.label({ code: v.code, c1: +c, v1: +n, c2: +c, v2: +n }), text: sn.text, marks: sn.marks };
    });
    hits = { key: pick.key, page: p, pages, items };
  }
  const also = [];
  if (read.kind === 'english' && read.words.length === 1) {
    const want = plain(read.words[0]);
    for (const e of d.lex.values()) if (want.length > 2 && plain(e.translit) === want && also.length < 6) also.push({ ...e });
  }
  return {
    q: read.q, kind: read.kind, exact: !!exact, scope: { key: sc.key, label: sc.label }, total: verses.size,
    groups: groups.map(({ key, words, verses: n }) => ({ key, words, verses: n })), hits, also, credit: CREDIT,
  };
}

module.exports = { verse, search, readQuery, forms, pattern, snippet, scopeTest, entry, CREDIT, PAGE, _plain: plain };
