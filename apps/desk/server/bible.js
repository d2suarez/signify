// ===================================================================
// Teacher's Desk — Bible text for the Bible widget
//
// Asked through this server, like the weather, for two reasons:
//
//   * The keys stay here. API.Bible (NIV, NKJV, AMP and the rest) and
//     Crossway's ESV API are both keyed to the teacher's own account, and a
//     key handed to the browser would sit in every classroom machine's
//     developer tools. Set API_BIBLE_KEY and ESV_API_KEY on the service.
//   * Nothing the teacher typed goes out as typed. The widget sends a
//     canonical id (JHN.3.16-JHN.3.18), which public/js/bible-books.js checks
//     against the real books and chapter counts before any URL is built.
//
// With neither key set it still works: bible-api.com serves the KJV and the
// World English Bible with no key at all.
//
// Audio is never proxied, stored or logged: the answer is only the address
// the browser's own player reads. The ESV's comes from Crossway, one passage
// at a time; the World English Bible's is a public-domain reading on
// eBible.org (server/web-audio.json holds its irregular file names, every one
// checked on 2026-12-04).
//
// API.Bible's terms ask for usage reporting (FUMS): each time its text is
// sent to a desk, from the cache or not, this server reports the view with
// the browser's random device and session ids — nothing about who it is.
//
// Answers are either { kind: 'html', html } — the provider's own markup,
// which the widget reads with DOMParser and rebuilds from text alone, never
// inserting it — or { kind: 'verses', verses: [{ c, v, text }] }.
// ===================================================================

const { randomUUID } = require('crypto');

const books = require('../public/js/bible-books');
const WEB_AUDIO = require('./web-audio.json');

const ESV_URL = 'https://api.esv.org/v3/passage/html/';
// API.Bible moved to rest.api.bible in 2025 and kept the old host running.
// Whichever answers first is remembered.
const AB_HOSTS = ['https://rest.api.bible/v1/', 'https://api.scripture.api.bible/v1/'];
const FREE_URL = 'https://bible-api.com/';
const ESV_AUDIO_URL = 'https://api.esv.org/v3/passage/audio/';
const ESV_AUDIO_HOST = 'audio.esv.org';
const WEB_AUDIO_URL = 'https://ebible.org/eng-web/audio/';
const FUMS_URL = 'https://fums.api.bible/f3';
const AB_LINK = 'https://api.bible';
const ESV_LINK = 'https://www.esv.org/';

// Whether students get the audio and the YouTube videos. Both on, at the
// owner's request (2026-12-04), like the widget itself.
const STUDENT_MEDIA = { audio: true, video: true };
const mediaFor = (role) => (role === 'student' ? { ...STUDENT_MEDIA } : { audio: true, video: true });

// Which translations there is a recording of. Only the plain World English
// Bible: the British and Updated editions word it differently.
const hasAudio = (v) => v.source === 'esv' || v.abbrev === 'WEB';

const FREE = [
  { id: 'kjv', abbrev: 'KJV', name: 'King James Version', source: 'free' },
  { id: 'web', abbrev: 'WEB', name: 'World English Bible', source: 'free' },
];

// The translations a teacher is most likely to want, in this order, ahead of
// the long tail of everything else English on the key.
const PREFERRED = ['ESV', 'NIV', 'NKJV', 'KJV', 'NLT', 'CSB', 'NASB', 'AMP', 'NET', 'WEB'];

const TIMEOUT = 8000;
const PASSAGE_MS = 12 * 60 * 60 * 1000;
const LIST_MS = 24 * 60 * 60 * 1000;
const MAX_CACHE = 400;

const cache = new Map();
let abList = null;           // { at, list }
let abHost = null;

const keys = () => ({ esv: (process.env.ESV_API_KEY || '').trim(), ab: (process.env.API_BIBLE_KEY || '').trim() });

class BibleError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

// Swappable so the tests can answer for the services without the network.
let fetcher = (...args) => fetch(...args);

