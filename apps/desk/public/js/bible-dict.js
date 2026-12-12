// ===================================================================
// Teacher's Desk — the Bible dictionary in the Bible widget
//
// Easton's Bible Dictionary (1897, public domain): the people, places and
// unfamiliar terms a passage names are marked, quietly, and a tap opens the
// entry in a panel at the foot of the card. The entry's references open in
// the widget like a typed lookup; its pointers to other entries open those.
// A place Classroom Atlas can map keeps its atlas link and offers both.
//
// The words come from js/bible-dict-words.js (tools/build-dictionary.js);
// the entries from the desk's own server (/api/bible/dict, server/dictionary.js).
// Nothing here reads or keeps a translation's text: find() looks at a
// passage's words in the page and remembers only where the names are.
//
// Loaded as a plain script (window.DeskBibleDict) and with require() in tests.
// ===================================================================

(function (root) {
  'use strict';

  /* global BIBLE_DICT_NAMES, BIBLE_DICT_TERMS, BIBLE_DICT_PLACES */
  const W = {
    names: typeof BIBLE_DICT_NAMES !== 'undefined' ? BIBLE_DICT_NAMES : {},
    terms: typeof BIBLE_DICT_TERMS !== 'undefined' ? BIBLE_DICT_TERMS : {},
    places: typeof BIBLE_DICT_PLACES !== 'undefined' ? BIBLE_DICT_PLACES : {},
  };

  /** Tests hand the word lists in; the page has them as globals. */
  function use(words) {
    W.names = words.names || {};
    W.terms = words.terms || {};
    W.places = words.places || {};
  }

  const key = (s) => String(s).toLowerCase().replace(/[’']s$/, '').replace(/[^a-z]/g, '');

  // ---------- finding the names in a passage ----------
  //
  // A name is marked only where the passage capitalises it ("Aaron", not
  // "on"), and not when every letter is a capital ("LORD", "GOD"). A term
  // from the short list ("ephod", "shekels") is marked in any case. Each
  // entry is marked once a paragraph, the first time, so a page of "David"
  // is not a page of underlines. Up to three words are read together, so
  // "Red Sea" and "Abraham's bosom" find their own entries.

  const WORD = /[A-Za-z][A-Za-z’'-]*/g;

  function lookup(words) {
    const raw = words.join(' ');
    const k = key(raw.replace(/[’']s$/, ''));
    if (!k || k.length < 2) return null;
    const first = words[0];
    const capital = first[0] === first[0].toUpperCase();
    const shouting = first.length > 1 && first === first.toUpperCase();
    if (capital && !shouting) {
      if (W.names[k]) return { id: W.names[k], kind: 'name' };
      // "Christians", "Amalekites"
      if (words.length === 1 && k.length > 4 && k.endsWith('s') && W.names[k.slice(0, -1)]) return { id: W.names[k.slice(0, -1)], kind: 'name' };
    }
    if (words.length === 1 && W.terms[k] && !shouting) return { id: W.terms[k], kind: 'term' };
    return null;
  }

  /** Every name in one string: [{ index, end, id, kind }], first of each entry only. */
  function matches(text, seen) {
    const out = [];
    const ws = [];
    let m;
    WORD.lastIndex = 0;
    while ((m = WORD.exec(text))) ws.push({ w: m[0].replace(/[-’']+$/, ''), index: m.index });
    for (let i = 0; i < ws.length; i += 1) {
      let hit = null;
      for (let n = Math.min(3, ws.length - i); n >= 1 && !hit; n -= 1) {
        // Only words that sit next to each other, with a space between.
        const group = ws.slice(i, i + n);
        if (group.some((g, j) => j && text.slice(group[j - 1].index + group[j - 1].w.length, g.index) !== ' ')) continue;
        const got = lookup(group.map((g) => g.w));
        if (got) hit = { ...got, n, index: group[0].index, end: group[n - 1].index + group[n - 1].w.length };
      }
      if (!hit) continue;
      i += hit.n - 1;
      if (seen.has(hit.id)) continue;
      seen.add(hit.id);
      out.push({ index: hit.index, end: hit.end, id: hit.id, kind: hit.kind });
    }
    return out;
  }

  /**
   * Sets piece.dict = [{ from, to, id, kind }] on every paragraph, beside the
   * piece.places bible-text.js set. A word already a place is left to it.
   */
  function find(blocks) {
    for (const b of blocks || []) {
      if (b.t !== 'p') continue;
      let text = '';
      const starts = [];
      b.pieces.forEach((p, i) => { if (i) text += ' '; starts.push(text.length); text += p.text; p.dict = []; });
      const seen = new Set();
      // a place's entry counts as seen where the place is
      b.pieces.forEach((p) => (p.places || []).forEach((s) => { const id = W.places[s.place.name]; if (id) seen.add(id); }));
      for (const h of matches(text, seen)) {
        b.pieces.forEach((p, i) => {
          const from = Math.max(h.index, starts[i]);
          const to = Math.min(h.end, starts[i] + p.text.length);
          if (from >= to) return;
          const a = from - starts[i];
          const z = to - starts[i];
          if ((p.places || []).some((s) => s.from < z && a < s.to)) return;
          p.dict.push({ from: a, to: z, id: h.id, kind: h.kind });
        });
      }
    }
    return blocks;
  }

  /**
   * One word of a piece cut where places and names are: [{ text, place, dict }].
   * `from` is where `text` starts inside the piece. A place carries its
   * Easton entry in `dict` too, when there is one.
   */
  function runs(text, from, piece) {
    const spans = [
      ...(piece.places || []).map((s) => ({ from: s.from, to: s.to, place: s.place, dict: W.places[s.place.name] || null })),
      ...(piece.dict || []).map((s) => ({ from: s.from, to: s.to, place: null, dict: s.id })),
    ].sort((x, y) => x.from - y.from);
    const out = [];
    let at = 0;
    for (const s of spans) {
      const a = Math.max(0, s.from - from);
      const b = Math.min(text.length, s.to - from);
      if (b <= a || a < at) continue;
      if (a > at) out.push({ text: text.slice(at, a), place: null, dict: null });
      out.push({ text: text.slice(a, b), place: s.place, dict: s.dict });
      at = b;
    }
    if (at < text.length) out.push({ text: text.slice(at), place: null, dict: null });
    return out;
  }

  /** An entry's paragraph into [{ text } | { ref: id, text } | { entry: id, text }]. */
  function parts(para) {
    const out = [];
    const re = /\{([^|}]+)\|([^}]*)\}|\[\[([^|\]]+)\|([^\]]*)\]\]/g;
    let at = 0;
    let m;
    while ((m = re.exec(para))) {
      if (m.index > at) out.push({ text: para.slice(at, m.index) });
      out.push(m[1] ? { ref: m[1], text: m[2] } : { entry: m[3], text: m[4] });
      at = m.index + m[0].length;
    }
    if (at < para.length) out.push({ text: para.slice(at) });
    return out;
  }

  // ---------- the panel ----------
  //
  // One per card, inside the card (`wrap`), over the foot of the reader. The
  // reader's names are spans and links with data-dict; one click listener on
  // the reader opens them, so the text itself carries no handlers.

  function panel(opts) {
    const { Desk, wrap, reader, openRef } = opts;
    const { el } = Desk;
    const B = () => root.DeskBible;
    let history = [];              // entries opened, for Back
    let seq = 0;
    let searchTimer = null;

    const input = el('input.input.bib-dict-q', {
      type: 'search', maxlength: 60, placeholder: 'Look up a name or word', 'aria-label': 'Search the Bible dictionary', enterkeyhint: 'search',
      oninput: () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => search(input.value), 250); },
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(searchTimer); search(input.value); } },
    });
    const body = el('div.bib-dict-body', { 'aria-live': 'polite' });
    const node = el('section.bib-dict', { hidden: true, role: 'dialog', 'aria-label': 'Bible dictionary' }, [
      el('div.bib-dict-top', {}, [
        el('span.bib-dict-title', { text: 'Dictionary' }),
        input,
        el('button.btn.btn--small.bib-dict-x', { type: 'button', title: 'Close the dictionary (Esc)', 'aria-label': 'Close the dictionary', onclick: () => close() }, '×'),
      ]),
      body,
      el('p.bib-dict-credit', { text: 'From Easton’s Bible Dictionary (1897). Over a century old: some of it is dated.' }),
    ]);
    wrap.append(node);

    const isOpen = () => !node.hidden;
    function show() { node.hidden = false; wrap.classList.add('has-dict'); }
    function close() {
      seq += 1;
      node.hidden = true;
      wrap.classList.remove('has-dict');
      history = [];
    }

    function para(text) {
      return el('p', {}, parts(text).map((x) => {
        if (x.ref) {
          const r = B() && B().fromId(x.ref);
          return r ? el('button.bib-xlink', { type: 'button', title: `Read ${B().label(r)}`, onclick: () => openRef(r) }, x.text) : x.text;
        }
        if (x.entry) return el('button.bib-xlink.bib-dict-to', { type: 'button', title: 'Open this entry', onclick: () => open(x.entry, {}, true) }, x.text.charAt(0) + x.text.slice(1).toLowerCase());
        return x.text;
      }));
    }

    /** Open an entry. `at` may carry { map, place }: the place's atlas link. */
    async function open(id, at, push) {
      const mine = ++seq;
      show();
      if (push && history.length) history.push({ id, at });
      else history = [{ id, at }];
      Desk.clear(body);
      body.append(el('p.bib-dict-wait', { text: 'Looking it up…' }));
      let e;
      try { e = await Desk.api.bibleDict(id); } catch (err) {
        if (mine !== seq) return;
        Desk.clear(body);
        body.append(el('p.bib-error', { text: err.message || 'Could not open that entry.' }));
        return;
      }
      if (mine !== seq) return;
      Desk.clear(body);
      const more = el('div.bib-dict-more', { hidden: true }, e.paras.slice(1).map(para));
      const moreBtn = e.paras.length > 1 ? el('button.btn.btn--small.bib-dict-morebtn', {
        type: 'button', 'aria-expanded': 'false',
        onclick: () => {
          more.hidden = !more.hidden;
          moreBtn.setAttribute('aria-expanded', more.hidden ? 'false' : 'true');
          moreBtn.textContent = more.hidden ? 'More' : 'Less';
        },
      }, 'More') : null;
      Desk.append(body, ...[
        history.length > 1 ? el('button.btn.btn--small.bib-dict-back', {
          type: 'button', onclick: () => { history.pop(); const prev = history.pop(); open(prev.id, prev.at, history.length > 0); },
        }, '‹ Back') : null,
        el('h3.bib-dict-head', { text: e.head }),
        at && at.map ? el('a.btn.btn--small.bib-dict-map', {
          href: at.map, target: '_blank', rel: 'noopener noreferrer', title: `${at.place} on Classroom Atlas`,
        }, [el('span', { svg: Desk.icon('external', 13) }), ' Show on map']) : null,
        para(e.paras[0] || ''),
        more,
        moreBtn,
        e.also && e.also.length ? el('p.bib-dict-also', {}, ['See also ', ...e.also.flatMap((a, i) => [i ? ' · ' : '', el('button.bib-xlink', { type: 'button', onclick: () => open(a.id, {}, true) }, a.head)])]) : null,
      ].filter(Boolean));
      body.scrollTop = 0;
    }

    async function search(q) {
      const mine = ++seq;
      show();
      history = [];
      const t = String(q || '').trim();
      Desk.clear(body);
      if (t.length < 2) { body.append(el('p.bib-dict-wait', { text: 'Type a name, a place or a word.' })); return; }
      let got;
      try { got = await Desk.api.bibleDictSearch(t); } catch (err) {
        if (mine !== seq) return;
        body.append(el('p.bib-error', { text: err.message || 'Could not search the dictionary.' }));
        return;
      }
      if (mine !== seq) return;
      if (!got.results.length) { body.append(el('p.bib-dict-wait', { text: `Nothing in the dictionary for “${t}”.` })); return; }
      body.append(el('ul.bib-dict-list', {}, got.results.map((r) => el('li', {}, [
        el('button.bib-dict-hit', { type: 'button', onclick: () => open(r.id, {}, false) }, [
          el('strong', { text: r.head }), el('span', { text: r.snippet }),
        ]),
      ]))));
    }

    function openSearch() {
      show();
      if (!body.childNodes.length) body.append(el('p.bib-dict-wait', { text: 'Type a name, a place or a word.' }));
      input.focus();
    }

    // A tap on a marked name. Places are links to the atlas: while the
    // dictionary is on they open the panel instead, which offers the map.
    reader.addEventListener('click', (e) => {
      const t = e.target.closest && e.target.closest('[data-dict]');
      if (!t || !reader.contains(t) || wrap.classList.contains('no-dict') || wrap.classList.contains('is-pen')) return;
      e.preventDefault();
      const place = t.classList.contains('bib-place') ? { map: t.href, place: t.dataset.place } : {};
      input.value = '';
      open(t.dataset.dict, place, false);
    });

    return { open, search, openSearch, close, isOpen, node };
  }

  /** The node for one run: a place link, a marked name, or plain text. */
  function word(Desk, r, placeLink) {
    if (r.place) {
      const a = placeLink(r);
      if (r.dict) { a.dataset.dict = r.dict; a.dataset.place = r.place.name; }
      return a;
    }
    if (r.dict) return Desk.el('span.bib-dict-w', { 'data-dict': r.dict }, r.text);
    return r.text;
  }

  const api = { use, key, lookup, matches, find, runs, parts, panel, word };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DeskBibleDict = api;
}(typeof window !== 'undefined' ? window : this));
