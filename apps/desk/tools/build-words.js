#!/usr/bin/env node
// ===================================================================
// Teacher's Desk — build the Bible widget's original-language data
//
// Word study (tap a word) and word search (by the Hebrew or Greek word
// behind an English one) both read the files this writes into
// server/bible-words/. Two openly licensed sources:
//
// - The Berean Standard Bible's translation tables (public domain since
//   30 April 2023, https://berean.bible/terms.htm): every Hebrew, Aramaic
//   and Greek word with its Strong's number, transliteration, parsing and
//   the BSB English it is translated by, in English order.
//     curl -sSLo bsb_tables.tsv https://bereanbible.com/bsb_tables.tsv
// - STEPBible.org's brief lexicons, TBESH (Hebrew) and TBESG (Greek), by
//   Tyndale House, CC BY 4.0 (https://github.com/STEPBible/STEPBible-Data,
//   folder Lexicons). Credit: Tyndale House and STEPBible.org, with a link
//   to STEPBible.github.io/STEPBible-Data. Changes made here (to be shown
//   to users, as the licence asks): only the lemma, transliteration, gloss
//   and the opening of the definition are kept; Greek definitions lose
//   their Septuagint notes and references; Hebrew ones keep their numbered
//   senses, joined; transliterations lose their syllable dots.
//
//   node tools/build-words.js bsb_tables.tsv TBESH.txt TBESG.txt
//
// Writes:
//   server/bible-words/text.txt   one line per verse: `JHN.3.16<TAB>tok<TAB>tok…`
//                                 tok = `English|G25` in BSB English order (the
//                                 English may be empty: a word translated
//                                 together with its neighbour; the number may
//                                 be empty: a word Strong never numbered).
//   server/bible-words/orig/XXX.txt  the same verses and tokens, one book a
//                                 file: `form|transliteration|parsing#`.
//   server/bible-words/parsing.txt the parsings, one a line, numbered from 0.
//   server/bible-words/lexicon.txt `G25<TAB>lemma<TAB>translit<TAB>gloss<TAB>definition`
//                                 for every number the tables use.
// No translation but the public-domain BSB is in any of it.
// ===================================================================

'use strict';

const fs = require('fs');
const path = require('path');
const B = require('../public/js/bible-books');

const [tablesFile, heb, grk] = process.argv.slice(2);
if (!tablesFile || !heb || !grk) {
  console.error('usage: node tools/build-words.js bsb_tables.tsv TBESH.txt TBESG.txt');
  process.exit(1);
}
const OUT = path.join(__dirname, '..', 'server', 'bible-words');
fs.mkdirSync(path.join(OUT, 'orig'), { recursive: true });

const bar = (s) => String(s || '').normalize('NFC').replace(/[|\t\r\n]/g, ' ');
const tags = (s) => String(s || '').replace(/<[^>]*>/g, '');

// ---------- the tables ----------
const verses = [];             // { id, code, toks: [[english, strong, form, translit, parse]] }
const parsings = new Map();
let cur = null;
let unread = 0;
const lines = fs.readFileSync(tablesFile, 'utf8').split('\n');
for (const line of lines.slice(1)) {
  const r = line.split('\t');
  if (r.length < 19) continue;
  if (r[12]) {
    const m = /^(.+) (\d+):(\d+)$/.exec(r[12].trim());
    const book = m && B.findBook(m[1]);
    if (!book) { unread += 1; cur = null; continue; }
    cur = { id: `${book.code}.${m[2]}.${m[3]}`, code: book.code, toks: [] };
    verses.push(cur);
  }
  if (!cur) continue;
  let e = tags(r[18]).replace(/[[\]{}]/g, '').replace(/\s+/g, ' ').trim();
  if (e === '-' || e === 'vvv' || /^(\. ?)+$/.test(e)) e = '';
  const lang = r[4];
  const num = lang === 'Greek' ? r[11] : r[10];
  const strong = /^\d+$/.test(num) ? `${lang === 'Greek' ? 'G' : 'H'}${+num}` : '';
  const form = r[5].trim();
  if (!e && !form) continue;
  if (e) {
    const bq = tags(r[17]).replace(/[[\]]/g, '').trim();
    const eq = tags(r[20]).replace(/[[\]]/g, '').trim();
    const pnc = tags(r[19]).trim();
    e = `${bq}${e}${pnc.startsWith('—') ? ` ${pnc}` : pnc}${eq}`;
  }
  const parse = r[9].trim();
  if (parse && !parsings.has(parse)) parsings.set(parse, parsings.size);
  cur.toks.push([bar(e), strong, bar(form), bar(r[7].trim()), parse ? parsings.get(parse) : '']);
}

// ---------- the lexicons ----------
const used = new Set();
for (const v of verses) for (const t of v.toks) if (t[1]) used.add(t[1]);

