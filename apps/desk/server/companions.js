// ===================================================================
// Teacher's Desk — the companion books' own text, for reading in the Bible
// card and for searching beside the Bible.
//
// Only public-domain texts are kept here (texts/<collection>/<CODE>.json.gz,
// made by tools/companion-texts, see README "Companion books"):
//   commentaries, by verse:  { "<chapter>": [[verse, text] | [first, text, last]] }
//     (verse 0 is the note on the whole chapter; a note on several verses is
//     kept once with its last verse);
//   books, by chapter:       [{ title, text, based? }]
// Ellen G. White's books and the Adventist Pioneer Library stay on EGW
// Writings, whose terms do not allow a copy here: they are links only.
//
// Who may read what is decided by the caller: the same per-author switches
// (`companions-<id>`) that show the books at all.
// ===================================================================

'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const books = require('../public/js/bible-books');
const C = require('../public/js/companion-books');

const DIR = path.join(__dirname, '..', 'texts');
const MAX_FILES = 24;           // files kept unpacked in memory
const MAX_CHARS = 120000;       // most text one answer carries
const cache = new Map();
// The sources start many notes with their own "Verse 16" (or "Verse 25 "): the card heads each note itself.
const VERSE_HEAD = /^\s*Verses? \d+(?:\s*[-–,]\s*\d+)*\.?(?:\s*\n+|\s+(?=[A-Z]))/;

class CompanionError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const SAFE = /^[A-Za-z0-9]{2,8}$/;
function file(id, code) {
  if (!SAFE.test(id) || !SAFE.test(code)) return null;
  const p = path.join(DIR, id, `${code}.json.gz`);
  return fs.existsSync(p) ? p : null;
}

function load(id, code) {
  const key = `${id}/${code}`;
  if (cache.has(key)) { const v = cache.get(key); cache.delete(key); cache.set(key, v); return v; }
  const p = file(id, code);
  if (!p) return null;
  const value = JSON.parse(zlib.gunzipSync(fs.readFileSync(p)).toString('utf8'));
  cache.set(key, value);
  if (cache.size > MAX_FILES) cache.delete(cache.keys().next().value);
  return value;
}

const collection = (id) => C.COLLECTIONS.find((c) => c.id === id) || null;

/** Is this collection's text kept here, and in which shape? */
function shape(id, code) {
  const col = collection(id);
  if (!col) return null;
  if (col.perChapter) return 'verses';
  const book = C.books.find((b) => b.collection === col && b.code === code);
  return book && book.local ? 'chapters' : null;
}

/**
 * The notes of a verse-by-verse commentary on a passage: every note that
 * touches it, chapter by chapter, with the note on the whole chapter first.
 */
function notes(id, refId) {
  const col = collection(id);
  if (!col || !col.perChapter) throw new CompanionError('That commentary is not kept on this desk.', 404);
  const ref = books.fromId(String(refId || ''));
  if (!ref) throw new CompanionError('That is not a passage the desk knows.');
  const bible = books.bookOf(ref);
  if (col.covers && !col.covers(bible)) throw new CompanionError(`${col.name} did not write on ${bible.name}.`, 404);
  const data = load(id, ref.code) || {};
  const out = [];
  let chars = 0;
  let cut = false;
  for (let c = ref.c1; c <= ref.c2 && !cut; c++) {
    const from = c === ref.c1 && ref.v1 != null ? ref.v1 : 1;
    const to = c === ref.c2 && ref.v2 != null ? ref.v2 : 999;
    for (let [v, text, last] of data[c] || []) {
      // Clarke opens a chapter with an "Introduction" kept under verse 1: it is his note on the chapter.
      if (v === 1 && !last && /^\s*Introduction\s*\n/.test(text)) { v = 0; text = text.replace(/^\s*Introduction\s*\n+/, ''); }
      const end = last || v;
      if (v !== 0 && (end < from || v > to)) continue;
      if (chars + text.length > MAX_CHARS) { cut = true; break; }
      chars += text.length;
      out.push({ c, v, to: last && last > v ? last : v, text: v === 0 ? text : text.replace(VERSE_HEAD, '') });
    }
  }
  return { collection: id, label: books.label(ref), ref: books.toId(ref), notes: out, cut, link: col.perChapter(bible, ref.c1).url };
}