async function get(url, headers, options) {
  return fetcher(url, {
    ...options,
    headers: { 'user-agent': "Teacher's Desk (desk.signify.one)", accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(TIMEOUT),
  });
}

/** An API.Bible request, trying the current host and then the old one. */
async function ab(pathAndQuery) {
  const key = keys().ab;
  const hosts = abHost ? [abHost, ...AB_HOSTS.filter((h) => h !== abHost)] : AB_HOSTS;
  let last = null;
  for (const host of hosts) {
    try {
      const res = await get(host + pathAndQuery, { 'api-key': key });
      // A refused key on one host may be a key only the other one knows.
      if (res.status === 401 && host !== hosts[hosts.length - 1]) { last = res; continue; }
      abHost = host;
      return res;
    } catch (e) { last = e; }
  }
  if (last && typeof last.status === 'number') return last;
  throw new BibleError('API.Bible could not be reached just now.');
}

const clean = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);

async function apiBibleList() {
  if (!keys().ab) return [];
  if (abList && Date.now() - abList.at < LIST_MS) return abList.list;
  try {
    const res = await ab('bibles?language=eng');
    if (!res.ok) {
      console.error(`desk: API.Bible list refused (${res.status})`);
      abList = { at: Date.now() - LIST_MS + 10 * 60 * 1000, list: [] };   // ask again in 10 minutes
      return [];
    }
    const body = await res.json();
    const seen = new Set();
    const list = [];
    for (const b of body.data || []) {
      const id = String(b.id || '');
      if (!/^[A-Za-z0-9-]{4,64}$/.test(id)) continue;
      const abbrev = clean(b.abbreviationLocal || b.abbreviation, 16).toUpperCase();
      // The same translation is often listed twice (an edition with and
      // without notes); the first is enough.
      const name = clean(b.nameLocal || b.name, 100);
      const dedupe = `${abbrev}|${name}`;
      if (!abbrev || seen.has(dedupe)) continue;
      seen.add(dedupe);
      list.push({ id: `ab-${id}`, abbrev, name, source: 'ab', bibleId: id });
    }
    abList = { at: Date.now(), list };
    return list;
  } catch (e) {
    console.error('desk: API.Bible list failed —', e.message);
    return abList ? abList.list : [];
  }
}

const rank = (abbrev) => {
  const plain = abbrev.replace(/[^A-Z]/g, '');
  const i = PREFERRED.findIndex((p) => plain === p);
  return i < 0 ? PREFERRED.length : i;
};

/**
 * What this desk can read, best first, and which to start on.
 *
 * The ESV comes from Crossway; NIV and the rest from API.Bible; the KJV and
 * WEB from bible-api.com only when API.Bible does not already have them, so
 * the list never shows the same translation twice.
 */
async function versions() {
  const k = keys();
  const out = [];
  if (k.esv) out.push({ id: 'esv', abbrev: 'ESV', name: 'English Standard Version', source: 'esv' });
  const fromAb = (await apiBibleList()).filter((v) => v.abbrev !== 'ESV' || !k.esv);
  out.push(...fromAb);
  for (const f of FREE) if (!out.some((v) => v.abbrev === f.abbrev)) out.push(f);
  out.sort((a, b) => rank(a.abbrev) - rank(b.abbrev) || a.name.localeCompare(b.name));
  return {
    versions: out.map((v) => ({ id: v.id, abbrev: v.abbrev, name: v.name, ...(hasAudio(v) ? { audio: true } : {}) })),
    default: out[0] ? out[0].id : 'kjv',
    keys: { esv: !!k.esv, apiBible: !!k.ab },
  };
}

async function findVersion(id) {
  const s = String(id || '');
  if (s === 'esv') return keys().esv ? { id: 'esv', abbrev: 'ESV', source: 'esv' } : null;
  const free = FREE.find((f) => f.id === s);
  if (free) return free;
  if (s.startsWith('ab-')) return (await apiBibleList()).find((v) => v.id === s) || null;
  return null;
}

