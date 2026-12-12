// ===================================================================
// Teacher's Desk — word study and word search for the Bible widget
//
// Word study: with "Word study" on, tapping a word in the passage shows the
// Hebrew or Greek word behind it — lemma, transliteration, Strong's number,
// a short meaning, how often it appears, and a link to it on Blue Letter
// Bible. The original words come with the public-domain Berean Standard
// Bible's English (server/words.js); the word tapped, in whatever
// translation is on screen, is lined up with that English HERE, in the
// browser, by verse and word: no translation's text is ever sent anywhere
// for it. When the match is unsure, the verse's original words are listed
// and the teacher picks.
//
// Word search: an English word or phrase, a Strong's number or a Hebrew or
// Greek word, searched in the BSB (never the ESV or API.Bible) and grouped by
// the original word behind it — "love": ʾāhab, agapaō, phileō… Each result
// opens in the teacher's own translation through the normal lookup.
//
// Credits (both shown wherever these appear): the BSB tables are public
// domain; the meanings are STEPBible.org's (Tyndale House), CC BY 4.0, which
// asks for the credit and a link.
//
// Loaded as a plain script (window.DeskBibleWords) and with require() in
// tests; mount() needs a browser and window.Desk.
// ===================================================================

(function (root) {
  'use strict';

  // ---------- lining a tapped word up with the BSB ----------

  // Older English the KJV (and others) use, said the way the BSB says it.
  const SAME = {
    thee: 'you', thou: 'you', ye: 'you', thy: 'your', thine: 'your', yours: 'your', yourselves: 'yourself',
    hath: 'have', has: 'have', had: 'have', hast: 'have', doth: 'do', does: 'do', did: 'do', didst: 'do',
    saith: 'say', said: 'say', says: 'say', spake: 'speak', spoke: 'speak', spoken: 'speak',
    art: 'be', is: 'be', are: 'be', was: 'be', were: 'be', been: 'be', am: 'be', wast: 'be',
    unto: 'to', upon: 'on', shalt: 'shall', wilt: 'will', men: 'man', women: 'woman', children: 'child',
    gave: 'give', given: 'give', went: 'go', gone: 'go', came: 'come', saw: 'see', seen: 'see',
    knew: 'know', known: 'know', made: 'make', took: 'take', taken: 'take', brought: 'bring',
    heard: 'hear', sent: 'send', told: 'tell', found: 'find', sat: 'sit', stood: 'stand', ate: 'eat', eaten: 'eat',
    begat: 'father', fathered: 'father', lord: 'lord',
  };

  /** A word as it is compared: lower case, letters only, without 's. */
  function norm(w) {
    return String(w || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[’‘]/g, "'").replace(/'s$|s'$/, '').replace(/[^a-z]/g, '');
  }

  /** A rough stem, so "loved", "loveth" and "loving" all meet "love". */
  function stem(w) {
    let x = norm(w);
    if (SAME[x]) return SAME[x];
    if (x.length > 4 && /ies$|ied$/.test(x)) return `${x.slice(0, -3)}y`;
    for (const end of ['ing', 'eth', 'est', 'ed', 'es', 'th', 's']) {
      if (x.length - end.length >= 3 && x.endsWith(end) && !(end === 's' && /ss$/.test(x))) { x = x.slice(0, -end.length); break; }
    }
    if (/([bdgklmnprt])\1$/.test(x)) x = x.slice(0, -1);
    return x.replace(/e$/, '') || x;
  }

  /**
   * Which of a verse's original words a tapped word is.
   * words: the verse from /api/bible/words/verse ([{ e, s, f, t, p }]);
   * at/of: the tapped word's position among the verse's words on screen.
   * Answer: { sure: index|null, options: [index] } — `sure` when every BSB
   * word with that English has one Strong's number; otherwise `options`, the
   * likely ones nearest first (empty when nothing matched: then every word).
   */
  function match(tapped, at, of, words) {
    const want = stem(tapped);
    const english = [];         // [word index, position of its English in the BSB verse]
    let pos = 0;
    const total = words.reduce((n, w) => n + (w.e ? w.e.split(/\s+/).length : 0), 0) || 1;
    const hits = [];
    words.forEach((w, i) => {
      if (!w.e) return;
      const parts = w.e.split(/\s+/);
      parts.forEach((p, k) => {
        if (want && stem(p) === want) hits.push({ i, where: (pos + k + 0.5) / total });
      });
      english.push([i, pos]);
      pos += parts.length;
    });
    if (!want || !hits.length) return { sure: null, options: [] };
    const here = of > 0 ? (at + 0.5) / of : 0.5;
    hits.sort((a, b) => Math.abs(a.where - here) - Math.abs(b.where - here));
    const strongs = new Set(hits.map((h) => words[h.i].s).filter(Boolean));
    const options = [];
    for (const h of hits) if (!options.includes(h.i)) options.push(h.i);
    if (strongs.size === 1 && hits.every((h) => words[h.i].s)) {
      return { sure: hits.find((h) => words[h.i].s).i, options };
    }
    return { sure: null, options };
  }

  /** Blue Letter Bible's page for a Strong's number. */
  function blbLexicon(s) {
    const m = /^([GH])(\d+)$/.exec(String(s || ''));
    if (!m) return 'https://www.blueletterbible.org/';
    return m[1] === 'G'
      ? `https://www.blueletterbible.org/lexicon/g${m[2]}/kjv/tr/0-1/`
      : `https://www.blueletterbible.org/lexicon/h${m[2]}/kjv/wlc/0-1/`;
  }

  /** "107 times in 98 verses" */
  function howOften(e) {
    if (!e || !e.count) return '';
    const t = `${e.count} time${e.count === 1 ? '' : 's'}`;
    return e.verses && e.verses !== e.count ? `${t} in ${e.verses} verses` : t;
  }

  /** A search result's snippet as [text, marked?] runs, marks in order and inside it. */
  function runs(text, marks) {
    const out = [];
    let at = 0;
    for (const [a, b] of [...(marks || [])].sort((x, y) => x[0] - y[0])) {
      if (a < at || b > text.length || b <= a) continue;
      if (a > at) out.push([text.slice(at, a), false]);
      out.push([text.slice(a, b), true]);
      at = b;
    }
    if (at < text.length) out.push([text.slice(at), false]);
    return out;
  }

  // ---------- the parts on the page ----------

  /**
   * Word study and word search for one Bible card or big view.
   * opts: { wrap, reader, version(): abbrev, book(): code of the first
   * passage on screen, open(label): look a reference up, onStudy(on) }.
   * Gives back { studyButton(), searchButton(), panel, click(e), study(),
   * setStudy(on), openSearch(q), close(), destroy() }.
   */
  function mount(opts) {
    const Desk = root.Desk;
    const { el, icon } = Desk;
    const B = () => root.DeskBible;
    const { wrap, reader } = opts;
    let studying = false;
    let pop = null;               // { word, node }
    let seq = 0;                  // word study's requests
    let searchSeq = 0;            // word search's
    const verseCache = new Map();

    const outside = (href, text) => el('a', { href, target: '_blank', rel: 'noopener noreferrer', text });
    const credits = (c) => el('p.bws-credit', {}, [outside(c.words.url, c.words.text), ' · ', outside(c.lexicon.url, c.lexicon.text)]);
    const langAttrs = (e) => (e.lang === 'hbo' ? { lang: 'he', dir: 'rtl' } : { lang: 'grc' });

    function fetchVerse(id) {
      if (!verseCache.has(id)) {
        verseCache.set(id, Desk.api.bibleWordsVerse(id).catch((e) => { verseCache.delete(id); throw e; }));
        if (verseCache.size > 60) verseCache.delete(verseCache.keys().next().value);
      }
      return verseCache.get(id);
    }

    // ----- word study -----
    function setStudy(on) {
      studying = !!on;
      wrap.classList.toggle('is-study', studying);
      if (!studying) closePop();
      if (opts.onStudy) opts.onStudy(studying);
    }

    function closePop() {
      if (!pop) return;
      pop.node.remove();
      pop.word.classList.remove('is-studied');
      pop = null;
    }

    function studyButton() {
      return el('button.btn.btn--small.bws-study-btn', {
        'aria-pressed': studying ? 'true' : 'false',
        title: studying ? 'Word study is on: tap a word to see the Hebrew or Greek behind it' : 'Tap a word to see the Hebrew or Greek behind it',
        onclick: () => setStudy(!studying),
      }, 'Word study');
    }

    /** One original word, in full: lemma, transliteration, number, meaning, how often, links. */
    function card(w, e, credit, verseId) {
      const kids = [];
      if (e) {
        kids.push(el('p.bws-head', {}, [
          el('span.bws-lemma', { ...langAttrs(e), text: e.lemma }),
          el('span.bws-translit', { text: e.translit }),
          el('span.bws-num', { text: e.s }),
        ]));
        kids.push(el('p.bws-gloss', {}, [el('strong', { text: e.gloss }), e.def && e.def !== e.gloss ? ` — ${e.def}` : '']));
      } else {
        kids.push(el('p.bws-head', {}, [el('span.bws-lemma', { text: w.f }), w.s ? el('span.bws-num', { text: w.s }) : null].filter(Boolean)));
      }
      if (w.f) {
        kids.push(el('p.bws-here', {}, [
          'Here: ', el('span.bws-form', { ...(e ? langAttrs(e) : {}), text: w.f }), w.t ? ` (${w.t})` : '',
          w.p ? el('span.bws-parse', { text: ` · ${w.p}` }) : null,
          w.e ? el('span.bws-bsb', { text: ` · BSB “${w.e.replace(/[“”‘’"]/g, '').replace(/[,.;:!?—]+$/, '')}”` }) : null,
        ].filter(Boolean)));
      }
      const often = howOften(e);
      kids.push(el('p.bws-links', {}, [
        often ? el('span.bws-often', { text: `In the Bible ${often}` }) : null,
        w.s ? el('button.btn.btn--small', { type: 'button', onclick: () => { closePop(); openSearch(w.s); } }, 'Find every verse') : null,
        w.s ? el('a.btn.btn--small', { href: blbLexicon(w.s), target: '_blank', rel: 'noopener noreferrer', title: `${w.s} on Blue Letter Bible` }, [el('span', { svg: icon('external', 13) }), ' Blue Letter Bible']) : null,
      ].filter(Boolean)));
      return el('div.bws-card', { 'data-verse': verseId || '' }, kids);
    }

    function wordList(got, indexes, onPick) {
      const list = el('ul.bws-list');
      const seen = new Set();
      for (const i of indexes) {
        const w = got.words[i];
        if (!w || !w.f) continue;
        const k = `${w.s}|${w.f}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const e = got.lex[w.s];
        list.append(el('li', {}, [el('button.bws-pick', { type: 'button', onclick: () => onPick(i) }, [
          el('span.bws-pick-form', { ...(e ? langAttrs(e) : {}), text: w.f }),
          el('span.bws-pick-say', { text: [w.t, e ? `“${e.gloss}”` : '', w.e ? `BSB: ${w.e.replace(/[“”‘’"]/g, '')}` : ''].filter(Boolean).join(' · ') }),
        ])]));
      }
      return list;
    }

    async function study(word) {
      const key = word.dataset.k || '';
      const id = key.split('|')[1];
      if (!id) return;
      if (pop && pop.word === word) { closePop(); return; }
      closePop();
      const same = [...reader.querySelectorAll('.bib-w')].filter((w) => w.dataset.k === key);
      const node = el('span.bws-pop', { role: 'group', 'aria-label': 'Word study' }, [el('span.bws-wait', { text: 'Looking for the original word…' })]);
      (same[same.length - 1] || word).after(node);
      word.classList.add('is-studied');
      pop = { word, node };
      const mine = ++seq;
      let got;
      try { got = await fetchVerse(id); } catch (e) {
        if (mine !== seq || !pop || pop.node !== node) return;
        Desk.clear(node);
        node.append(el('span.bib-error', { text: e && e.message ? e.message : 'The original words did not come just now.' }));
        return;
      }
      if (mine !== seq || !pop || pop.node !== node) return;
      const tapped = word.textContent.trim();
      const m = match(tapped, same.indexOf(word), same.length, got.words);
      Desk.clear(node);
      const top = el('span.bws-top', {}, [
        el('span.bws-title', { text: `“${tapped.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '')}” · ${got.label}` }),
        el('button.icon-btn.bws-x', { type: 'button', title: 'Close (Esc)', 'aria-label': 'Close word study', svg: icon('close', 14), onclick: closePop }),
      ]);
      node.append(top);
      const body = el('div.bws-body');
      node.append(body);
      const all = got.words.map((_, i) => i);
      const show = (i, unsure) => {
        Desk.clear(body);
        const w = got.words[i];
        body.append(card(w, got.lex[w.s], got.credit, got.id));
        const others = all.filter((j) => j !== i);
        const more = el('details.bws-more', {}, [el('summary', { text: unsure ? 'Not this one? Every word in the verse' : 'Other words in this verse' }), wordList(got, others, (j) => show(j, false))]);
        body.append(more);
        body.append(credits(got.credit));
      };
      if (!got.words.length) {
        body.append(el('p.bws-note', { text: 'The original words for this verse are not in the list.' }));
      } else if (m.sure != null) {
        show(m.sure, false);
      } else {
        const likely = m.options.filter((i) => got.words[i].f);
        body.append(el('p.bws-note', { text: likely.length ? 'This could be one of these — pick one:' : 'Which word is it? The verse’s Hebrew or Greek words, in English order:' }));
        body.append(wordList(got, likely.length ? [...likely, ...all.filter((i) => !likely.includes(i))] : all, (i) => show(i, true)));
        body.append(credits(got.credit));
      }
    }

    function click(e) {
      if (!studying) return false;
      const w = e.target.closest && e.target.closest('.bib-w');
      if (!w || !reader.contains(w)) return false;
      if (e.target.closest('.bws-pop')) return false;
      e.preventDefault();
      study(w);
      return true;
    }

    // ----- word search -----
    let found = null;              // the last answer, in memory only
    let open = {};                 // group key -> { pages: [answer.hits] }
    const qIn = el('input.input.bws-q', {
      type: 'search', maxlength: 60, enterkeyhint: 'search',
      placeholder: 'love, living water, G26, ἀγάπη',
      'aria-label': 'Word, phrase, Strong’s number, or Hebrew or Greek word',
      onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); run(); } },
    });
    const scopeSel = el('select.input.bws-scope', { 'aria-label': 'Where to search', onchange: () => run() });
    const exactBox = el('input', { type: 'checkbox', onchange: () => run() });
    const results = el('div.bws-results', { 'aria-live': 'polite' });
    const panel = el('section.bws-panel', { hidden: true, 'aria-label': 'Word search' }, [
      el('div.bws-panel-top', {}, [
        el('h3.bws-panel-title', { text: 'Word search' }),
        el('span.bws-panel-sub', { text: 'by the Hebrew and Greek behind the English' }),
        el('button.icon-btn.bws-x', { type: 'button', title: 'Close word search', 'aria-label': 'Close word search', svg: icon('close', 16), onclick: () => showPanel(false) }),
      ]),
      el('div.bws-searchrow', {}, [
        qIn,
        scopeSel,
        el('button.btn.btn--small', { type: 'button', onclick: () => run() }, 'Search'),
        el('label.bws-exact', {}, [exactBox, ' This word only (not loves, loved…)']),
      ]),
      results,
    ]);

    function fillScopes() {
      const keep = scopeSel.value;
      Desk.clear(scopeSel);
      const cur = opts.book && opts.book();
      const opt = (value, text) => el('option', { value, text });
      scopeSel.append(opt('all', 'Whole Bible'), opt('OT', 'Old Testament'), opt('NT', 'New Testament'));
      if (cur && B().BY_CODE.get(cur)) scopeSel.append(opt(cur, `This book: ${B().BY_CODE.get(cur).name}`));
      const og = el('optgroup', { label: 'One book' });
      for (const b of B().BOOKS) og.append(opt(`b:${b.code}`, b.name));
      scopeSel.append(og);
      scopeSel.value = [...scopeSel.options].some((o) => o.value === keep) ? keep : 'all';
    }

    function showPanel(on) {
      panel.hidden = !on;
      wrap.classList.toggle('is-ws', !!on);
      if (on) { fillScopes(); qIn.focus({ preventScroll: true }); }
      if (opts.onPanel) opts.onPanel(!!on);
    }

    function searchButton() {
      return el('button.btn.btn--small.bws-search-btn', {
        'aria-pressed': panel.hidden ? 'false' : 'true',
        title: 'Search a word by the Hebrew or Greek behind it',
        onclick: () => showPanel(panel.hidden),
      }, 'Word search');
    }

    function openSearch(q) {
      qIn.value = q;
      showPanel(true);
      run();
    }

    const scopeValue = () => scopeSel.value.replace(/^b:/, '');

    async function run() {
      const q = qIn.value.trim();
      if (!q) return;
      const mine = ++searchSeq;
      Desk.clear(results);
      results.append(el('p.bib-wait', { text: 'Searching…' }));
      let got;
      try { got = await Desk.api.bibleWordsSearch({ q, in: scopeValue(), exact: exactBox.checked ? 1 : '' }); } catch (e) {
        if (mine !== searchSeq) return;
        Desk.clear(results);
        results.append(el('p.bib-error', { text: e && e.message ? e.message : 'The search did not work just now.' }));
        return;
      }
      if (mine !== searchSeq) return;
      found = got;
      open = {};
      if (got.hits) open[got.hits.key] = [got.hits];
      drawResults();
    }

    async function more(key, page) {
      const mine = searchSeq;
      let got;
      try { got = await Desk.api.bibleWordsSearch({ q: found.q, in: found.scope.key, exact: found.exact ? 1 : '', g: key, p: page }); } catch (e) {
        Desk.toast && Desk.toast(e && e.message ? e.message : 'That did not load just now.');
        return;
      }
      if (mine !== searchSeq || !found || !got.hits) return;
      open[key] = [...(open[key] || []), got.hits];
      drawResults(key);
    }

    function groupName(g) {
      if (!g.key) return [el('span.bws-g-none', { text: 'English with no Hebrew or Greek word of its own behind it' })];
      const out = [];
      g.words.forEach((e, i) => {
        if (i) out.push(el('span.bws-g-plus', { text: ' + ' }));
        out.push(el('span.bws-g-word', {}, [
          el('span.bws-lemma', { ...langAttrs(e), text: e.lemma || e.s }),
          ' ', el('span.bws-translit', { text: e.translit }),
          ' ', el('span.bws-num', { text: e.s }),
          e.gloss ? el('span.bws-g-gloss', { text: ` “${e.gloss}”` }) : null,
        ].filter(Boolean)));
      });
      return out;
    }

    function drawResults(keepKey) {
      const scrollTop = results.scrollTop;
      Desk.clear(results);
      const r = found;
      const where = r.scope.key === 'all' ? '' : ` in ${r.scope.label}`;
      const what = r.kind === 'english' ? `“${r.q}”` : r.q;
      results.append(el('p.bws-sum', {
        text: r.total
          ? `${what}${where}: ${r.total} verse${r.total === 1 ? '' : 's'} in the Berean Standard Bible, by the ${r.groups.length === 1 ? 'word' : `${r.groups.length} words`} behind ${r.kind === 'english' ? 'it' : 'them'}.`
          : `${what}${where}: nothing in the Berean Standard Bible.`,
      }));
      if (r.also && r.also.length) {
        results.append(el('p.bws-also', {}, ['Also a Hebrew or Greek word: ', ...r.also.flatMap((e, i) => [i ? ', ' : '', el('button.bib-xlink', { type: 'button', onclick: () => openSearch(e.s) }, `${e.translit} (${e.lemma}, ${e.s})`)])]));
      }
      for (const g of r.groups) {
        const pages = open[g.key];
        const det = el('details.bws-group', pages ? { open: '' } : {}, [
          el('summary.bws-g-sum', {}, [el('span.bws-g-name', {}, groupName(g)), el('span.bws-g-count', { text: `${g.verses} verse${g.verses === 1 ? '' : 's'}` })]),
        ]);
        det.addEventListener('toggle', () => { if (det.open && !open[g.key]) more(g.key, 1); });
        if (g.words.length === 1 && g.words[0].def) {
          const e = g.words[0];
          det.append(el('p.bws-g-def', {}, [e.def, ' ', howOften(e) ? el('span.bws-often', { text: `(${howOften(e)} in all)` }) : '', ' ',
            el('a', { href: blbLexicon(e.s), target: '_blank', rel: 'noopener noreferrer', text: 'Blue Letter Bible' })]));
        }
        if (pages) {
          const list = el('ul.bws-hits');
          for (const p of pages) {
            for (const h of p.items) {
              list.append(el('li', {}, [el('button.bws-hit', { type: 'button', title: `Read ${h.label} in your translation`, onclick: () => { showPanel(false); opts.open(h.label); } }, [
                el('span.bws-hit-ref', { text: h.label }),
                el('span.bws-hit-text', {}, runs(h.text, h.marks).map(([t, on]) => (on ? el('mark', { text: t }) : t))),
              ])]));
            }
          }
          det.append(list);
          const last = pages[pages.length - 1];
          if (last.page < last.pages) {
            const left = g.verses - pages.reduce((n, p) => n + p.items.length, 0);
            det.append(el('button.btn.btn--small.bws-next', { type: 'button', onclick: () => more(g.key, last.page + 1) }, `More (${left} left)`));
          }
        }
        results.append(det);
      }
      if (r.total) results.append(el('p.bws-note', { text: 'Snippets are from the Berean Standard Bible. A verse opens in your own translation.' }));
      results.append(credits(r.credit));
      if (keepKey != null) results.scrollTop = scrollTop;
    }

    function close() { closePop(); }

    return {
      studyButton, searchButton, panel, click, study: () => studying, setStudy, openSearch, close,
      escape() { if (pop) { closePop(); return true; } if (!panel.hidden) { showPanel(false); return true; } return false; },
      refreshScopes() { if (!panel.hidden) fillScopes(); },
    };
  }

  const api = { norm, stem, match, blbLexicon, howOften, runs, mount };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DeskBibleWords = api;
}(typeof window !== 'undefined' ? window : this));
