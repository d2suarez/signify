// ===================================================================
// Teacher's Desk — the Bible dictionary (Easton's, 1897)
//
// M. G. Easton's Illustrated Bible Dictionary, 3rd edition, 1897: public
// domain (CrossWire's SWORD module, "Public Domain -- Copy Freely"). Built
// into bible-dict.json by tools/build-dictionary.js and read here once, the
// first time anybody asks. Nothing goes to any other service.
//
// GET /api/bible/dict?w=<id>          one entry
// GET /api/bible/dict/search?q=<words> headwords first, then entries that use
//                                      the words, at most 20
//
// A paragraph carries `{JHN.3.16|John 3:16}` for a Bible reference and
// `[[aaron|AARON]]` for another entry; the widget turns both into buttons.
// ===================================================================

'use strict';

const fs = require('fs');
const path = require('path');

const CREDIT = 'From Easton’s Bible Dictionary (1897), public domain. Written over a century ago: some of it is dated.';
const MAX_RESULTS = 20;

let data = null;
function load() {
  if (!data) {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'bible-dict.json'), 'utf8'));
    const byId = new Map(raw.entries.map((e) => [e.id, e]));
    // A plain-text copy of each entry for search, built once.
    const plain = raw.entries.map((e) => ({
      e,
      head: fold(e.h),
      text: fold(e.p.join(' ').replace(/\{[^|}]*\|([^}]*)\}/g, '$1').replace(/\[\[[^|\]]*\|([^\]]*)\]\]/g, '$1')),
    }));
    data = { byId, plain, built: raw.built };
  }
  return data;
}

function fold(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** One entry by id, or null. */
function entry(id) {
  const w = String(id || '');
  if (w.length > 80 || !ID.test(w)) return null;
  const e = load().byId.get(w);
  if (!e) return null;
  const also = (e.also || []).map((a) => load().byId.get(a)).filter(Boolean).map((a) => ({ id: a.id, head: a.h }));
  return { id: e.id, head: e.h, paras: e.p, also, credit: CREDIT };
}

/** The first sentence or so of an entry, for a search result. */
function snippet(e) {
  const t = String(e.p[0] || '').replace(/\{[^|}]*\|([^}]*)\}/g, '$1').replace(/\[\[[^|\]]*\|([^\]]*)\]\]/g, '$1');
  return t.length > 140 ? `${t.slice(0, 137).replace(/\s+\S*$/, '')}…` : t;
}

/**
 * Headwords that are the words, then begin with them, then contain them;
 * then entries whose text has every word. Case and accents do not matter.
 */
function search(q) {
  const f = fold(q).slice(0, 60);
  if (f.length < 2) return { query: String(q || ''), results: [], credit: CREDIT };
  const words = f.split(' ');
  const seen = new Set();
  const out = [];
  const take = (list) => {
    for (const x of list) {
      if (out.length >= MAX_RESULTS) return;
      if (seen.has(x.e.id)) continue;
      seen.add(x.e.id);
      out.push({ id: x.e.id, head: x.e.h, snippet: snippet(x.e) });
    }
  };
  const { plain } = load();
  take(plain.filter((x) => x.head === f));
  take(plain.filter((x) => x.head.startsWith(f)));
  take(plain.filter((x) => x.head.includes(f)));
  const re = words.map((w) => new RegExp(`\\b${w}`));
  take(plain.filter((x) => re.every((r) => r.test(x.text))));
  return { query: String(q).slice(0, 60), results: out, credit: CREDIT };
}

module.exports = { entry, search, fold, CREDIT };
