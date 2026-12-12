#!/usr/bin/env node
// ===================================================================
// Teacher's Desk — build the Bible dictionary from Easton's (1897)
//
// M. G. Easton, Illustrated Bible Dictionary, 3rd edition (Thomas Nelson,
// 1897): public domain. The copy read here is CrossWire's SWORD module
// "Easton" (DistributionLicense=Public Domain, "Public Domain -- Copy
// Freely", text from CCEL), 3,963 entries, no illustrations.
//
//   curl -sSLo Easton.zip https://www.crosswire.org/ftpmirror/pub/sword/packages/rawzip/Easton.zip
//   node tools/build-dictionary.js Easton.zip
//
// Writes:
//   server/bible-dict.json      every entry: { id, h, p: [paragraphs] }, read
//                               by server/dictionary.js
//   public/js/bible-dict-words.js  the words the Bible widget marks in a
//                               passage, and the entry each one opens
//
// In a paragraph, a Bible reference is `{JHN.3.16|John 3:16}` (a canonical id
// DeskBible.fromId() accepts, then the words Easton printed) and a pointer to
// another entry is `[[aaron|AARON]]`. The module's own reference tags are
// not trusted (a bare "11" after "Rev. 1:8" is tagged Gen 1:11); every
// reference is read again from the printed words with the desk's parser,
// carrying the book and chapter on as Easton does ("Ex. 4:14, 27-30;
// 7:1"). The text is otherwise Easton's, unchanged.
// ===================================================================

'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const B = require('../public/js/bible-books');
const PLACES = require('../public/js/bible-places');

const input = process.argv[2];
if (!input) { console.error('usage: node tools/build-dictionary.js Easton.zip'); process.exit(1); }

// ---------- the zip, and the SWORD zLD module inside it ----------

function unzip(buf) {
  const files = new Map();
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd -= 1;
  if (eocd < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  for (let i = 0; i < count; i += 1) {
    const method = buf.readUInt16LE(at + 10);
    const size = buf.readUInt32LE(at + 20);
    const nameLen = buf.readUInt16LE(at + 28);
    const extra = buf.readUInt16LE(at + 30);
    const comment = buf.readUInt16LE(at + 32);
    const local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLen).toString();
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    files.set(name, method === 8 ? zlib.inflateRawSync(raw) : raw);
    at += 46 + nameLen + extra + comment;
  }
  return files;
}

const zip = unzip(fs.readFileSync(input));
const conf = zip.get('mods.d/easton.conf').toString();
if (!/^DistributionLicense=Public Domain$/m.test(conf)) throw new Error('easton.conf no longer says Public Domain: check before building');
const file = (ext) => zip.get(`modules/lexdict/zld/easton/easton.${ext}`);
const idx = file('idx');
const dat = file('dat');
const zdx = file('zdx');
const zdt = file('zdt');

const blocks = new Map();
function block(n) {
  if (!blocks.has(n)) {
    const off = zdx.readUInt32LE(n * 8);
    const b = zlib.inflateSync(zdt.subarray(off, off + zdx.readUInt32LE(n * 8 + 4)));
    const out = [];
    for (let i = 0; i < b.readUInt32LE(0); i += 1) {
      const o = b.readUInt32LE(4 + i * 8);
      out.push(b.subarray(o, o + b.readUInt32LE(8 + i * 8)).toString('utf8').replace(/\0+$/, ''));
    }
    blocks.set(n, out);
  }
  return blocks.get(n);
}

const raw = [];
for (let i = 0; i < idx.length / 8; i += 1) {
  const rec = dat.subarray(idx.readUInt32LE(i * 8), idx.readUInt32LE(i * 8) + idx.readUInt32LE(i * 8 + 4));
  const nl = rec.indexOf(10);
  const key = rec.subarray(0, nl).toString().replace(/\r$/, '');
  raw.push({ key, xml: block(rec.readUInt32LE(nl + 1))[rec.readUInt32LE(nl + 5)] });
}

// ---------- entries ----------

const slug = (s) => String(s).toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

// "HAIL" and "HAIL!" are two entries: the second becomes hail-2.
const byKey = new Map();
{
  const taken = new Set();
  for (const r of raw) {
    let id = slug(r.key);
    for (let n = 2; taken.has(id); n += 1) id = `${slug(r.key)}-${n}`;
    taken.add(id);
    r.id = id;
    if (!byKey.has(r.key)) byKey.set(r.key, id);   // KADESH twice: pointers go to the first
  }
}