function remember(key, value) {
  cache.set(key, { at: Date.now(), value });
  if (cache.size > MAX_CACHE) for (const k of [...cache.keys()].slice(0, 50)) cache.delete(k);
}

// Crossway's terms: at most half a book in one request (one- and two-chapter
// books excepted).
function checkEsvSize(ref) {
  const book = books.bookOf(ref);
  if (book.chapters > 2 && ref.c2 - ref.c1 + 1 > Math.floor(book.chapters / 2)) {
    throw new BibleError(`The ESV can be read at most half a book at a time — try fewer chapters of ${book.name}.`, 400);
  }
}

async function lookUp(versionId, refId) {
  const ref = books.fromId(refId);
  if (!ref) throw new BibleError('That is not a passage the desk knows how to look up.', 400);
  const version = await findVersion(versionId);
  if (!version) throw new BibleError('That translation is not available on this desk.', 400);
  return { ref, version };
}

// ---------- API.Bible usage reporting (FUMS) ----------

const ANON = /^[A-Za-z0-9-]{16,64}$/;
const ownIds = { device: randomUUID(), session: randomUUID() };   // when a browser sends none

/** Reports one view. Never holds up or fails the passage, and never logs the token. */
function reportView(token, viewer = {}) {
  const q = new URLSearchParams({
    t: token,
    dId: ANON.test(viewer.device || '') ? viewer.device : ownIds.device,
    sId: ANON.test(viewer.session || '') ? viewer.session : ownIds.session,
  });
  Promise.resolve()
    .then(() => get(`${FUMS_URL}?${q}`, { accept: '*/*' }))
    .then((res) => { if (!res.ok) console.error(`desk: API.Bible usage report refused (${res.status})`); })
    .catch((e) => console.error(`desk: API.Bible usage report failed (${e.name})`));
}

/** One passage, from whichever service carries that translation. */
async function passage(versionId, refId, viewer) {
  const { ref, version } = await lookUp(versionId, refId);

  // Crossway's terms also forbid a stored copy of the text. The ESV is
  // therefore never cached here; the limits (5,000 a day, 60 a minute) are
  // far above what one desk uses.
  const esv = version.source === 'esv';
  if (esv) checkEsvSize(ref);

  const answer = ({ fums, ...value }) => {
    if (fums) reportView(fums, viewer);
    return value;
  };

  const key = `${version.id}|${books.toId(ref)}`;
  const hit = !esv && cache.get(key);
  if (hit && Date.now() - hit.at < PASSAGE_MS) return answer(hit.value);

  let value;
  if (version.source === 'esv') value = await fromEsv(ref);
  else if (version.source === 'ab') value = await fromApiBible(version, ref);
  else value = await fromFree(version, ref);
  value = { ...value, label: books.label(ref), ref: books.toId(ref), version: { id: version.id, abbrev: version.abbrev } };
  if (!esv) remember(key, value);
  return answer(value);
}

/**
 * Where a passage can be heard: { tracks: [{ label, url }], note, credit,
 * link }. Addresses only — the sound goes straight from the publisher to the
 * browser.
 */
async function audio(versionId, refId) {
  const { ref, version } = await lookUp(versionId, refId);
  if (!hasAudio(version)) throw new BibleError(`There is no recording of the ${version.abbrev} on this desk.`, 400);
  if (version.source === 'esv') {
    checkEsvSize(ref);
    return {
      tracks: [{ label: books.label(ref), url: await esvAudioUrl(ref) }],
      note: '',
      credit: 'ESV® audio © Crossway. Used by permission. All rights reserved.',
      link: ESV_LINK,
    };
  }
  const book = books.bookOf(ref);
  const files = WEB_AUDIO[book.code];
  const tracks = [];
  for (let c = ref.c1; c <= ref.c2; c++) {
    tracks.push({ label: `${book.name} ${c}`, url: `${WEB_AUDIO_URL}${files.dir}/${files.files[c - 1]}` });
  }
  return {
    tracks,
    note: ref.v1 != null ? 'This recording reads the whole chapter.' : '',
    credit: 'World English Bible read by Winfred W. Henson · Public domain · from eBible.org',
    link: 'https://ebible.org/eng-web/audio/',
  };
}