/** A book kept here: its chapter titles, or one chapter's text. */
function book(id, code, n) {
  if (shape(id, code) !== 'chapters') throw new CompanionError('That book is not kept on this desk.', 404);
  const chapters = load(id, code) || [];
  const meta = C.books.find((b) => b.collection.id === id && b.code === code);
  const list = chapters.map((ch, i) => ({ n: i, title: ch.title, based: ch.based || '' }));
  if (n == null || n === '') return { collection: id, code, title: meta.title, chapters: list };
  const i = Number(n);
  if (!Number.isInteger(i) || i < 0 || i >= chapters.length) throw new CompanionError('There is no such chapter.', 404);
  return { collection: id, code, title: meta.title, n: i, of: chapters.length, chapter: { title: chapters[i].title, based: chapters[i].based || '', text: chapters[i].text.slice(0, 400000) } };
}

// ---------- search ----------

const words = (q) => String(q || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .match(/[a-z0-9’']+/g) || [];
const fold = (s) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

/** A short piece of `text` around the first of `ws`. */
function snippet(text, ws) {
  const low = fold(text);
  const at = Math.max(0, Math.min(...ws.map((w) => { const i = low.indexOf(w); return i < 0 ? Infinity : i; })));
  const from = Math.max(0, at - 90);
  const s = text.slice(from, from + 260).replace(/\s+/g, ' ').trim();
  return (from > 0 ? '…' : '') + s + (from + 260 < text.length ? '…' : '');
}

/**
 * The notes and chapters in the kept texts that have all the words, best
 * first (the whole phrase, then how often the words come), at most `per`
 * from each author.
 */
function search(q, ids, per = 8) {
  const ws = words(q).filter((w) => w.length > 1).slice(0, 8);
  if (!ws.length) throw new CompanionError('Type a word or two to search for.');
  const phrase = ws.join(' ');
  const score = (text) => {
    const t = fold(text);
    if (!ws.every((w) => t.includes(w))) return 0;
    let n = t.includes(phrase) && ws.length > 1 ? 20 : 0;
    for (const w of ws) n += Math.min(10, t.split(w).length - 1);
    return n / Math.sqrt(1 + text.length / 2000);   // a long note mentions everything once
  };
  const out = [];
  for (const col of C.COLLECTIONS.filter((c) => ids.includes(c.id))) {
    const hits = [];
    if (col.perChapter) {
      for (const bible of books.BOOKS) {
        if (col.covers && !col.covers(bible)) continue;
        const data = load(col.id, bible.code);
        if (!data) continue;
        for (const [c, rows] of Object.entries(data)) {
          for (const [v, text, last] of rows) {
            const sc = score(text);
            if (!sc) continue;
            const ref = v === 0 ? { code: bible.code, c1: +c, v1: null, c2: +c, v2: null }
              : { code: bible.code, c1: +c, v1: v, c2: +c, v2: last || v };
            hits.push({ sc, kind: 'notes', ref: books.toId(ref), label: books.label(ref), text: text.replace(VERSE_HEAD, '') });
          }
        }
      }
    } else {
      for (const bk of C.books.filter((b) => b.collection === col && b.local)) {
        const chapters = load(col.id, bk.code) || [];
        chapters.forEach((ch, i) => {
          const sc = score(ch.text);
          if (sc) hits.push({ sc, kind: 'chapter', code: bk.code, n: i, label: `${bk.title}: ${ch.title}`, text: ch.text });
        });
      }
    }
    hits.sort((x, y) => y.sc - x.sc);
    if (hits.length) {
      out.push({
        collection: col.id,
        total: hits.length,
        hits: hits.slice(0, per).map(({ sc, text, ...h }) => ({ ...h, snippet: snippet(text, ws) })),
      });
    }
  }
  return { query: phrase, results: out };
}

module.exports = { notes, book, search, shape, CompanionError, _cache: cache };