// "Gen. 1:1", "1 Chr. 2:10", "Rev. 1:8, 11; 21:6" — a book then numbers,
// or (after a bracket or semicolon) "c:v" alone, which carries the last book on.
const BOOK = /(?:\b([1-3]|I{1,3})\s*)?\b([A-Z][a-z]+)(?:(\.)\s*|\s+)(?=\d)/y;
// "Luke (22:44)": a book named in full just before a bracket of numbers.
const NAMED = /(?:\b([1-3])\s)?\b([A-Z][a-z]+)\s+\((?=\d+:\d)/y;
const NUMS = /\d+(?:[:.]\d+)?[a-c]?(?:\s*[-–]\s*\d+(?:[:.]\d+)?[a-c]?)?/y;

function linkRefs(text, state) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    let book = null;
    let start = i;          // where the first chunk's label begins
    let at = i;             // where its numbers begin
    let named = false;
    if (i === 0 || /[\s(;,[“"—–-]/.test(text[i - 1])) {
      BOOK.lastIndex = i;
      const m = BOOK.exec(text);
      if (m) {
        const b = B.findBook(`${m[1] || ''}${m[2]}`);
        // "Is 3" and "Am 4" are words before they are books.
        if (b && (m[3] || m[2].length >= 3 || m[1])) { book = b; at = i + m[0].length; named = true; }
      }
      NAMED.lastIndex = i;
      const nm = !book && NAMED.exec(text);
      const full = nm && B.BOOKS.find((x) => x.name === `${nm[1] ? `${nm[1]} ` : ''}${nm[2]}`);
      if (full) state.book = full;
    }
    if (!book && state.book && /\d/.test(text[i]) && /[(;]\s*$/.test(text.slice(Math.max(0, i - 3), i))) book = state.book;
    if (!book) { out += text[i]; i += 1; continue; }

    const chunks = [];
    for (;;) {
      NUMS.lastIndex = at;
      const n = NUMS.exec(text);
      if (!n) break;
      const label = n[0];
      // Without a book in front, only "c:v" is a reference ("12 miles" is not).
      if (!chunks.length && !named && !/[:.]/.test(label)) break;
      // A later number followed by an ordinary word ends the run.
      if (chunks.length && /^\s+[a-z]/.test(text.slice(n.index + label.length, n.index + label.length + 3))) break;
      chunks.push({ from: chunks.length ? n.index : start, to: n.index + label.length, nums: label.replace(/[a-c]\b/g, '') });
      at = n.index + label.length;
      const sep = /^\s*[,;]\s*(?=\d)/.exec(text.slice(at));
      if (!sep) break;
      // "6:23; 1 Chr. 2:10": a new book starts a run of its own.
      BOOK.lastIndex = at + sep[0].length;
      const next = BOOK.exec(text);
      if (next && B.findBook(`${next[1] || ''}${next[2]}`)) break;
      at += sep[0].length;
    }
    if (!chunks.length) { out += text[i]; i += 1; continue; }

    let seq = '';
    let parsed = 0;
    let cursor = start;
    for (const ch of chunks) {
      seq += (seq ? ', ' : `${book.name} `) + ch.nums.replace(/(\d)\.(\d)/g, '$1:$2').replace(/\s+/g, '');
      const res = B.parse(seq);
      out += text.slice(cursor, ch.from);
      const label = text.slice(ch.from, ch.to);
      if (res.refs.length === parsed + 1) {
        const r = res.refs[parsed];
        let id = B.toId(r);
        if (!B.fromId(id)) id = B.toId({ code: r.code, c1: r.c1, v1: r.v1, c2: r.c1, v2: r.v1 });
        if (B.fromId(id)) { out += `{${id}|${label}}`; state.links += 1; } else { out += label; state.unread += 1; }
        state.book = book;
        state.chapter = r.c2;
        parsed += 1;
      } else {
        out += label;
        state.unread += 1;
        seq = seq.slice(0, seq.lastIndexOf(',')) || '';
        if (!seq) break;
      }
      cursor = ch.to;
    }
    out += text.slice(cursor, chunks[chunks.length - 1].to > cursor ? chunks[chunks.length - 1].to : cursor);
    i = Math.max(cursor, chunks[chunks.length - 1].to);
  }
  return out;
}

const stats = { links: 0, unread: 0 };
const entries = raw.map((r) => {
  const head = decode((/<title>([\s\S]*?)<\/title>/.exec(r.xml) || [])[1] || r.key).trim();
  // An entry about a book of the Bible ("ZEPHANIAH", "NUMBERS, BOOK OF")
  // quotes it as "(2:1-3)" from its first line.
  const own = /^([1-3]?\s?[A-Z]+)(,\s*(THE\s+)?(BOOK|PROPHECIES|EPISTLE|GOSPEL)\b.*)?$/.exec(r.key);
  const ownBook = own && B.findBook(own[1]);
  const state = { book: ownBook && B.BOOKS.find((b) => b.name.toUpperCase() === own[1].replace(/\s+/g, ' ')) ? ownBook : (own && own[2] ? ownBook : null), chapter: null, links: 0, unread: 0 };
  const paras = [];
  for (const pm of r.xml.matchAll(/<p>([\s\S]*?)<\/p>/g)) {
    // Pointers to other entries first, then the plain text with references.
    let p = pm[1].replace(/<ref target="Easton:([^"]+)">([\s\S]*?)<\/ref>/g, (_, k, t) => {
      const id = byKey.get(decode(k));
      return id ? `\u0001${id}\u0002${decode(t.replace(/<[^>]+>/g, ''))}\u0003` : t;
    });
    p = decode(p.replace(/<[^>]+>/g, '')).replace(/[{}]/g, (c) => (c === '{' ? '(' : ')')).replace(/\s+/g, ' ').trim();
    if (!p) continue;
    // References are read only outside the entry pointers.
    p = p.split(/(\u0001[^\u0003]*\u0003)/).map((part) => (part[0] === '\u0001' ? part : linkRefs(part, state))).join('');
    p = p.replace(/\u0001([^\u0002]*)\u0002([^\u0003]*)\u0003/g, '[[$1|$2]]');
    paras.push(p);
  }
  stats.links += state.links;
  stats.unread += state.unread;
  return { id: r.id, key: r.key, h: head, p: paras };
});