/** Crossway answers with a redirect to the MP3; only that address is passed on. */
async function esvAudioUrl(ref) {
  const q = new URLSearchParams({ q: books.toQuery(ref) });
  let res;
  try { res = await get(`${ESV_AUDIO_URL}?${q}`, { authorization: `Token ${keys().esv}`, accept: '*/*' }, { redirect: 'manual' }); }
  catch { throw new BibleError('The ESV could not be reached just now.'); }
  if (res.status === 401 || res.status === 403) {
    console.error(`desk: ESV API refused the key (${res.status})`);
    throw new BibleError('The ESV refused this desk’s key.');
  }
  if (res.status === 429) throw new BibleError('The ESV has had too many lookups this hour. Try again later.', 429);
  let to = null;
  if (res.status >= 300 && res.status < 400) {
    try { to = new URL(res.headers.get('location')); } catch { /* handled below */ }
  }
  if (!to || to.protocol !== 'https:' || to.host !== ESV_AUDIO_HOST) throw new BibleError(`The ESV has no audio just now (it said ${res.status}).`);
  return to.href;
}

const plain = (html) => String(html || '')
  .replace(/<\/(p|h\d|li|div)>|<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n').slice(0, 4000);

const aboutCache = new Map();

/** The full copyright information API.Bible asks to be linked beside its text. */
async function about(versionId) {
  const version = await findVersion(versionId);
  if (!version || version.source !== 'ab') throw new BibleError('There is no further copyright information for that translation.', 400);
  const hit = aboutCache.get(version.id);
  if (hit && Date.now() - hit.at < LIST_MS) return hit.value;
  const res = await ab(`bibles/${encodeURIComponent(version.bibleId)}`);
  if (!res.ok) throw new BibleError(`API.Bible said ${res.status}.`);
  const d = (await res.json()).data || {};
  const links = [...String(d.info || '').matchAll(/href="(https?:\/\/[^"\s]{4,200})"/g)].map((m) => m[1]);
  const value = {
    name: clean(d.nameLocal || d.name, 100),
    abbrev: version.abbrev,
    copyright: clean(d.copyright, 2000),
    info: plain(d.info),
    links: [...new Set(links)].slice(0, 6),
  };
  aboutCache.set(version.id, { at: Date.now(), value });
  return value;
}

async function fromEsv(ref) {
  const q = new URLSearchParams({
    q: books.toQuery(ref),
    'include-passage-references': 'false',
    'include-verse-numbers': 'true',
    'include-first-verse-numbers': 'true',
    'include-footnotes': 'false',
    'include-footnote-body': 'false',
    'include-headings': 'true',
    'include-subheadings': 'true',
    'include-surrounding-chapters': 'false',
    'include-surrounding-chapters-below': 'false',
    'include-word-ids': 'false',
    'include-audio-link': 'false',
    'include-short-copyright': 'false',
    'include-copyright': 'false',
    'include-book-titles': 'false',
    'include-chapter-numbers': 'true',
    'include-crossrefs': 'false',
    'include-css-link': 'false',
    'inline-styles': 'false',
    'wrapping-div': 'false',
  });
  let res;
  try { res = await get(`${ESV_URL}?${q}`, { authorization: `Token ${keys().esv}` }); }
  catch { throw new BibleError('The ESV could not be reached just now.'); }
  if (res.status === 401 || res.status === 403) {
    console.error(`desk: ESV API refused the key (${res.status})`);
    throw new BibleError('The ESV refused this desk’s key.');
  }
  if (res.status === 429) throw new BibleError('The ESV has had too many lookups this hour. Try another translation for now.', 429);
  if (!res.ok) throw new BibleError(`The ESV said ${res.status}.`);
  const body = await res.json();
  const html = (body.passages || []).join('\n').trim();
  if (!html) throw new BibleError('The ESV has nothing at that reference.', 404);
  return {
    kind: 'html',
    html: html.slice(0, 400000),
    copyright: 'Scripture quotations are from the ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by Crossway, a publishing ministry of Good News Publishers. Used by permission. All rights reserved.',
    // Crossway asks for a link to esv.org on every page that shows the text.
    link: ESV_LINK,
  };
}

async function fromApiBible(version, ref) {
  const id = books.toId(ref);
  const params = 'content-type=html&fums-version=3&include-notes=false&include-titles=true&include-chapter-numbers=false&include-verse-numbers=true&include-verse-spans=false';
  let res = await ab(`bibles/${encodeURIComponent(version.bibleId)}/passages/${encodeURIComponent(id)}?${params}`);
  // A whole chapter sometimes answers only on the chapters endpoint.
  if (!res.ok && res.status !== 401 && ref.v1 == null && ref.c1 === ref.c2) {
    res = await ab(`bibles/${encodeURIComponent(version.bibleId)}/chapters/${encodeURIComponent(id)}?${params}`);
  }
  if (res.status === 401) {
    console.error('desk: API.Bible refused the key (401)');
    throw new BibleError('API.Bible refused this desk’s key.');
  }
  if (res.status === 403) throw new BibleError(`${version.abbrev} is not included on this desk’s API.Bible key.`, 403);
  if (res.status === 404 || res.status === 400) throw new BibleError(`${version.abbrev} has nothing at ${books.label(ref)}.`, 404);
  if (!res.ok) throw new BibleError(`API.Bible said ${res.status}.`);
  const body = await res.json();
  const html = String((body.data && body.data.content) || '').trim();
  if (!html) throw new BibleError(`${version.abbrev} has nothing at ${books.label(ref)}.`, 404);
  const token = String((body.meta && body.meta.fumsToken) || '');
  return {
    kind: 'html',
    html: html.slice(0, 400000),
    copyright: clean(body.data && body.data.copyright, 1000) || version.name || '',
    // API.Bible's terms: a citation and a visible link to api.bible.
    cite: `${version.abbrev} · ${version.name} · Bible text from API.Bible`,
    link: AB_LINK,
    fums: /^[\w.~+/=-]{8,2000}$/.test(token) ? token : '',
  };
}

async function fromFree(version, ref) {
  // bible-api.com reads "John 3-4" as John 3:4, so whole chapters go one at a time.
  if (ref.v1 == null && ref.c2 !== ref.c1) {
    const parts = [];
    for (let c = ref.c1; c <= ref.c2; c++) parts.push(await fromFree(version, { ...ref, c1: c, c2: c }));
    return { kind: 'verses', verses: parts.flatMap((p) => p.verses), copyright: parts[0].copyright };
  }
  const url = `${FREE_URL}${encodeURIComponent(books.toQuery(ref))}?translation=${version.id}`;
  let res;
  try { res = await get(url); } catch { throw new BibleError('The Bible service could not be reached just now.'); }
  if (res.status === 429) throw new BibleError('Too many lookups in a row. Wait a few seconds and try again.', 429);
  let body = null;
  try { body = await res.json(); } catch { /* handled below */ }
  if (res.status === 404 || (body && body.error && !body.verses)) throw new BibleError(`${version.abbrev} has nothing at ${books.label(ref)}.`, 404);
  if (!res.ok || !body || !Array.isArray(body.verses)) throw new BibleError(`The Bible service said ${res.status}.`);
  return {
    kind: 'verses',
    verses: body.verses.slice(0, 600).map((v) => ({ c: +v.chapter, v: +v.verse, text: clean(v.text, 4000) })),
    copyright: `${body.translation_name || version.name} · ${body.translation_note || 'Public domain'}`,
  };
}

// ---------- word search ----------

const ESV_SEARCH_URL = 'https://api.esv.org/v3/passage/search/';
const SEARCH_MAX = 20;

/** A search hit's reference as the desk's own id, or null. */
function hitRef(reference) {
  const { refs } = books.parse(String(reference || '').replace(/[–—]/g, '-'));
  return refs[0] ? books.toId(refs[0]) : null;
}

/**
 * Verses with these words, from the translation being read: the ESV's own
 * search, or API.Bible's. The KJV and WEB come from bible-api.com, which has
 * no search, so they are searched in the same translation on API.Bible when
 * the key has it. Nothing is kept (the ESV may not be stored at all).
 */
async function search(versionId, q, viewer) {
  const query = clean(q, 120);
  if (query.replace(/[^\p{L}\p{N}]/gu, '').length < 2) throw new BibleError('Type a word or two to search for.', 400);
  let version = await findVersion(versionId);
  if (!version) throw new BibleError('That translation is not available on this desk.', 400);
  let via = '';
  if (version.source === 'free') {
    const twin = (await apiBibleList()).find((v) => v.abbrev === version.abbrev);
    if (!twin) throw new BibleError(`Word search needs the ESV or one of the API.Bible translations; ${version.abbrev} has no search.`, 400);
    version = twin; via = 'API.Bible';
  }
  if (version.source === 'esv') {
    const p = new URLSearchParams({ q: query, 'page-size': String(SEARCH_MAX) });
    let res;
    try { res = await get(`${ESV_SEARCH_URL}?${p}`, { authorization: `Token ${keys().esv}` }); }
    catch { throw new BibleError('The ESV could not be reached just now.'); }
    if (res.status === 429) throw new BibleError('The ESV has had too many lookups this hour. Try another translation for now.', 429);
    if (!res.ok) throw new BibleError(`The ESV said ${res.status}.`);
    const body = await res.json();
    return {
      version: { id: 'esv', abbrev: 'ESV' },
      total: Number(body.total_results) || 0,
      hits: (body.results || []).slice(0, SEARCH_MAX).map((r) => ({ ref: hitRef(r.reference), label: clean(r.reference, 80), text: clean(r.content, 600) })).filter((h) => h.ref),
      copyright: 'Scripture quotations are from the ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by Crossway, a publishing ministry of Good News Publishers. Used by permission. All rights reserved.',
      link: ESV_LINK,
    };
  }
  const p = new URLSearchParams({ query, limit: String(SEARCH_MAX), sort: 'relevance', 'fums-version': '3' });
  const res = await ab(`bibles/${encodeURIComponent(version.bibleId)}/search?${p}`);
  if (res.status === 401) throw new BibleError('API.Bible refused this desk’s key.');
  if (!res.ok) throw new BibleError(`API.Bible said ${res.status}.`);
  const body = await res.json();
  const data = body.data || {};
  const token = String((body.meta && body.meta.fumsToken) || '');
  if (/^[\w.~+/=-]{8,2000}$/.test(token)) reportView(token, viewer);
  const verses = (data.verses || []).map((v) => ({ ref: hitRef(v.reference), label: clean(v.reference, 80), text: clean(String(v.text || '').replace(/<[^>]+>/g, ' '), 600) }));
  const passages = (data.passages || []).map((v) => ({ ref: hitRef(v.reference), label: clean(v.reference, 80), text: clean(String(v.content || '').replace(/<[^>]+>/g, ' '), 600) }));
  return {
    version: { id: version.id, abbrev: version.abbrev },
    total: Number(data.total) || verses.length + passages.length,
    hits: [...verses, ...passages].filter((h) => h.ref).slice(0, SEARCH_MAX),
    cite: `${version.abbrev} · ${version.name} · Bible text from API.Bible${via ? ' (searched there)' : ''}`,
    link: AB_LINK,
  };
}

module.exports = {
  versions, passage, audio, about, search, mediaFor, BibleError, STUDENT_MEDIA,
  _reset: () => { cache.clear(); aboutCache.clear(); abList = null; abHost = null; },
  _setFetch: (fn) => { fetcher = fn || ((...args) => fetch(...args)); },
};