function cut(s, n = 220) {
  s = s.replace(/\s+/g, ' ').replace(/\s+([,;.])/g, '$1').trim();
  if (s.length <= n) return s;
  const at = s.lastIndexOf(' ', n);
  return `${s.slice(0, at > 80 ? at : n).replace(/[,;:\s]+$/, '')}…`;
}

function greekDef(html) {
  // Abbott-Smith's senses are in bold; the first bold is the headword.
  const bolds = [...String(html).replace(/<ref[^>]*>.*?<\/ref>/g, '').matchAll(/<b>(.*?)<\/b>/gi)]
    .map((m) => tags(m[1]).replace(/\s+/g, ' ').replace(/^[\s,;:.]+|[\s,;:.]+$/g, '').trim()).slice(1)
    .filter((t) => t && !/[\u0370-\u03FF\u1F00-\u1FFF]/.test(t));
  const seen = new Set();
  let out = '';
  for (const t of bolds) {
    if (seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    out += (out ? '; ' : '') + t;
    if (out.length > 120) break;
  }
  return cut(out, 180);
}

function hebrewDef(text) {
  const parts = String(text).split(/<br\s*\/?>/i).map((p) => tags(p).trim()).filter(Boolean);
  const top = parts.filter((p) => /^\d+\)/.test(p)).map((p) => p.replace(/^\d+\)\s*/, ''));
  let senses = top;
  if (top.length < 2) {
    senses = parts.filter((p) => /^\d+[a-z]\d*\)/.test(p)).map((p) => p.replace(/^\d+[a-z0-9]*\)\s*/, '')).filter((p) => !/^\([^)]*\)$/.test(p));
    if (top.length) senses = [top[0], ...senses.filter((x) => x !== top[0])];
  }
  return cut(senses.join('; ') || parts.join('; ').replace(/^:\s*/, ''));
}

const lex = new Map();
for (const [file, letter] of [[heb, 'H'], [grk, 'G']]) {
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const r = line.split('\t');
    const m = /^([HG])(\d{1,5})[a-zA-Z]?$/.exec((r[0] || '').trim());
    if (!m || m[1] !== letter || r.length < 8) continue;
    const key = `${letter}${+m[2]}`;
    if (lex.has(key) || !used.has(key)) continue;
    const lemma = r[3].trim();
    const translit = r[4].trim().replace(/\./g, '');
    const gloss = r[6].split(':')[0].trim();
    const def = letter === 'G' ? greekDef(r[7]) : hebrewDef(r[7]);
    lex.set(key, [key, bar(lemma), bar(translit), bar(gloss), bar(def)]);
  }
}

// ---------- write ----------
const textOut = ['# Berean Standard Bible translation tables (public domain, https://berean.bible/terms.htm): English|Strong per word. Built by tools/build-words.js.'];
const byBook = new Map();
for (const v of verses) {
  textOut.push([v.id, ...v.toks.map((t) => `${t[0]}|${t[1]}`)].join('\t'));
  if (!byBook.has(v.code)) byBook.set(v.code, ['# Berean Standard Bible translation tables (public domain): form|transliteration|parsing# per word, as in text.txt.']);
  byBook.get(v.code).push([v.id, ...v.toks.map((t) => `${t[2]}|${t[3]}|${t[4]}`)].join('\t'));
}
fs.writeFileSync(path.join(OUT, 'text.txt'), `${textOut.join('\n')}\n`);
for (const [code, out] of byBook) fs.writeFileSync(path.join(OUT, 'orig', `${code}.txt`), `${out.join('\n')}\n`);
fs.writeFileSync(path.join(OUT, 'parsing.txt'), `${[...parsings.keys()].join('\n')}\n`);
const lexOut = ['# STEPBible.org brief lexicons TBESH/TBESG by Tyndale House, CC BY 4.0 (https://stepbible.github.io/STEPBible-Data). Shortened by tools/build-words.js: lemma, transliteration (syllable dots removed), gloss, opening of the definition.'];
for (const key of [...lex.keys()].sort((a, b) => a[0].localeCompare(b[0]) || +a.slice(1) - +b.slice(1))) lexOut.push(lex.get(key).join('\t'));
fs.writeFileSync(path.join(OUT, 'lexicon.txt'), `${lexOut.join('\n')}\n`);

const missing = [...used].filter((k) => !lex.has(k));
console.log(`${verses.length} verses, ${verses.reduce((n, v) => n + v.toks.length, 0)} words, ${parsings.size} parsings, ${lex.size} lexicon entries; ${missing.length} numbers without an entry${missing.length ? ` (${missing.slice(0, 12).join(' ')}…)` : ''}; ${unread} verse names unread.`);