const ids = new Set();
for (const e of entries) {
  if (ids.has(e.id)) throw new Error(`two entries make the id ${e.id}`);
  ids.add(e.id);
}

// ---------- which words to mark in a passage ----------
//
// A passage marks proper names (people, places, peoples) and a short list of
// unfamiliar terms. Whether a headword is a name is read from Easton's own
// 2.5 MB of prose: a word Easton writes capitalised in mid-sentence and
// almost never in lower case is a name ("Aaron"); "altar", "grace" and "on"
// are not. The widget then marks a name only where the passage capitalises
// it too, so "On" at the start of a sentence never opens the city of On.

const norm = (s) => String(s).toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z]/g, '');
const prose = entries.map((e) => e.p.join(' ').replace(/\{[^|]*\||\[\[[^|]*\|/g, ' ')).join(' ');
const capital = new Map();
const lower = new Map();
for (const m of prose.matchAll(/(^|[^.!?:;”"]\s+)([A-Za-z][a-z]+(?:-[a-z]+)*)\b/g)) {
  const w = m[2];
  const k = norm(w);
  const into = w[0] === w[0].toUpperCase() ? capital : lower;
  into.set(k, (into.get(k) || 0) + 1);
}

// Never marked: they are on every page and say nothing a reader needs.
const NEVER = new Set(['god', 'lord', 'jesus', 'christ', 'jehovah', 'spirit', 'holyghost', 'holyspirit', 'son', 'father',
  'word', 'lamb', 'amen', 'king', 'man', 'woman', 'people', 'heaven', 'earth', 'church', 'law', 'gospel', 'bible',
  'jew', 'jews', 'hebrew', 'hebrews', 'son of god', 'sonofgod', 'sonofman', 'israelite', 'israelites']);

// Unfamiliar words, marked in any case: the reader meets them in the text and
// may not know them. Each is checked against Easton's headwords below.
const TERMS = {
  ephod: 'ephod', shekel: 'shekel', shekels: 'shekel', cubit: 'cubit', cubits: 'cubit', manna: 'manna',
  phylactery: 'phylacteries', phylacteries: 'phylacteries', pharisee: 'pharisees', pharisees: 'pharisees',
  sadducee: 'sadducees', sadducees: 'sadducees', publican: 'publican', publicans: 'publican',
  centurion: 'centurion', tetrarch: 'tetrarch', proconsul: 'deputy', sanhedrin: 'sanhedrim', council: null,
  synagogue: 'synagogue', synagogues: 'synagogue', levite: 'levite', levites: 'levite',
  cherub: 'cherub', cherubim: 'cherub', cherubims: 'cherub', seraphim: 'seraphim', seraphims: 'seraphim',
  hyssop: 'hyssop', myrrh: 'myrrh', frankincense: 'frankincense', mandrake: 'mandrakes', mandrakes: 'mandrakes',
  mite: 'mite', mites: 'mite', denarius: 'penny', denarii: 'penny', 
  ephah: 'ephah', omer: 'omer', homer: 'homer', gerah: 'gerah', firstfruits: 'first-fruits',
  leaven: 'leaven', circumcision: 'circumcision', covenant: 'covenant',
  atonement: 'atonement', propitiation: 'propitiation', passover: 'passover', pentecost: 'pentecost',
  sabbath: 'sabbath', jubilee: 'jubilee', tithe: 'tithe', tithes: 'tithe', urim: 'urim', thummim: 'thummim',
  laver: 'laver', lampstand: 'candlestick', candlestick: 'candlestick', sackcloth: 'sackcloth',
  concubine: 'concubine', concubines: 'concubine', eunuch: 'eunuch', eunuchs: 'eunuch',
  baal: 'baal', asherah: 'asherah', molech: 'moloch', moloch: 'moloch', dagon: 'dagon', nazirite: 'nazarite',
  nazarite: 'nazarite', rechabites: 'rechabites', samaritan: 'samaritans', samaritans: 'samaritans',
  gentile: 'gentiles', gentiles: 'gentiles', messiah: 'messiah', hosanna: 'hosanna', hallelujah: 'hallelujah',
  alleluia: 'hallelujah', selah: 'selah', abba: 'abba', maranatha: 'maranatha', raca: 'raca', corban: 'corban',
  mammon: 'mammon', hades: 'hell', sheol: 'hell', gehenna: 'hell', tabernacle: 'tabernacle',
  ark: 'ark', mercyseat: 'mercy-seat', scribe: 'scribes', scribes: 'scribes', apostle: 'apostle',
  apostles: 'apostle', disciples: null, signet: 'signet', diadem: 'diadem', sceptre: 'sceptre', scepter: 'sceptre',
  girdle: 'girdle', winnowing: 'fan', gleaning: 'glean', glean: 'glean', kinsman: 'kinsman', redeemer: 'redeemer',
  tares: 'tares', talent: 'talent', talents: 'talent', farthing: 'farthing', penny: 'penny',
  ephraim: null, terebinth: 'teil-tree', acacia: 'shittah-tree', shittim: 'shittim', bdellium: 'bdellium',
  onyx: 'onyx', bath: null, crucify: 'crucifixion', crucified: 'crucifixion', scourge: 'scourging',
  scourged: 'scourging', baptize: 'baptism-christian', baptized: 'baptism-christian', baptism: 'baptism-christian', repent: 'repentance',
  repentance: 'repentance', justified: 'justification', justification: 'justification', sanctification: 'sanctification',
  propitiatory: 'propitiation', reconciliation: 'reconcilation', redemption: 'redemption', regeneration: 'regeneration',
  incense: 'incense', altar: 'altar', idol: 'idol', idols: 'idol', soothsayer: 'soothsayer', soothsayers: 'soothsayer',
  magi: 'wise-men', wisemen: 'wise-men', astrologers: 'astrologer', sorcerer: 'sorcerer', sorcerers: 'sorcerer',
  leper: 'leprosy', lepers: 'leprosy', leprosy: 'leprosy', tabernacles: 'tabernacles-feast-of',
};

const names = {};
const terms = {};
const placeOf = {};
let unmatched = [];

// Headwords that are their own name. "AGRIPPA I." also answers to "Agrippa"
// when there is no plain AGRIPPA; the entry then lists its namesakes.
const also = new Map();
// "PILATE, PONTIUS" and "FESTUS, PORCIUS" answer to their first word; "DECISION,
// VALLEY OF" and "DANIEL, BOOK OF" do not.
const NOT_A_FORENAME = /^(MOUNT|VALLEY|BOOK|SEA|GATE|HILL|WOOD|KINGDOM|CITY|TOWER|EPISTLE|PROPHECIES|FEAST|BALM|SONG|DAY|LAND|PLAIN|RIVER|BROOK|POOL|WELL|TRIBE|STRONG|SPIRITUAL|RELIGIOUS)$/;
for (const e of entries) {
  let key = e.key;
  if (/,/.test(key)) {
    const [first, rest] = key.split(/,\s*/);
    if (!/^[A-Z]+$/.test(rest || '') || NOT_A_FORENAME.test(rest)) continue;
    key = first;
  }
  const base = key.replace(/\s+[IVX]+\.$/, '').replace(/\s+THE\s+GREAT$/, '');
  const k = norm(base);
  if (!k || k.length < 2 || NEVER.has(k)) continue;
  if (base !== key) { if (!also.has(k)) also.set(k, []); also.get(k).push(e.id); }
  const cap = capital.get(k) || 0;
  const low = lower.get(k) || 0;
  const isName = /\s/.test(base) ? /^[A-Z]/.test(e.h) && !/\b(OF|THE|AND)\b/.test(base) && low === 0
    : low <= cap * 0.08;
  if (isName && (base === e.key || !names[k])) names[k] = e.id;
}
for (const [k, list] of also) if (!names[k]) names[k] = list[0];

for (const [word, id] of Object.entries(TERMS)) {
  if (!id) continue;
  if (ids.has(id)) terms[word] = id;
  else unmatched.push(`${word} → ${id}`);
}

// Places Classroom Atlas puts on the map, when Easton has an entry for them,
// so the panel offers both the entry and "Show on map".
for (const p of PLACES.all) {
  for (const n of [p.name].concat(p.alias)) {
    const k = norm(n);
    const id = names[k] || (ids.has(slug(n)) ? slug(n) : null);
    if (id) { placeOf[p.name] = id; break; }
  }
}

// Namesakes: the other numbered entries for the same person.
const out = entries.map((e) => {
  const base = norm(e.key.replace(/\s+[IVX]+\.$/, ''));
  const kin = (also.get(base) || []).filter((id) => id !== e.id);
  const rec = { id: e.id, h: e.h, p: e.p };
  if (kin.length) rec.also = kin;
  return rec;
});

fs.writeFileSync(path.join(__dirname, '..', 'server', 'bible-dict.json'), `${JSON.stringify({
  source: 'M. G. Easton, Illustrated Bible Dictionary, 3rd ed. (1897). Public domain. Via CrossWire SWORD module Easton 2.0.1.',
  built: new Date().toISOString().slice(0, 10),
  entries: out,
})}\n`);

const words = `// GENERATED — do not edit. Made by tools/build-dictionary.js from Easton's
// Bible Dictionary (1897, public domain); rerun that tool instead.
//
// The words the Bible widget marks in a passage, each with the Easton entry
// it opens (server/bible-dict.json, through /api/bible/dict). Keys are the
// word in lower case with only its letters ("beth-shemesh" → "bethshemesh").
// NAMES are marked only where the passage capitalises them; TERMS in any case.
// PLACES: a Classroom Atlas place → its entry.
const BIBLE_DICT_BUILT = '${new Date().toISOString().slice(0, 10)}';
const BIBLE_DICT_NAMES = ${JSON.stringify(names)};
const BIBLE_DICT_TERMS = ${JSON.stringify(terms)};
const BIBLE_DICT_PLACES = ${JSON.stringify(placeOf)};
`;
fs.writeFileSync(path.join(__dirname, '..', 'public', 'js', 'bible-dict-words.js'), words);

console.log(`${out.length} entries; ${stats.links} references linked, ${stats.unread} left as printed`);
console.log(`${Object.keys(names).length} names, ${Object.keys(terms).length} terms, ${Object.keys(placeOf).length} of ${PLACES.all.length} atlas places`);
if (unmatched.length) console.log(`terms with no entry (left out): ${unmatched.join(', ')}`);
