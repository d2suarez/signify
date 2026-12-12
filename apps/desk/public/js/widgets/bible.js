// ===================================================================
// Widget — Bible
//
// A Bible to read from the front of the room. Type one reference or several
// ("John 3:16, Rom 8:28-30; Ps 23"), or pick a book and chapter, and read it
// on the card, larger, or across the whole screen. A highlighter marks words
// for the class, and every passage and verse opens on Blue Letter Bible for
// the lexicons and commentaries. Every place the passage names (by Classroom
// Atlas's gazetteer and rules) links to that place on the atlas, with the
// passage mapped around it.
//
// Sections told elsewhere too show "Also in …" at their heading
// (js/bible-parallels.js), and a faint dot after a verse number opens its
// cross references (OpenBible.info, CC BY, via server/xrefs.js). People,
// places and unfamiliar terms open Easton's Bible Dictionary (1897) in a
// panel (js/bible-dict.js), and its "Dictionary" button searches it.
//
// The ESV and the World English Bible can be listened to as well, and each
// book on screen offers BibleProject's overview video (js/bible-videos.js).
// Neither contacts anybody until Listen or Play is pressed.
//
// Signed-in only: the text comes through this desk's server (server/bible.js),
// which holds the ESV and API.Bible keys so no classroom browser ever does.
//
// The services' HTML is never put on the page. It is read with DOMParser into
// an inert document, and the reader is rebuilt from its text alone — so a
// passage can carry no script, link or style of anybody else's.
//
// Highlights are kept per translation and verse, by word position
// (`s.marks['<version>|JHN.3.16'] = [[from, to, colour], ...]`), so they come
// back on the same passage whichever way it was looked up — "John 3:16",
// "John 3", or the next-chapter arrow from John 2.
// ===================================================================

(function (Desk) {
  'use strict';

  const { el, icon, toast } = Desk;
  const B = () => window.DeskBible;
  const C = () => window.DeskCompanions;
  const V = () => window.DeskBibleVideos;
  const T = () => window.DeskBibleText;            // public/js/bible-text.js, shared with Classroom Atlas
  const P = () => window.DeskBibleParallels;       // public/js/bible-parallels.js
  const CMP = () => window.DeskBibleCompare;       // public/js/bible-compare.js, side by side
  const M = () => window.DeskBibleMemory;          // public/js/bible-memory.js: Memorise
  const D = () => window.DeskBibleDict;            // public/js/bible-dict.js: Easton's dictionary
  const WS = () => window.DeskBibleWords;          // public/js/bible-words.js: word study + word search
  // public/js/bible-places.js, made from the atlas's gazetteer. A top-level
  // const there, so it is a global name but not on window.
  // eslint-disable-next-line no-undef
  const PLACES = () => (typeof BiblePlaces !== 'undefined' ? BiblePlaces : null);

  const PENS = [
    { key: 'y', name: 'Yellow' },
    { key: 'g', name: 'Green' },
    { key: 'b', name: 'Blue' },
    { key: 'p', name: 'Pink' },
  ];
  const PEN_KEYS = new Set(PENS.map((p) => p.key));
  const THEMES = [
    { key: 'page', name: 'Like the desk' },
    { key: 'paper', name: 'Paper' },
    { key: 'night', name: 'Dark' },
  ];
  const MAX_MARKED_VERSES = 2500;
  const MAX_RECENT = 8;

  // One copy of each passage per page, shared by the card and its big view,
  // so opening the reader larger does not ask the server again.
  const passages = new Map();
  let versionList = null;
  // The card's Full screen button opens the big view and asks it to fill the
  // screen; this is how the one tells the other, inside the same click.
  let fullscreenFor = null;

  function fetchVersions() {
    if (!versionList) {
      versionList = Desk.api.bibleVersions().catch((e) => { versionList = null; throw e; });
    }
    return versionList;
  }

  // Cross references are the same in every translation (server/xrefs.js).
  const xrefCache = new Map();
  function fetchXrefs(refId) {
    if (!xrefCache.has(refId)) {
      xrefCache.set(refId, Desk.api.bibleXrefs(refId).catch((e) => { xrefCache.delete(refId); throw e; }));
      if (xrefCache.size > 200) xrefCache.delete(xrefCache.keys().next().value);
    }
    return xrefCache.get(refId);
  }

  function fetchPassage(version, refId) {
    const key = `${version}|${refId}`;
    if (!passages.has(key)) {
      const p = Desk.api.biblePassage(version, refId).catch((e) => { passages.delete(key); throw e; });
      passages.set(key, p);
      if (passages.size > 200) passages.delete(passages.keys().next().value);
    }
    return passages.get(key);
  }

  // ---------- highlights (pure, tested) ----------

  /** [[from, to, colour]] into { word: colour }. */
  function expand(ranges) {
    const out = {};
    for (const r of ranges || []) {
      if (!Array.isArray(r) || r.length < 3) continue;
      const a = Math.max(0, Math.floor(r[0]));
      const b = Math.min(a + 2000, Math.floor(r[1]));
      if (!PEN_KEYS.has(r[2]) || !Number.isFinite(a) || !Number.isFinite(b)) continue;
      for (let w = a; w <= b; w++) out[w] = r[2];
    }
    return out;
  }

  /** { word: colour } back into the fewest ranges, in order. */
  function compress(words) {
    const keys = Object.keys(words).map(Number).filter(Number.isFinite).sort((x, y) => x - y);
    const out = [];
    for (const w of keys) {
      const last = out[out.length - 1];
      if (last && last[1] === w - 1 && last[2] === words[w]) last[1] = w;
      else out.push([w, w, words[w]]);
    }
    return out;
  }

  /** Colour words from..to (or rub them out, colour null), merging with what is there. */
  function mark(ranges, from, to, colour) {
    const words = expand(ranges);
    const [a, b] = from <= to ? [from, to] : [to, from];
    for (let w = a; w <= b; w++) {
      if (colour) words[w] = colour;
      else delete words[w];
    }
    return compress(words);
  }

  // ---------- the widget ----------

  Desk.widget({
    type: 'bible',
    name: 'Bible',
    blurb: 'Look up verses and chapters, read them full screen, and highlight for the class.',
    icon: 'book',
    category: 'board',
    fills: true,
    students: true,
    size: { w: 5, h: 6 },
    min: { w: 3, h: 4 },
    added: '2026-11-21',
    news: 'Look up several verses at once, read them full screen, and highlight for the class — ESV, NIV and more.',

    _mark: mark,
    _expand: expand,
    _compress: compress,
    _fromVerses: (verses) => T().fromVerses(verses),
    _fromHtml: (html, ref) => T().fromHtml(html, ref),   // browser only: needs DOMParser

    init(s) {
      if (typeof s.query !== 'string') s.query = '';
      s.query = s.query.slice(0, 300);
      if (typeof s.version !== 'string') s.version = '';
      if (typeof s.size !== 'number' || !Number.isFinite(s.size)) s.size = 1;
      s.size = Math.min(3, Math.max(0.6, s.size));
      if (!THEMES.some((t) => t.key === s.theme)) s.theme = 'page';
      if (typeof s.numbers !== 'boolean') s.numbers = true;
      if (typeof s.headings !== 'boolean') s.headings = true;
      if (typeof s.companions !== 'boolean') s.companions = true;
      // Cross-reference markers: on the card and big view unless turned off,
      // off in reading mode unless turned on there.
      if (typeof s.xrefs !== 'boolean') s.xrefs = true;
      if (typeof s.xrefsFull !== 'boolean') s.xrefsFull = false;
      // Read-along spotlight (public/js/bible-spotlight.js), big view and reading mode.
      if (typeof s.spot !== 'boolean') s.spot = false;
      // Dictionary names (js/bible-dict.js), the same: on in the card and big
      // view, off in reading mode, so that stays clean unless asked.
      if (typeof s.dict !== 'boolean') s.dict = true;
      if (typeof s.dictFull !== 'boolean') s.dictFull = false;
      // A companion book open in the card: { c, r } a commentary on a
      // passage, or { c, b, n } a chapter of a book. Never Bible text.
      const rd = s.read && typeof s.read === 'object' ? s.read : null;
      const REF = /^[1-3A-Z]{3}\.\d{1,3}(\.\d{1,3})?(-[1-3A-Z]{3}\.\d{1,3}(\.\d{1,3})?)?$/;
      if (rd && /^[a-z]{2,12}$/.test(rd.c) && typeof rd.r === 'string' && REF.test(rd.r)) s.read = { c: rd.c, r: rd.r };
      else if (rd && /^[a-z]{2,12}$/.test(rd.c) && /^[A-Z]{2,8}$/.test(rd.b) && Number.isInteger(rd.n) && rd.n >= 0 && rd.n < 2000) s.read = { c: rd.c, b: rd.b, n: rd.n };
      else s.read = null;
      if (!s.marks || typeof s.marks !== 'object' || Array.isArray(s.marks)) s.marks = {};
      for (const [k, v] of Object.entries(s.marks)) {
        if (!/^[\w-]{1,80}\|[1-3A-Z]{3}\.\d{1,3}\.\d{1,3}$/.test(k) || !Array.isArray(v)) { delete s.marks[k]; continue; }
        const tidy = compress(expand(v));
        if (tidy.length) s.marks[k] = tidy; else delete s.marks[k];
      }
      // Translations shown beside s.version (bible-compare.js): up to two.
      s.compare = CMP() ? CMP().tidy(s.compare) : [];
      if (!Array.isArray(s.recent)) s.recent = [];
      s.recent = s.recent.filter((q) => typeof q === 'string' && q.trim()).map((q) => q.slice(0, 120)).slice(0, MAX_RECENT);
    },

    holdsContent: (s) => (Object.keys(s.marks || {}).length ? 'Your highlights go with it.' : ''),

    mount(ctx) {
      const s = ctx.state;
      let versions = null;           // { versions, default, keys }
      let shown = [];                // [{ ref, data|error }]
      let pen = null;                // a PEN key, 'erase', or null
      let picking = null;            // null, 'books', a book code, or a companion shelf ('comm:clarke', 'book:bunyan:PILG'…)
      let found = null;              // a word search: { q, bible, comp } — in memory only (the ESV may not be kept)
      let readSeq = 0;
      let loadSeq = 0;
      let loading = false;
      let words = [];                // every word on the page, in order
      let drag = null;
      // Companion books (Ellen G. White, Adam Clarke, John Bunyan, Oswald
      // Chambers): a school decides per author and role in Signify ID whether
      // they are offered; off for students unless the school turns them on.
      // Never part of the Bible text, never highlighted, always labelled as
      // not Scripture.
      // Each author is a switch of its own (`companions-egw`, …); a school
      // that turns one off for every role hides it from its whole campus.
      const companionIds = C() && ctx.me ? C().allowedFrom(ctx.me.tools) : [];
      const companionsOn = companionIds.length > 0;

      let xrOpen = null;             // { btn, node } — the cross references open under a verse
      let player = null;             // { key, node, audio } — the one recording open
      let playing = null;            // the id of the overview video open
      const docs = [];               // document listeners to take down
      const on = (target, type, fn, opts) => { target.addEventListener(type, fn, opts); docs.push(() => target.removeEventListener(type, fn, opts)); };

      // ----- the frame -----
      const query = el('input.input.bib-q', {
        type: 'search', maxlength: 300, value: s.query, enterkeyhint: 'search',
        placeholder: 'John 3:16, Rom 8:28-30; Ps 23',
        'aria-label': 'Bible references, separated by commas',
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); go(query.value); } },
      });
      const versionSel = el('select.input.bib-ver', { 'aria-label': 'Translation', onchange: () => { s.version = versionSel.value; ctx.save(); if (cmp) cmp.refresh(); lookup(); } });
      const goBtn = el('button.btn.btn--small.bib-go', { title: 'Look it up', onclick: () => go(query.value) }, 'Go');

      const tools = el('div.bib-tools');
      const picker = el('div.bib-picker', { hidden: true });
      const reader = el('div.bib-read', { tabindex: '0' });
      const stage = el('div.bib-video-stage', { hidden: true });
      reader.append(stage);
      const comp = el('div.bib-compread', { hidden: true });
      const status = el('p.bib-status', { 'aria-live': 'polite' });
      const recent = el('div.bib-recent');

      // "+ Compare": the same passage in two or three translations, side by side.
      const cmp = CMP() ? CMP().control({
        el, s, versions: () => (versions ? versions.versions : []), main: () => s.version,
        change: () => { ctx.save(); lookup(); },
      }) : null;
      const comparing = () => (cmp && versions ? cmp.chosen() : []);

      const wrap = el('div.bib', { 'data-theme': s.theme }, [
        el('div.bib-bar', {}, [query, versionSel, cmp && cmp.button, goBtn].filter(Boolean)),
        cmp && cmp.panel,
        ctx.expanded ? recent : null,
        tools,
        status,
        picker,
        comp,
        reader,
      ].filter(Boolean));
      ctx.root.append(wrap);
      if (cmp) cmp.refresh();

      // Saved lessons (js/bible-lessons.js): not on a desk opened from Schoology.
      const L = window.DeskBibleLessons && !(ctx.me && ctx.me.lti) ? window.DeskBibleLessons.attach({
        el, s, B, save: () => ctx.save(),
        setVersion: (v) => { if (!versions || versions.versions.some((x) => x.id === v)) { s.version = v; versionSel.value = v; } },
        show: (q) => go(q),
        redraw: () => { drawTools(); drawReader(); },
        panelOpen: () => picking === 'lessons',
        openPanel: () => { picking = 'lessons'; drawPicker(); drawTools(); },
        closePanel: () => { picking = null; drawPicker(); drawTools(); },
        refs: () => (shown.length ? shown.map((x) => x.ref) : B().parse(s.query).refs),
        abbrev: () => abbrev(),
        versionName: (id) => { const v = versions && versions.versions.find((x) => x.id === id); return v ? v.name : id.toUpperCase(); },
      }) : null;
      if (L) wrap.insertBefore(L.bar, picker);
      const dict = D() ? D().panel({ Desk, wrap, reader, openRef: (r) => openRef(r) }) : null;

      const ws = WS() ? WS().mount({
        wrap, reader, open: (label) => go(label),
        book: () => (shown[0] ? shown[0].ref.code : null),
        onStudy: (on) => { if (on && pen) setPen(null); else drawTools(); },
        onPanel: () => drawTools(),
      }) : null;
      if (ws) wrap.insertBefore(ws.panel, reader);

      const applySize = () => wrap.style.setProperty('--bib-scale', String(s.size));
      applySize();

      // ----- versions -----
      async function loadVersions() {
        try {
          versions = await fetchVersions();
        } catch (e) {
          versions = { versions: [{ id: 'kjv', abbrev: 'KJV', name: 'King James Version' }], default: 'kjv', keys: {} };
          status.textContent = e.message || 'Could not load the translations.';
        }
        const ids = new Set(versions.versions.map((v) => v.id));
        if (!ids.has(s.version)) s.version = versions.default;
        Desk.clear(versionSel);
        for (const v of versions.versions) {
          versionSel.append(el('option', { value: v.id, text: v.abbrev, title: v.name }));
        }
        versionSel.value = s.version;
        if (cmp) cmp.refresh();
      }

      const abbrev = () => {
        const v = versions && versions.versions.find((x) => x.id === s.version);
        return v ? v.abbrev : s.version.toUpperCase();
      };

      // ----- looking up -----
      function go(text) {
        s.query = String(text || '').trim().slice(0, 300);
        query.value = s.query;
        if (s.query) {
          s.recent = [s.query, ...s.recent.filter((q) => q.toLowerCase() !== s.query.toLowerCase())].slice(0, MAX_RECENT);
        }
        picking = null;
        if (s.read) { s.read = null; drawComp(); }
        ctx.save();
        lookup();
      }

      function openRef(ref) { go(B().label(ref)); }

      async function lookup() {
        const mine = ++loadSeq;
        drawPicker();
        if (!s.query) {
          shown = [];
          loading = false;
          status.textContent = '';
          drawTools();
          drawReader();
          return;
        }
        if (!versions) await loadVersions();
        if (mine !== loadSeq) return;
        const { refs, errors } = B().parse(s.query);
        found = null;
        if (!refs.length && /\p{L}{2}/u.test(s.query)) { await searchWords(mine); return; }
        loading = true;
        status.textContent = errors.join(' ');
        drawTools();
        if (!refs.length) { shown = []; loading = false; drawReader(); return; }
        drawReader();
        const version = s.version;
        const extra = comparing();
        // The ESV may not be kept: only the passages on screen stay in memory.
        const wanted = new Set(refs.flatMap((r) => [version, ...extra].map((v) => `${v}|${B().toId(r)}`)));
        // API.Bible's text is let go too, so that coming back to it asks the
        // server again and the view is reported (server/bible.js).
        for (const k of [...passages.keys()]) if (/^(esv|ab-)/.test(k) && !wanted.has(k)) passages.delete(k);
        const got = await Promise.all(refs.map((ref) => Promise.all([
          fetchPassage(version, B().toId(ref)),
          fetchXrefs(B().toId(ref)).catch(() => null),      // without them the passage still reads
          Promise.all(extra.map((v) => fetchPassage(v, B().toId(ref)).then((d) => ({ data: d }), (e) => ({ error: e.message || 'Could not load that passage.' })))),
        ]).then(([data, xr, more]) => ({ ref, data, xr, more, cmp: extra }), (e) => ({ ref, error: e.message || 'Could not load that passage.', cmp: extra }))));
        if (mine !== loadSeq) return;
        shown = got;
        loading = false;
        drawTools();
        drawReader();
        reader.scrollTop = 0;
      }

      // ----- the toolbar -----
      const tbtn = (name, title, onclick, extra = {}) => el('button.icon-btn.bib-tbtn', {
        title, 'aria-label': title, svg: icon(name, 18), onclick, ...extra,
      });

      function chapterSpan() {
        const refs = shown.length ? shown.map((x) => x.ref) : [];
        if (!refs.length) return null;
        return { first: refs[0], last: refs[refs.length - 1] };
      }

      function drawTools() {
        Desk.clear(tools);
        const span = chapterSpan();
        const prev = span && B().adjacent(span.first.code, span.first.c1, -1);
        const next = span && B().adjacent(span.last.code, span.last.c2, +1);
        const single = shown.length === 1 && shown[0].ref.v1 != null ? shown[0].ref : null;

        const books = el('button.btn.btn--small.bib-books', {
          'aria-expanded': picking ? 'true' : 'false',
          onclick: () => { picking = picking ? null : 'books'; drawPicker(); drawTools(); },
        }, [el('span', { svg: icon('book', 15) }), ' Books']);

        const nav = el('span.bib-group', {}, [
          tbtn('chevron', prev ? `Back to ${B().label(prev)}` : 'Previous chapter', () => prev && openRef(prev), { disabled: !prev, class: 'bib-prev' }),
          tbtn('chevron', next ? `On to ${B().label(next)}` : 'Next chapter', () => next && openRef(next), { disabled: !next, class: 'bib-next' }),
          single ? el('button.btn.btn--small', {
            title: `Read all of ${B().bookOf(single).name} ${single.c1}`,
            onclick: () => openRef({ code: single.code, c1: single.c1, v1: null, c2: single.c2, v2: null }),
          }, 'Whole chapter') : null,
        ].filter(Boolean));

        const size = el('span.bib-group', {}, [
          el('button.icon-btn.bib-tbtn.bib-size', { title: 'Smaller text', 'aria-label': 'Smaller text', onclick: () => resize(1 / 1.15) }, 'A−'),
          el('button.icon-btn.bib-tbtn.bib-size', { title: 'Larger text', 'aria-label': 'Larger text', onclick: () => resize(1.15) }, 'A+'),
        ]);

        const pens = el('span.bib-group.bib-pens', { role: 'group', 'aria-label': 'Highlighter' }, [
          ...PENS.map((p) => el(`button.bib-pen.bib-pen--${p.key}`, {
            title: `${p.name} highlighter`, 'aria-label': `${p.name} highlighter`, 'aria-pressed': pen === p.key ? 'true' : 'false',
            onclick: () => setPen(pen === p.key ? null : p.key),
          })),
          el('button.icon-btn.bib-tbtn.bib-erase', {
            title: 'Rub out highlights', 'aria-label': 'Rub out highlights', 'aria-pressed': pen === 'erase' ? 'true' : 'false',
            svg: eraser, onclick: () => setPen(pen === 'erase' ? null : 'erase'),
          }),
        ]);

        const theme = THEMES.find((t) => t.key === s.theme);
        const view = el('span.bib-group', {}, [
          el('button.btn.btn--small', {
            title: 'Change the page colour',
            onclick: () => {
              const i = THEMES.findIndex((t) => t.key === s.theme);
              s.theme = THEMES[(i + 1) % THEMES.length].key;
              wrap.dataset.theme = s.theme;
              ctx.save();
              drawTools();
            },
          }, theme.name),
          ctx.expanded ? el('button.btn.btn--small', {
            'aria-pressed': s.numbers ? 'true' : 'false',
            onclick: () => { s.numbers = !s.numbers; ctx.save(); drawTools(); drawReader(); },
          }, 'Verse numbers') : null,
          ctx.expanded ? el('button.btn.btn--small', {
            'aria-pressed': s.headings ? 'true' : 'false',
            onclick: () => { s.headings = !s.headings; ctx.save(); drawTools(); drawReader(); },
          }, 'Headings') : null,
          ctx.expanded ? el('button.btn.btn--small.bib-xr-toggle', {
            'aria-pressed': xrOn() ? 'true' : 'false',
            title: full ? 'Show or hide the cross-reference markers in reading mode' : 'Show or hide the cross-reference markers beside verses',
            onclick: () => { if (full) s.xrefsFull = !s.xrefsFull; else s.xrefs = !s.xrefs; ctx.save(); applyXr(); drawTools(); },
          }, 'Cross references') : null,
          spot ? el('button.btn.btn--small.bib-spot-toggle', {
            'aria-pressed': s.spot ? 'true' : 'false',
            title: 'Light one verse at a time for reading aloud (→ or a clicker for the next)',
            onclick: () => { s.spot = !s.spot; ctx.save(); drawTools(); spot.toggled(); },
          }, 'Spotlight') : null,
          dict && ctx.expanded ? el('button.btn.btn--small.bib-dict-toggle', {
            'aria-pressed': dictOn() ? 'true' : 'false',
            title: full ? 'Mark the people, places and terms the dictionary explains, in reading mode' : 'Mark the people, places and terms the dictionary explains',
            onclick: () => { if (full) s.dictFull = !s.dictFull; else s.dict = !s.dict; ctx.save(); applyXr(); drawTools(); },
          }, 'Dictionary names') : null,
          companionsOn && ctx.expanded ? el('button.btn.btn--small.bib-comp-toggle', {
            'aria-pressed': s.companions ? 'true' : 'false',
            title: 'Show or hide the companion-reading box under the passage (not Scripture)',
            onclick: () => { s.companions = !s.companions; ctx.save(); drawTools(); drawReader(); },
          }, 'Companion reading') : null,
        ].filter(Boolean));

        const out = el('span.bib-group.bib-out', {}, [
          span ? el('a.btn.btn--small.bib-blb', {
            href: B().blbUrl(span.first, abbrev()), target: '_blank', rel: 'noopener noreferrer',
            title: 'Open on Blue Letter Bible',
          }, [el('span', { svg: icon('external', 14) }), ' Blue Letter Bible']) : null,
          span ? el('a.btn.btn--small.bib-maps', {
            href: B().mapsUrl(span.first), target: '_blank', rel: 'noopener noreferrer',
            title: `Show the places in ${B().label(span.first)} on Classroom Atlas`,
          }, [el('span', { svg: icon('external', 14) }), ' Maps']) : null,
          ...overviews().map(videoButton),
          memory ? memory.button() : null,
          dict ? el('button.btn.btn--small.bib-dict-open', { type: 'button', title: 'Look something up in the Bible dictionary', onclick: () => dict.openSearch() }, 'Dictionary') : null,
          tbtn(isFull() ? 'collapse' : 'expand', isFull() ? 'Leave full screen (Esc)' : 'Read full screen', toggleFull),
        ].filter(Boolean));

        Desk.append(tools, books, L ? L.button() : null, nav, size, pens, view, ws ? el('span.bib-group.bws-tools', {}, [ws.studyButton(), ws.searchButton()]) : null, out);

        if (ctx.expanded) {
          Desk.clear(recent);
          for (const q of s.recent) {
            recent.append(el('button.chip.bib-chip', { onclick: () => go(q), title: `Look up ${q}` }, q));
          }
          recent.hidden = !s.recent.length;
        }
      }

      const eraser = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 21-4-4a2 2 0 0 1 0-2.8L13.2 4a2 2 0 0 1 2.8 0l4 4a2 2 0 0 1 0 2.8L10 21z"/><path d="M21 21H7M8.5 8.5l7 7"/></svg>';

      function resize(by) {
        s.size = Math.round(Math.min(3, Math.max(0.6, s.size * by)) * 100) / 100;
        applySize();
        ctx.save();
      }

      function setPen(next) {
        pen = next;
        if (pen && ws && ws.study()) ws.setStudy(false);
        wrap.classList.toggle('is-pen', !!pen);
        wrap.dataset.pen = pen || '';
        drawTools();
      }

      // ----- full screen -----
      // Reading mode fills the window by itself, and asks the browser for the
      // whole screen on top — which it is allowed to refuse (inside a frame,
      // say) without the button doing nothing. Same idea as the desk's Present.
      let full = false;
      const isFull = () => full;
      function setFull(onOff) {
        full = onOff;
        wrap.classList.toggle('is-full', onOff);
        applyXr();
        drawTools();
        if (onOff) {
          if (wrap.requestFullscreen) wrap.requestFullscreen().catch(() => {});
          reader.focus({ preventScroll: true });
        } else if (document.fullscreenElement === wrap) {
          document.exitFullscreen().catch(() => {});
        }
      }
      function toggleFull() {
        if (!ctx.expanded) {
          // Into the big view first, which goes straight into reading mode.
          fullscreenFor = ctx.item && ctx.item.id;
          if (ctx.expand) ctx.expand();
          return;
        }
        setFull(!full);
      }
      // Esc out of the browser's full screen leaves reading mode too.
      on(document, 'fullscreenchange', () => { if (full && document.fullscreenElement !== wrap) setFull(false); });
      // Esc in reading mode steps back to the big view, not all the way out
      // to the desk: caught on the way down, before the big view hears it.
      on(window, 'keydown', (e) => {
        if (xrOpen && e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closeXr(); return; }
        if (dict && dict.isOpen() && e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); dict.close(); return; }
        if (ws && e.key === 'Escape' && ws.escape()) { e.stopPropagation(); e.preventDefault(); return; }
        if (full && e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); setFull(false); }
      }, true);

      // ----- picking a book and chapter -----
      function drawPicker() {
        Desk.clear(picker);
        const empty = !s.query;
        const mode = picking || (empty && !s.read ? 'books' : null);
        picker.hidden = !mode;
        if (picking || s.read) closeVideo();        // not left playing out of sight
        reader.hidden = !!picking || !!s.read;
        comp.hidden = !!picking || !s.read;
        if (!mode) return;
        if (/^(comm|book|links):/.test(mode)) { drawShelf(mode); return; }
        if (mode === 'lessons') { L.drawPanel(picker); return; }

        if (mode === 'books') {
          for (const testament of ['old', 'new']) {
            picker.append(el('p.bib-pick-head', { text: testament === 'old' ? 'Old Testament' : 'New Testament' }));
            picker.append(el('div.bib-grid.bib-grid--books', {}, B().BOOKS.filter((b) => b.testament === testament).map((b) => el('button.bib-cell', {
              title: b.name,
              onclick: () => {
                if (b.chapters === 1) { openRef({ code: b.code, c1: 1, v1: null, c2: 1, v2: null }); return; }
                picking = b.code; drawPicker(); drawTools();
              },
            }, b.short))));
          }
          if (companionsOn) drawCommentaries();
          if (empty) picker.append(el('p.hint', { text: 'Or type references above — several at once, separated by commas — or words to search for.' }));
          return;
        }

        const book = B().BY_CODE.get(mode);
        picker.append(el('div.bib-pick-top', {}, [
          el('button.btn.btn--small', { onclick: () => { picking = 'books'; drawPicker(); } }, '← Books'),
          el('p.bib-pick-head', { text: book.name }),
        ]));
        const cells = [];
        for (let c = 1; c <= book.chapters; c++) {
          cells.push(el('button.bib-cell.bib-cell--num', { onclick: () => openRef({ code: book.code, c1: c, v1: null, c2: c, v2: null }) }, String(c)));
        }
        picker.append(el('div.bib-grid.bib-grid--chapters', {}, cells));
      }

      // ----- companion books: the shelf under Books, reading them here, search -----
      const colOf = (id) => C().COLLECTIONS.find((c) => c.id === id && companionIds.includes(c.id)) || null;
      const back = (to, label) => el('button.btn.btn--small', { onclick: () => { picking = to; drawPicker(); drawTools(); } }, label);
      const paras = (text) => String(text || '').split('\n\n').map((p) => {
        const node = el('p');
        p.split('\n').forEach((line, i) => { if (i) node.append(el('br')); node.append(document.createTextNode(line)); });
        return node;
      });
      const notScripture = () => [
        el('p.bib-comp-tag', {}, [el('span', { svg: icon('book', 15) }), ' Companion reading']),
        el('p.bib-comp-note', {}, [el('strong', { text: 'Not Scripture.' }), ' Read alongside the Bible and tested by it.']),
      ];

      /** Under the Bible's own books: the commentaries and books, set apart. */
      function drawCommentaries() {
        const shelf = el('div.bib-shelf');
        for (const col of C().COLLECTIONS.filter((c) => companionIds.includes(c.id))) {
          for (const bk of C().books.filter((b) => b.collection === col)) {
            const kids = [el('span.bib-shelf-title', { text: bk.title }), el('span.bib-shelf-by', { text: `${col.name} · ${bk.year}` })];
            const kind = col.perChapter ? `comm:${col.id}` : bk.local ? `book:${col.id}:${bk.code}` : bk.chapters.length ? `links:${col.id}:${bk.code}` : null;
            shelf.append(kind
              ? el('button.bib-shelf-item', { onclick: () => { picking = kind; drawPicker(); drawTools(); } }, kids)
              : el('a.bib-shelf-item', { href: bk.url, target: '_blank', rel: 'noopener noreferrer', title: `Open on ${col.source.name}` }, kids));
          }
        }
        picker.append(el('section.bib-comp.bib-comp--shelf', {}, [
          el('p.bib-pick-head', { text: 'Bible Commentaries' }),
          el('p.bib-comp-note', {}, [el('strong', { text: 'Not Scripture.' }), ' Commentaries and other books read alongside the Bible and tested by it.']),
          shelf,
        ]));
      }

      function drawShelf(mode) {
        const [kind, id, code] = mode.split(':');
        const col = colOf(id);
        if (!col) { picking = 'books'; drawPicker(); return; }
        if (kind === 'comm' && !code) {
          picker.append(el('div.bib-pick-top', {}, [back('books', '← Books'), el('p.bib-pick-head', { text: `${col.name}: ${col.books[0][2]}` })]));
          picker.append(el('div.bib-grid.bib-grid--books', {}, B().BOOKS.filter((b) => !col.covers || col.covers(b)).map((b) => el('button.bib-cell', {
            title: b.name,
            onclick: () => { if (b.chapters === 1) openRead({ c: id, r: `${b.code}.1` }); else { picking = `comm:${id}:${b.code}`; drawPicker(); } },
          }, b.short))));
          return;
        }
        if (kind === 'comm') {
          const b = B().BY_CODE.get(code);
          picker.append(el('div.bib-pick-top', {}, [back(`comm:${id}`, '← Books'), el('p.bib-pick-head', { text: `${col.name} on ${b.name}` })]));
          const cells = [];
          for (let c = 1; c <= b.chapters; c++) cells.push(el('button.bib-cell.bib-cell--num', { onclick: () => openRead({ c: id, r: `${code}.${c}` }) }, String(c)));
          picker.append(el('div.bib-grid.bib-grid--chapters', {}, cells));
          return;
        }
        const bk = C().books.find((b) => b.collection === col && b.code === code);
        if (!bk) { picking = 'books'; drawPicker(); return; }
        picker.append(el('div.bib-pick-top', {}, [back('books', '← Books'), el('p.bib-pick-head', { text: bk.title })]));
        const list = el('ul.bib-comp-list.bib-comp-chapters');
        picker.append(list);
        if (kind === 'links') {
          for (const ch of bk.chapters) {
            list.append(el('li', {}, [el('a.bib-comp-link', { href: C().readUrl(ch), target: '_blank', rel: 'noopener noreferrer' }, [
              el('span.bib-comp-ch', { text: C().chapterLabel(ch) }),
              ch.based ? el('span.bib-comp-on', { text: `On ${C().basedLabel(ch)}` }) : null,
            ].filter(Boolean))]));
          }
          picker.append(el('p.bib-comp-src', { text: `Opens on ${col.source.name}, where this book is published.` }));
          return;
        }
        list.append(el('li.bib-wait', { text: 'Loading…' }));
        Desk.api.companionBook(id, code).then((d) => {
          if (picking !== mode) return;
          Desk.clear(list);
          for (const ch of d.chapters) {
            list.append(el('li', {}, [el('button.bib-comp-link', { onclick: () => openRead({ c: id, b: code, n: ch.n }) }, [
              el('span.bib-comp-ch', { text: ch.title }),
              ch.based ? el('span.bib-comp-on', { text: ch.based }) : null,
            ].filter(Boolean))]));
          }
        }, (e) => { Desk.clear(list); list.append(el('li.bib-error', { text: e.message || 'Could not load that book.' })); });
      }

      function openRead(spec) {
        s.read = spec;
        picking = null;
        ctx.save();
        drawPicker();
        drawTools();
        drawComp();
        comp.scrollTop = 0;
      }

      function closeRead() {
        s.read = null;
        ctx.save();
        drawPicker();
        drawTools();
        drawComp();
      }

      /** A companion book open in the card: dashed, labelled, never mixed with the Bible text. */
      function drawComp() {
        Desk.clear(comp);
        const col = s.read && colOf(s.read.c);
        if (s.read && !col) { s.read = null; }
        comp.hidden = !!picking || !s.read;
        if (picking || s.read) closeVideo();        // not left playing out of sight
        reader.hidden = !!picking || !!s.read;
        if (!s.read) return;
        const seq = ++readSeq;
        const body = el('div.bib-comp-body', {}, [el('p.bib-wait', { text: 'Loading…' })]);
        const nav = el('div.bib-comp-nav');
        comp.append(el('div.bib-comp-readtop', {}, [
          el('button.btn.btn--small', { onclick: closeRead }, s.query ? '← Back to the Bible' : '← Bible'),
        ]));
        comp.append(el('article.bib-comp.bib-comp--read', {}, [...notScripture(), el('p.bib-comp-author', { text: C().authorLabel(col) }), body, nav]));
        const fail = (e) => { if (seq !== readSeq) return; Desk.clear(body); body.append(el('p.bib-error', { text: e.message || 'Could not load that.' })); };
        if (s.read.r) {
          const ref = B().fromId(s.read.r);
          Desk.api.companionNotes(col.id, s.read.r).then((d) => {
            if (seq !== readSeq) return;
            Desk.clear(body);
            body.append(el('h3.bib-comp-title', { text: `${col.name} on ${d.label}` }));
            const many = new Set(d.notes.map((n) => n.c)).size > 1;
            if (!d.notes.length) body.append(el('p.bib-comp-none', { text: `${col.name} has no note on ${d.label}.` }));
            for (const n of d.notes) {
              const at = n.v === 0 ? `On chapter ${n.c}` : `${many ? `${n.c}:` : 'Verse '}${n.v}${n.to > n.v ? `–${n.to}` : ''}`;
              body.append(el('h4.bib-comp-at', { text: n.v !== 0 && n.to > n.v && !many ? at.replace('Verse ', 'Verses ') : at }));
              body.append(...paras(n.text));
            }
            if (d.cut) body.append(el('p.bib-comp-src', {}, ['There is more than fits here: ', el('a', { href: d.link, target: '_blank', rel: 'noopener noreferrer', text: `read on on ${col.source.name}` }), '.']));
            const bible = ref && B().bookOf(ref);
            const step = (dir) => {
              const c = ref.c1 + dir;
              return bible && c >= 1 && c <= bible.chapters ? el('button.btn.btn--small', { onclick: () => openRead({ c: col.id, r: `${ref.code}.${c}` }) }, dir < 0 ? `← ${bible.name} ${c}` : `${bible.name} ${c} →`) : null;
            };
            nav.append(...[step(-1),
              el('button.btn.btn--small', { onclick: () => { s.read = null; go(d.label); } }, `Read ${d.label} in the Bible`),
              step(1)].filter(Boolean));
          }, fail);
          return;
        }
        Desk.api.companionBook(col.id, s.read.b, s.read.n).then((d) => {
          if (seq !== readSeq) return;
          Desk.clear(body);
          const meta = C().books.find((b) => b.collection === col && b.code === d.code);
          body.append(el('h3.bib-comp-title', { text: d.chapter.title }),
            el('p.bib-comp-src', { text: `${d.title}${meta && meta.textFrom ? ` · Text: ${meta.textFrom}.` : ''}` }));
          body.append(...paras(d.chapter.text));
          const to = (n, label) => (n >= 0 && n < d.of ? el('button.btn.btn--small', { onclick: () => openRead({ c: col.id, b: d.code, n }) }, label) : null);
          nav.append(...[to(d.n - 1, '← Before'),
            el('button.btn.btn--small', { onclick: () => { picking = `book:${col.id}:${d.code}`; drawPicker(); } }, 'All chapters'),
            d.chapter.based ? el('button.btn.btn--small', { onclick: () => { s.read = null; go(d.chapter.based); } }, `Read ${d.chapter.based}`) : null,
            to(d.n + 1, 'Next →')].filter(Boolean));
        }, fail);
      }

      /** Words rather than references: the Bible first, the companion books under it. */
      async function searchWords(mine) {
        const q = s.query;
        shown = [];
        loading = true;
        status.textContent = '';
        drawTools();
        drawReader();
        const [bible, comps] = await Promise.allSettled([
          Desk.api.bibleSearch(s.version, q),
          companionsOn ? Desk.api.companionSearch(q) : Promise.resolve(null),
        ]);
        if (mine !== loadSeq) return;
        found = { q, bible, comps };
        loading = false;
        drawTools();
        drawReader();
        reader.scrollTop = 0;
      }

      function drawFound() {
        const { q, bible, comps } = found;
        const sec = el('section.bib-pass.bib-found');
        sec.append(el('header.bib-pass-head', {}, [el('h3.bib-ref', { text: `“${q}” in the Bible` }),
          bible.status === 'fulfilled' ? el('span.bib-ver-tag', { text: bible.value.version.abbrev }) : null].filter(Boolean)));
        if (bible.status === 'rejected') sec.append(el('p.bib-error', { text: bible.reason && bible.reason.message ? bible.reason.message : 'The search did not work just now.' }));
        else {
          const r = bible.value;
          sec.append(el('p.bib-found-count', { text: r.total ? `${r.total} found${r.total > r.hits.length ? `; the first ${r.hits.length} are here` : ''}.` : 'Nothing found.' }));
          const list = el('ul.bib-found-list');
          for (const h of r.hits) {
            list.append(el('li', {}, [el('button.bib-found-hit', { onclick: () => go(h.label) }, [
              el('span.bib-found-ref', { text: h.label }), el('span.bib-found-text', { text: h.text }),
            ])]));
          }
          sec.append(list);
          if (ws) sec.append(el('p.bws-found-more', {}, [el('button.btn.btn--small', { type: 'button', onclick: () => ws.openSearch(q) }, `“${q}” by the Hebrew and Greek words behind it`)]));
          if (r.copyright || r.cite) sec.append(el('p.bib-copy', {}, [r.cite || r.copyright, ' ', r.link ? el('a', { href: r.link, target: '_blank', rel: 'noopener noreferrer', text: r.link.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '') }) : null].filter(Boolean)));
        }
        reader.append(sec);
        if (!companionsOn || !s.companions) return;
        const box = el('aside.bib-comp', { 'aria-label': 'Companion reading, not Scripture' }, notScripture());
        if (comps.status === 'rejected') box.append(el('p.bib-error', { text: comps.reason && comps.reason.message ? comps.reason.message : 'The search did not work just now.' }));
        else if (!comps.value || !comps.value.results.length) box.append(el('p.bib-comp-none', { text: `Nothing in the companion books has “${q}”.` }));
        else {
          for (const g of comps.value.results) {
            const col = colOf(g.collection);
            if (!col) continue;
            const list = el('ul.bib-comp-list');
            for (const h of g.hits) {
              list.append(el('li', {}, [el('button.bib-comp-link', {
                onclick: () => openRead(h.kind === 'notes' ? { c: col.id, r: h.ref } : { c: col.id, b: h.code, n: h.n }),
              }, [el('span.bib-comp-book', { text: h.label }), el('span.bib-comp-on', { text: h.snippet })])]));
            }
            box.append(el('section.bib-comp-group', {}, [
              el('p.bib-comp-author', { text: `${C().authorLabel(col)}${g.total > g.hits.length ? ` · ${g.total} found, the best ${g.hits.length} here` : ''}` }),
              list,
            ]));
          }
        }
        reader.append(box);
      }

      // ----- the reader -----
      function drawReader() {
        if (playing && !loading && !overviews().some((v) => v.id === playing)) closeVideo();
        // The video's stage stays where it is while the page is redrawn under
        // it: taking an iframe out and putting it back would start it again.
        for (const n of [...reader.childNodes]) if (n !== stage) n.remove();
        xrOpen = null;
        if (ws) { ws.close(); ws.refreshScopes(); }
        if (stage.parentNode !== reader) reader.prepend(stage);
        words = [];
        if (loading) { reader.append(el('p.bib-wait', { text: 'Looking it up…' })); return; }
        if (!s.query) return;
        if (found) { drawFound(); return; }
        if (!shown.length) return;
        if (shown[0].cmp && shown[0].cmp.length && CMP()) { drawCompare(); return; }

        const cites = new Map();     // translation id -> its citation, for API.Bible
        let heard = false;
        const copyrights = new Set();
        const links = new Set();
        // Crossway's page limit: no more than 500 ESV verses, or half of any
        // book, on one page. Passages past it are named but not shown.
        let esvVerses = 0;
        const esvChapters = new Map();
        let xrCredit = null;
        for (const { ref, data, error, xr } of shown) {
          const book = B().bookOf(ref);
          const section = el('section.bib-pass');
          const audioKey = data && canHear(data.version.id) ? `${data.version.id}|${B().toId(ref)}` : null;
          section.append(el('header.bib-pass-head', {}, [
            el('h3.bib-ref', { text: B().label(ref) }),
            el('span.bib-ver-tag', { text: data ? data.version.abbrev : abbrev() }),
            audioKey ? el('button.btn.btn--small.bib-listen', {
              title: `Listen to ${B().label(ref)}`,
              'aria-pressed': player && player.key === audioKey ? 'true' : 'false',
              onclick: (e) => listen(audioKey, data.version.id, ref, e.currentTarget),
            }, [el('span', { svg: icon('play', 13) }), ' Listen']) : null,
          ].filter(Boolean)));
          if (audioKey && player && player.key === audioKey && !heard) { section.append(player.node); heard = true; }
          const lessonNote = L && L.passageNote(ref);
          if (lessonNote) section.append(lessonNote);
          if (error) {
            section.append(el('p.bib-error', { text: error }));
            reader.append(section);
            continue;
          }
          let blocks;
          try { blocks = data.kind === 'html' ? T().fromHtml(data.html, ref) : T().fromVerses(data.verses); }
          catch (e) { console.error(e); blocks = []; }
          // The places this passage names, by Classroom Atlas's own rules, so
          // a linked word is exactly a pin the atlas will draw.
          T().findPlaces(blocks, PLACES());
          if (D()) D().find(blocks);
          if (data.version.id === 'esv') {
            const verses = new Set();
            const chs = esvChapters.get(ref.code) || new Set();
            for (const b of blocks) for (const p of b.pieces || []) if (p.num) { verses.add(`${p.c}.${p.v}`); chs.add(p.c); }
            const half = book.chapters > 2 ? Math.floor(book.chapters / 2) : book.chapters;
            if (esvVerses + verses.size > 500 || chs.size > half) {
              section.append(el('p.bib-error', { text: 'The ESV allows 500 verses, or half of a book, on screen at once. Look this one up on its own.' }));
              reader.append(section);
              continue;
            }
            esvVerses += verses.size;
            esvChapters.set(ref.code, chs);
          }
          if (!blocks.length) section.append(el('p.bib-error', { text: 'That passage came back empty.' }));
          const ver = data.version.id;
          const count = new Map();     // words seen so far in each verse

          const body = el('div.bib-text');
          const many = ref.c2 !== ref.c1;
          let lastC = ref.c1;
          // Sections told elsewhere too: at their heading, or at their first
          // verse where there is none. Turned off with the headings.
          const par = s.headings && P() ? P().place(blocks, P().forPassage(ref), true) : null;
          const xv = (xr && xr.verses) || {};
          if (xr && Object.keys(xv).length) xrCredit = xr.credit;
          for (const [bi, blk] of blocks.entries()) {
            if (blk.t === 'h') {
              if (s.headings) {
                body.append(el('h4.bib-h', { text: blk.text }));
                if (par && par.heads.has(bi)) body.append(parallels(par.heads.get(bi), false));
              }
              continue;
            }
            const c0 = blk.pieces[0] && blk.pieces[0].c;
            if (many && c0 > lastC) { body.append(el('p.bib-chap', { text: `${book.name} ${c0}` })); lastC = c0; }
            const p = el(`p.bib-p${blk.poetry ? '.bib-poem' : ''}`, blk.indent > 1 ? { style: { '--indent': blk.indent } } : {});
            blk.pieces.forEach((piece, i) => {
              if (piece.br && i > 0) p.append(el('br'));
              else if (i > 0 && piece.num) p.append(document.createTextNode(' '));
              const key = `${ver}|${ref.code}.${piece.c}.${piece.v}`;
              const cv = `${piece.c}.${piece.v}`;
              if (piece.num && par && par.verses.has(cv)) { p.append(parallels(par.verses.get(cv), true)); par.verses.delete(cv); }
              if (piece.num && piece.v > 0 && s.numbers) {
                p.append(el('a.bib-vn', {
                  href: B().blbUrl(ref, data.version.abbrev, piece.c, piece.v),
                  target: '_blank', rel: 'noopener noreferrer',
                  title: `${book.name} ${piece.c}:${piece.v} on Blue Letter Bible`,
                  'data-k': key,
                }, piece.c > lastC ? `${piece.c}:${piece.v}` : String(piece.v)));
                if (piece.c > lastC) lastC = piece.c;
              }
              if (piece.num && xv[cv]) {
                const at = `${book.name} ${piece.c}:${piece.v}`;
                p.append(el('button.bib-xr', {
                  type: 'button', title: `Cross references for ${at}`, 'aria-label': `Cross references for ${at}`, 'aria-expanded': 'false',
                  onclick: (e) => toggleXr(e.currentTarget, key, at, xv[cv], xr.credit),
                }, '•'));
              }
              let n = count.get(key) || 0;
              let at = 0;                // where this part starts in piece.text
              for (const part of piece.text.split(/(\s+)/)) {
                const from = at;
                at += part.length;
                if (!part) continue;
                if (/^\s+$/.test(part)) {
                  // A space of its own, so a highlight can run across it
                  // when the words either side share a colour.
                  const sp = el('span.bib-sp', {}, ' ');
                  if (words.length) words[words.length - 1].bibSpace = sp;
                  p.append(sp);
                  continue;
                }
                // A place name is a link to it on Classroom Atlas, inside the
                // word, so the word still counts and highlights as one word.
                const placeLink = (r) => el('a.bib-place', {
                  href: B().mapsUrl(ref, r.place.name), target: '_blank', rel: 'noopener noreferrer',
                  title: `${r.place.name} — show it on Classroom Atlas, with ${B().label(ref)}`,
                }, r.text);
                const runs = D() ? D().runs(part, from, piece) : T().cut(part, from, piece.places);
                const w = el('span.bib-w', { 'data-k': key, 'data-w': String(n) }, runs.map((r) => (D() ? D().word(Desk, r, placeLink) : r.place ? placeLink(r) : r.text)));
                w.dataset.i = String(words.length);
                words.push(w);
                p.append(w);
                n += 1;
              }
              count.set(key, n);
            });
            body.append(p);
          }
          section.append(body);
          reader.append(section);
          if (data.copyright) copyrights.add(data.copyright);
          if (data.cite) cites.set(data.version.id, data);
          else if (data.link) links.add(data.link);
        }
        if (player && !heard) stopAudio();
        if (copyrights.size || links.size || cites.size || xrCredit) {
          reader.append(el('footer.bib-copy', {}, [
            xrCredit ? el('p.bib-xr-note', {}, [outside(xrCredit.url, xrCredit.text)]) : null,
            ...[...copyrights].map((t) => el('p', { text: t })),
            ...[...cites].map(([id, data]) => citation(id, data)),
            ...[...links].map((href) => el('p', {}, [el('a', { href, target: '_blank', rel: 'noopener noreferrer', text: href.replace(/^https:\/\/(www\.)?|\/$/g, '') })])),
          ]));
        }
        if (companionsOn && s.companions) reader.append(companionBox());
        paint();
        if (spot) spot.refresh();
      }

      /** Two or three translations side by side (bible-compare.js). */
      function drawCompare() {
        if (player) stopAudio();
        const name = (id) => (versions && versions.versions.find((v) => v.id === id)) || { id, abbrev: id.toUpperCase(), name: id };
        CMP().draw({
          el, B, T, P, places: PLACES(), s, reader, words, shown,
          columns: [s.version, ...shown[0].cmp].map(name),
          blocksOf: (data, ref) => (data.kind === 'html' ? T().fromHtml(data.html, ref) : T().fromVerses(data.verses)),
          parallels, toggleXr, citation, outside,
        });
        if (companionsOn && s.companions) reader.append(companionBox());
        paint();
        if (spot) spot.refresh();
      }

      // ----- parallel passages and cross references -----
      // Each reference opens like a typed lookup (recent lookups, ←/→).
      const xlink = (r) => el('button.bib-xlink', { type: 'button', title: `Read ${B().label(r)}`, onclick: () => { closeXr(); openRef(r); } }, B().label(r));

      /** "Also in Mark 1:9–11 · Luke 3:21–22", under a heading or at a verse. */
      function parallels(refs, atVerse) {
        const kids = [el('span.bib-par-say', { text: 'Also in ' })];
        refs.forEach((r, i) => { if (i) kids.push(' · '); kids.push(xlink(r)); });
        return el(atVerse ? 'span.bib-par.bib-par--verse' : 'p.bib-par', {}, kids);
      }

      const xrOn = () => (full ? s.xrefsFull : s.xrefs);
      const dictOn = () => (full ? s.dictFull : s.dict);
      function applyXr() {
        wrap.classList.toggle('no-dict', !dictOn());
        wrap.classList.toggle('no-xr', !xrOn());
        if (!xrOn()) closeXr();
      }

      function closeXr() {
        if (!xrOpen) return;
        xrOpen.node.remove();
        xrOpen.btn.setAttribute('aria-expanded', 'false');
        xrOpen = null;
      }

      /** A verse's cross references, opened in the text just after that verse. */
      function toggleXr(btn, key, at, ids, credit) {
        const again = xrOpen && xrOpen.btn === btn;
        closeXr();
        if (again) return;
        const refs = ids.map((id) => B().fromId(id)).filter(Boolean);
        const list = [];
        refs.forEach((r, i) => { if (i) list.push(' · '); list.push(xlink(r)); });
        const node = el('span.bib-xr-pop', { role: 'group', 'aria-label': `Cross references for ${at}` }, [
          el('span.bib-xr-head', { text: `${at}, see also ` }),
          ...list,
          credit ? el('span.bib-xr-credit', {}, [outside(credit.url, credit.text)]) : null,
        ].filter(Boolean));
        const same = [...btn.parentNode.querySelectorAll('.bib-w')].filter((w) => w.dataset.k === key);
        (same[same.length - 1] || btn).after(node);
        btn.setAttribute('aria-expanded', 'true');
        xrOpen = { btn, node };
      }

      // ----- API.Bible's citation -----
      function citation(id, data) {
        const more = el('div.bib-about', { hidden: true });
        const button = el('button.bib-about-btn', {
          'aria-expanded': 'false',
          onclick: async () => {
            more.hidden = !more.hidden;
            button.setAttribute('aria-expanded', more.hidden ? 'false' : 'true');
            if (more.hidden || more.childNodes.length) return;
            more.append(el('p', { text: 'Looking it up…' }));
            try {
              const a = await Desk.api.bibleAbout(id);
              Desk.clear(more);
              Desk.append(more, ...[
                el('p', { text: `${a.name} (${a.abbrev})` }),
                el('p', { text: a.copyright }),
                ...String(a.info || '').split('\n').filter(Boolean).map((t) => el('p', { text: t })),
                ...(a.links || []).map((href) => el('p', {}, [outside(href, href.replace(/^https?:\/\/(www\.)?|\/$/g, ''))])),
              ]);
            } catch (e) {
              Desk.clear(more);
              more.append(el('p', { text: e.message || 'Could not load the copyright information.' }));
            }
          },
        }, 'Copyright information');
        return el('div.bib-cite', {}, [
          el('p', {}, [`${data.cite}: `, outside(data.link, 'api.bible'), ' · ', button]),
          more,
        ]);
      }

      const outside = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer', text });

      // ----- listening -----
      // One recording at a time. The address is asked for when Listen is
      // pressed and lives only in the player; nothing is kept.
      const canHear = (id) => !!(versions && versions.media && versions.media.audio
        && versions.versions.some((v) => v.id === id && v.audio));

      function stopAudio() {
        if (!player) return;
        if (player.audio) { player.audio.pause(); player.audio.removeAttribute('src'); player.audio.load(); }
        player.node.remove();
        player = null;
        for (const b of reader.querySelectorAll('.bib-listen')) b.setAttribute('aria-pressed', 'false');
      }

      async function listen(key, version, ref, button) {
        const again = player && player.key === key;
        stopAudio();
        if (again) return;
        closeVideo();
        const node = el('div.bib-audio', {}, [el('p.bib-audio-say', { text: 'Getting the audio…' })]);
        const mine = { key, node, audio: null };
        player = mine;
        button.setAttribute('aria-pressed', 'true');
        button.closest('.bib-pass-head').after(node);
        let got;
        try { got = await Desk.api.bibleAudio(version, B().toId(ref)); }
        catch (e) {
          if (player !== mine) return;
          Desk.clear(node);
          node.append(el('p.bib-error', { text: e.message || 'Could not get the audio.' }));
          return;
        }
        if (player !== mine) return;
        let at = 0;
        const audio = el('audio.bib-player', { controls: true, preload: 'auto', 'aria-label': `Audio of ${B().label(ref)}` });
        const say = el('p.bib-audio-say', { 'aria-live': 'polite' });
        const several = got.tracks.length > 1;
        const prev = el('button.btn.btn--small', { onclick: () => track(at - 1) }, '← Previous');
        const next = el('button.btn.btn--small', { onclick: () => track(at + 1) }, 'Next →');
        function track(i) {
          if (i < 0 || i >= got.tracks.length) return;
          at = i;
          audio.src = got.tracks[i].url;
          say.textContent = [several ? `${got.tracks[i].label} (${i + 1} of ${got.tracks.length})` : '', got.note].filter(Boolean).join(' · ');
          prev.disabled = i === 0;
          next.disabled = i === got.tracks.length - 1;
          audio.play().catch(() => { /* the browser wants its own Play pressed */ });
        }
        audio.addEventListener('ended', () => track(at + 1));
        audio.addEventListener('error', () => { if (audio.getAttribute('src')) say.textContent = 'The audio could not be played. A school filter may be blocking it.'; });
        // Another card's recording stops when this one starts.
        audio.addEventListener('play', () => { for (const other of document.querySelectorAll('audio.bib-player')) if (other !== audio) other.pause(); });
        mine.audio = audio;
        Desk.clear(node);
        Desk.append(node, ...[
          audio,
          several ? el('div.bib-audio-nav', {}, [prev, next]) : null,
          say,
          el('p.bib-audio-credit', {}, [`${got.credit} · `, outside(got.link, got.link.replace(/^https:\/\/(www\.)?|\/.*$/g, ''))]),
        ].filter(Boolean));
        track(0);
      }

      // ----- BibleProject's overview videos -----
      // Their buttons sit in the toolbar; the player opens at the top of the
      // page. Nothing from YouTube is on it until one is pressed.
      function overviews() {
        if (!V() || !(versions && versions.media && versions.media.video)) return [];
        const seen = new Map();
        for (const { ref, data } of shown) {
          if (!data) continue;
          for (const v of V().forBook(ref.code, ref.c1, B().bookOf(ref).name)) if (!seen.has(v.id)) seen.set(v.id, v);
        }
        return [...seen.values()];
      }

      const videoButton = (v) => el('button.btn.btn--small.bib-vid', {
        title: `${playing === v.id ? 'Close' : 'Play'} BibleProject’s ${v.label}`,
        'aria-pressed': playing === v.id ? 'true' : 'false',
        onclick: () => (playing === v.id ? closeVideo() : playVideo(v)),
      }, [el('span', { svg: icon('play', 13) }), ` ${v.short}`]);

      function playVideo(v) {
        stopAudio();
        if (picking || s.read) { picking = null; s.read = null; ctx.save(); drawPicker(); drawReader(); }
        playing = v.id;
        Desk.clear(stage);
        stage.hidden = false;
        Desk.append(stage, el('iframe.bib-video-frame', {
          src: V().embedUrl(v.id),
          title: `${v.label}, by BibleProject`,
          allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen',
          allowfullscreen: 'true',
          // YouTube refuses a player that sends no Referer, and the desk's
          // own policy sends none to other sites: this sends only its origin.
          referrerpolicy: 'strict-origin',
        }),
        el('p.bib-video-credit', {}, [`${v.label} · Video by BibleProject · `, outside('https://bibleproject.com', 'bibleproject.com'), ' · played from YouTube, which may show ads or suggestions.']),
        el('button.btn.btn--small', { onclick: closeVideo }, 'Close video'));
        drawTools();
        reader.scrollTop = 0;
      }

      function closeVideo() {
        if (!playing) return;
        playing = null;
        Desk.clear(stage);
        stage.hidden = true;
        drawTools();
      }

      /**
       * The chapters of the companion books written on the passages shown,
       * in a box of its own after the Bible text and its copyright: a
       * different look, a plain "not Scripture" label, no verse numbers and
       * no highlighter. Says so honestly when there is no such chapter.
       */
      function companionBox() {
        const refs = shown.filter((x) => x.data).map((x) => x.ref);
        const box = el('aside.bib-comp', { 'aria-label': 'Companion reading, not Scripture' }, [
          el('p.bib-comp-tag', {}, [el('span', { svg: icon('book', 15) }), ' Companion reading']),
          el('p.bib-comp-note', {}, [el('strong', { text: 'Not Scripture.' }), ' These books are read alongside the Bible and tested by it.']),
        ]);
        if (!refs.length) return box;
        const without = refs.filter((r) => !C().parallels(r, 1, companionIds).length).map((r) => B().label(r));
        for (const col of C().COLLECTIONS.filter((c) => companionIds.includes(c.id))) {
          const seen = new Set();
          const items = [];
          for (const ref of refs) {
            for (const ch of C().parallels(ref, 12, [col.id])) {
              const k = `${ch.book.code}.${ch.n}.${C().readUrl(ch)}`;
              if (!seen.has(k)) { seen.add(k); items.push(ch); }
            }
          }
          if (!items.length) continue;
          const group = el('section.bib-comp-group', {}, [el('p.bib-comp-author', { text: C().authorLabel(col) })]);
          // Who the author was and what the book is, folded away until asked.
          const used = [...new Set(items.map((ch) => ch.book))];
          group.append(el('details.bib-comp-about', {}, [
            el('summary', { text: `About ${col.name} and ${used.length > 1 ? 'these books' : 'this book'}` }),
            el('p', { text: col.about }),
            ...used.map((bk) => el('p', {}, [el('strong', { text: `${bk.title} (${bk.year}). ` }), bk.about])),
          ]));
          const list = el('ul.bib-comp-list');
          for (const ch of items.slice(0, 12)) {
            // Read it here when its text is kept on the desk: a commentary on
            // the passage on screen (that chapter of it), or a book's chapter.
            let spec = null;
            if (C().readable(ch)) {
              if (col.perChapter) {
                const c = ch.ranges[0].c1;
                const on = refs.find((r) => r.code === ch.ranges[0].code && r.c1 === c && r.c2 === c);
                spec = { c: col.id, r: on ? B().toId(on) : `${ch.ranges[0].code}.${c}` };
              } else spec = { c: col.id, b: ch.book.code, n: ch.book.chapters.indexOf(ch) };
            }
            list.append(el('li.bib-comp-item', {}, [
              spec ? el('button.btn.btn--small.bib-comp-read', { title: `Read ${ch.book.title}, ${C().chapterLabel(ch)}, here`, onclick: () => openRead(spec) }, 'Read here') : null,
              el('a.bib-comp-link', {
                href: C().readUrl(ch), target: '_blank', rel: 'noopener noreferrer',
                title: `${ch.book.title}, ${C().chapterLabel(ch)}, on ${col.source.name}`,
              }, [
                el('span.bib-comp-book', { text: `${ch.book.title} (${ch.book.year})` }),
                el('span.bib-comp-ch', { text: C().chapterLabel(ch) }),
                ch.based ? el('span.bib-comp-on', { text: `Written on ${C().basedLabel(ch)}${ch.fixed ? ' (corrected)' : ''}` }) : null,
              ].filter(Boolean)),
            ]));
          }
          group.append(list);
          group.append(el('p.bib-comp-src', {}, [
            'Opens on ',
            el('a', { href: col.source.url, target: '_blank', rel: 'noopener noreferrer', text: col.source.name }),
            `: ${col.sourceNote}.`,
          ]));
          box.append(group);
        }
        if (without.length) box.append(el('p.bib-comp-none', { text: `Nothing in these books is written on ${without.join(', ')}.` }));
        return box;
      }

      /** Puts the saved highlights on the words now drawn. */
      function paint() {
        const cache = new Map();
        const colourOf = (w) => {
          const k = w.dataset.k;
          if (!cache.has(k)) cache.set(k, expand(s.marks[k]));
          return cache.get(k)[w.dataset.w] || '';
        };
        // A lesson a teacher sent: their highlights under the pupil's own.
        const tcache = new Map();
        const teacherOf = (w) => {
          const k = w.dataset.k;
          if (!tcache.has(k)) tcache.set(k, (L && L.overlay(k, expand)) || {});
          return tcache.get(k)[w.dataset.w] || '';
        };
        words.forEach((w, i) => {
          const colour = colourOf(w);
          const t = teacherOf(w);
          w.className = `bib-w${colour ? ` hl-${colour}` : ''}${t ? ` tm-${t}` : ''}`;
          if (w.bibSpace) {
            const next = words[i + 1];
            const joined = colour && next && colourOf(next) === colour;
            const tJoined = t && next && teacherOf(next) === t;
            w.bibSpace.className = `bib-sp${joined ? ` hl-${colour}` : ''}${tJoined ? ` tm-${t}` : ''}`;
          }
        });
      }

      function commit(list, colour) {
        const byKey = new Map();
        for (const w of list) {
          const k = w.dataset.k;
          const n = +w.dataset.w;
          const r = byKey.get(k) || [n, n];
          byKey.set(k, [Math.min(r[0], n), Math.max(r[1], n)]);
        }
        for (const [k, [a, b]] of byKey) {
          const next = mark(s.marks[k], a, b, colour);
          if (next.length) s.marks[k] = next; else delete s.marks[k];
        }
        const keys = Object.keys(s.marks);
        if (keys.length > MAX_MARKED_VERSES) {
          for (const k of keys.slice(0, keys.length - MAX_MARKED_VERSES)) delete s.marks[k];
          toast('The oldest highlights were let go to make room.', 'warn');
        }
        ctx.save();
        paint();
        if (L) L.marked();
      }

      // ----- the highlighter -----
      const wordAt = (x, y) => {
        const hit = document.elementFromPoint(x, y);
        const w = hit && hit.closest && hit.closest('.bib-w');
        return w && reader.contains(w) ? w : null;
      };

      function preview() {
        for (const w of reader.querySelectorAll('.is-pending')) w.classList.remove('is-pending');
        if (!drag) return;
        const [a, b] = [drag.from, drag.to].sort((x, y) => x - y);
        for (let i = a; i <= b; i++) words[i].classList.add('is-pending');
      }

      reader.addEventListener('pointerdown', (e) => {
        if (!pen || e.button > 0) return;
        const vn = e.target.closest && e.target.closest('.bib-vn');
        if (vn) {
          // With a pen in hand, a verse number marks the whole verse.
          e.preventDefault();
          // Side by side, one number stands for the verse in every column.
          const ks = new Set(vn.dataset.k.split(' '));
          commit(words.filter((w) => ks.has(w.dataset.k)), pen === 'erase' ? null : pen);
          return;
        }
        const w = e.target.closest && e.target.closest('.bib-w');
        if (!w) return;
        e.preventDefault();
        drag = { from: +w.dataset.i, to: +w.dataset.i, id: e.pointerId };
        try { reader.setPointerCapture(e.pointerId); } catch { /* fine without */ }
        preview();
      });
      reader.addEventListener('pointermove', (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const w = wordAt(e.clientX, e.clientY);
        if (w && +w.dataset.i !== drag.to) { drag.to = +w.dataset.i; preview(); }
      });
      const finish = (e) => {
        if (!drag || e.pointerId !== drag.id) return;
        const [a, b] = [drag.from, drag.to].sort((x, y) => x - y);
        drag = null;
        preview();
        if (e.type === 'pointercancel') return;
        commit(words.slice(a, b + 1), pen === 'erase' ? null : pen);
      };
      reader.addEventListener('pointerup', finish);
      reader.addEventListener('pointercancel', finish);
      // Verse numbers (Blue Letter Bible) and place names (Classroom Atlas)
      // are links — except while marking.
      reader.addEventListener('click', (e) => {
        if (!pen && ws && ws.click(e)) return;
        if (pen && e.target.closest && e.target.closest('.bib-vn, .bib-place, .bib-dict-w')) e.preventDefault();
      });

      // ----- read-along spotlight, in the big view -----
      // Past either end of a whole chapter it goes on (or back) a chapter.
      const spot = ctx.expanded && window.DeskBibleSpotlight ? window.DeskBibleSpotlight.attach({
        wrap, reader, listen: on,
        isOn: () => s.spot,
        usable: () => !picking && !s.read && !found,
        onEdge: (dir) => {
          if (L && L.step(dir, { edge: true })) return true;     // an open lesson goes on to its next passage
          const span = chapterSpan();
          if (!span || !shown.every((x) => x.ref.v1 == null && !x.error)) return false;
          const to = dir > 0 ? B().adjacent(span.last.code, span.last.c2, 1) : B().adjacent(span.first.code, span.first.c1, -1);
          if (!to) return false;
          openRef(to);
          return true;
        },
      }) : null;

      // ----- keys, in the big view -----
      if (ctx.expanded) {
        on(document, 'keydown', (e) => {
          if (e.target && /^(INPUT|SELECT|TEXTAREA|AUDIO)$/.test(e.target.tagName)) return;
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && L && L.step(e.key === 'ArrowRight' ? 1 : -1)) { e.preventDefault(); return; }
          const span = chapterSpan();
          if (e.key === 'ArrowRight' && span) { const n = B().adjacent(span.last.code, span.last.c2, 1); if (n) { e.preventDefault(); openRef(n); } }
          else if (e.key === 'ArrowLeft' && span) { const p = B().adjacent(span.first.code, span.first.c1, -1); if (p) { e.preventDefault(); openRef(p); } }
          else if (e.key === '+' || e.key === '=') resize(1.15);
          else if (e.key === '-' || e.key === '_') resize(1 / 1.15);
          else if (e.key === 'f' || e.key === 'F') toggleFull();
        });
      }

      // ----- memory verse mode (js/bible-memory.js) -----
      const memory = M() ? M().forBible({
        wrap, after: tools, expanded: ctx.expanded, me: ctx.me, fetchPassage, abbrev,
        versionId: () => s.version,
        shownRefs: () => shown.filter((x) => x.data).map((x) => x.ref),
        theme: () => s.theme,
        setTheme: (t) => { s.theme = t; wrap.dataset.theme = t; ctx.save(); drawTools(); },
        redraw: () => drawTools(),
      }) : null;

      // ----- start -----
      applyXr();
      drawTools();
      drawPicker();
      loadVersions().then(() => lookup());
      if (s.read) drawComp();
      if (ctx.expanded && fullscreenFor && ctx.item && fullscreenFor === ctx.item.id) {
        fullscreenFor = null;
        setFull(true);
      }

      return {
        destroy() {
          loadSeq += 1;
          stopAudio();
          if (spot) spot.destroy();
          if (L) L.destroy();
          if (memory) memory.destroy();
          for (const off of docs) off();
          if (document.fullscreenElement === wrap) document.exitFullscreen().catch(() => {});
        },
      };
    },
  });
}(window.Desk));
