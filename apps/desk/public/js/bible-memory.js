// ===================================================================
// Teacher's Desk — memory verse mode
//
// A verse or a short passage, big, with the words taken away a step at a
// time: the full text, then first letters, then blanks with a few anchor
// words left, then nothing but the reference. ←/→ (or the buttons) step;
// Reveal shows everything while held, or until tapped again, so the class
// can check itself.
//
// Used two ways:
//   - from the Bible card (widgets/bible.js): the Memorise button opens a
//     small chooser under its toolbar (the passage on screen, or a typed
//     reference), Start covers the reader with memory mode, and "Pin as this
//     week's verse" puts it on the desk;
//   - by the weekly memory verse card (widgets/memoryverse.js).
//
// Every word stays on the page at every step, only drawn invisible (with a
// line under it), so the text is the same size and in the same place at
// each step: the class watches the words go, not the page reflow.
//
// Nothing here is stored: the text is fetched when memory mode opens and
// lives only in the page (the ESV may not be kept). A pinned verse keeps
// its reference and translation, never its words.
//
// Loaded as a plain script (window.DeskBibleMemory) and with require() in
// tests; the pure part (tokens, anchors, what each step shows) runs anywhere.
// ===================================================================

(function (root) {
  'use strict';

  const STEPS = [
    { key: 'full', name: 'Read it together' },
    { key: 'letters', name: 'First letters' },
    { key: 'anchors', name: 'A few words left' },
    { key: 'ref', name: 'Just the reference' },
  ];
  const MAX_VERSES = 12;            // a memory passage, not a chapter
  const ANCHOR_EVERY = 6;           // one anchor word in about every six

  // ---------- the pure part (tested) ----------

  /**
   * Blocks from bible-text.js into one run of tokens: { w } a word,
   * { br: true } a line break (poetry). Headings and verse numbers are left
   * out; prose paragraphs run on.
   */
  function tokens(blocks) {
    const out = [];
    let verses = 0;
    let lastPoem = false;
    for (const blk of blocks || []) {
      if (!blk || blk.t !== 'p' || !Array.isArray(blk.pieces)) continue;
      const poem = !!blk.poetry;
      if (out.length && (poem || lastPoem) && !out[out.length - 1].br) out.push({ br: true });
      blk.pieces.forEach((piece, i) => {
        if (!(piece.v > 0)) return;            // a title before verse 1
        if (piece.num) verses += 1;
        if (piece.br && i > 0 && out.length && !out[out.length - 1].br) out.push({ br: true });
        // The KJV's paragraph marks (¶) are a printer's, not words.
        for (const w of String(piece.text || '').replace(/¶/g, ' ').split(/\s+/)) if (w) out.push({ w });
      });
      lastPoem = poem;
    }
    while (out.length && out[out.length - 1].br) out.pop();
    return { tokens: out, verses };
  }

  /** "“loved," into { lead: '“', core: 'loved', trail: ',' }. */
  function split(word) {
    const m = /^([^\p{L}\p{N}]*)(.*?)([^\p{L}\p{N}]*)$/u.exec(String(word));
    if (!m || !m[2]) return { lead: '', core: String(word), trail: '' };
    return { lead: m[1], core: m[2], trail: m[3] };
  }

  /**
   * Which words stay at the "a few words left" step: the first word, then
   * the longest word in each run of six after it. The same passage always
   * keeps the same words.
   */
  function anchors(toks) {
    const idx = [];
    (toks || []).forEach((t, i) => { if (t.w) idx.push(i); });
    const keep = new Set();
    if (!idx.length) return keep;
    keep.add(idx[0]);
    for (let a = 1; a < idx.length; a += ANCHOR_EVERY) {
      let best = -1;
      let len = 0;
      for (let j = a; j < Math.min(a + ANCHOR_EVERY, idx.length); j++) {
        const n = split(toks[idx[j]].w).core.length;
        if (n > len) { len = n; best = idx[j]; }
      }
      if (best >= 0 && len >= 3) keep.add(best);
    }
    return keep;
  }

  /**
   * What each word shows at a step: { shown, hidden } — the part drawn and
   * the part drawn invisible over a line. Punctuation always shows.
   */
  function show(toks, step, keep) {
    const k = STEPS[step] ? STEPS[step].key : 'full';
    const kept = keep || anchors(toks);
    return (toks || []).map((t, i) => {
      if (t.br) return { br: true };
      const { lead, core, trail } = split(t.w);
      if (k === 'full' || (k === 'anchors' && kept.has(i))) return { lead, shown: core, hidden: '', trail };
      if (k === 'letters') {
        const first = [...core][0] || '';
        return { lead, shown: first, hidden: core.slice(first.length), trail };
      }
      return { lead, shown: '', hidden: core, trail };      // anchors' blanks, and the reference-only step
    });
  }

  /** The reference to start from in the chooser: the passage on screen, if it is short. */
  function suggest(refs, B) {
    const r = refs && refs[0];
    if (!r || !B) return '';
    if (r.v1 == null) return B.label({ code: r.code, c1: r.c1, v1: 1, c2: r.c1, v2: 1 });
    if (r.c2 === r.c1 && r.v2 != null && r.v2 - r.v1 + 1 > MAX_VERSES) return B.label({ ...r, v2: r.v1, c2: r.c1 });
    if (r.c2 !== r.c1) return B.label({ ...r, c2: r.c1, v2: r.v1 });
    return B.label(r);
  }

  /** A typed reference into one short passage, or why not. */
  function choose(text, B) {
    const { refs, errors } = B.parse(String(text || ''));
    if (errors.length) return { error: errors[0] };
    if (refs.length !== 1) return { error: refs.length ? 'One verse or one short passage at a time.' : 'Type a reference, like John 3:16.' };
    const r = refs[0];
    if (r.v1 == null) return { error: 'Pick verses, not a whole chapter: John 3:16-17, say.' };
    if (r.c2 === r.c1 && r.v2 != null && r.v2 - r.v1 + 1 > MAX_VERSES) return { error: `Up to ${MAX_VERSES} verses at a time.` };
    return { ref: r, id: B.toId(r), label: B.label(r) };
  }

  /** A pinned verse's saved fields, tidied: a reference and translation, never text. */
  const REF_ID = /^[1-3A-Z]{3}\.\d{1,3}\.\d{1,3}(-[1-3A-Z]{3}\.\d{1,3}\.\d{1,3})?$/;
  function tidyPin(s) {
    if (!s || typeof s !== 'object') return;
    if (typeof s.ref !== 'string' || !REF_ID.test(s.ref)) s.ref = '';
    if (typeof s.version !== 'string' || !/^[\w-]{1,40}$/.test(s.version)) s.version = '';
    if (typeof s.abbrev !== 'string') s.abbrev = '';
    s.abbrev = s.abbrev.slice(0, 16);
    if (typeof s.pinned !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s.pinned)) s.pinned = '';
    if (!['page', 'paper', 'night'].includes(s.theme)) s.theme = 'page';
    for (const k of Object.keys(s)) if (!['ref', 'version', 'abbrev', 'pinned', 'theme'].includes(k)) delete s[k];
  }

  const api = { STEPS, MAX_VERSES, tokens, split, anchors, show, suggest, choose, tidyPin };

  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.DeskBibleMemory = api;

  // ---------- the browser part ----------

  const Desk = root.Desk;
  const { el } = Desk;
  const B = () => root.DeskBible;
  const T = () => root.DeskBibleText;
  const THEMES = [
    { key: 'page', name: 'Like the desk' },
    { key: 'paper', name: 'Paper' },
    { key: 'night', name: 'Dark' },
  ];

  /** A passage from the server into tokens, its copyright, and how many verses. */
  async function load(fetchPassage, version, ref) {
    const data = await fetchPassage(version, B().toId(ref));
    const blocks = data.kind === 'html' ? T().fromHtml(data.html, ref) : T().fromVerses(data.verses);
    const got = tokens(blocks);
    if (!got.tokens.length) throw new Error('That passage came back empty.');
    if (got.verses > MAX_VERSES) throw new Error(`Up to ${MAX_VERSES} verses at a time.`);
    return { ...got, abbrev: data.version ? data.version.abbrev : '', copyright: data.copyright || data.cite || '' };
  }

  /**
   * The largest type at which `text` fits inside `box`, by halving. Words
   * never change size between steps, so this runs once per size of box.
   */
  function fit(box, text, { min = 12, max = 200 } = {}) {
    if (!box.clientWidth || !box.clientHeight) return;
    let lo = min;
    let hi = max;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      text.style.fontSize = `${mid}px`;
      if (text.scrollHeight <= box.clientHeight && text.scrollWidth <= box.clientWidth) lo = mid; else hi = mid;
    }
    text.style.fontSize = `${lo}px`;
  }

  /** The words, drawn for a step. */
  function draw(text, toks, step, keep) {
    Desk.clear(text);
    show(toks, step, keep).forEach((p, i) => {
      if (p.br) { text.append(el('br')); return; }
      if (i) text.append(document.createTextNode(' '));
      const kids = [];
      if (p.lead) kids.push(el('span.mv-punct', { text: p.lead }));
      if (p.shown) kids.push(el('span.mv-on', { text: p.shown }));
      if (p.hidden) kids.push(el('span.mv-off', { text: p.hidden, 'aria-hidden': 'true' }));
      if (p.trail) kids.push(el('span.mv-punct', { text: p.trail }));
      text.append(el(`span.mv-w${p.hidden ? '.is-gap' : ''}`, {}, kids));
    });
  }

  // The one memory mode open on the page, if any, takes the keys before
  // anything else: registered when this file loads, before any widget, so
  // its ←/→/Esc never reach the Bible card or the big view underneath.
  let current = null;
  if (typeof root.addEventListener === 'function') {
    root.addEventListener('keydown', (e) => { if (current) current.key(e, true); }, true);
    root.addEventListener('keyup', (e) => { if (current) current.key(e, false); }, true);
  }

  /**
   * Memory mode, over `host`. opts:
   *   label, version, fetchPassage(version, id), ref (a parsed reference)
   *   theme, setTheme(key)      the page colour, and where to keep a change
   *   fixed                     fill the window (from a card): host is document.body
   *   onClose()                 omit for no Close button (the weekly card's big view)
   *   onPin()                   omit for no Pin button
   * Returns { close }.
   */
  function open(host, opts) {
    if (current) current.close();
    let step = 0;
    let latched = false;           // Reveal tapped on
    let holding = false;           // Reveal held down
    let downAt = 0;
    let toks = [];
    let keep = new Set();
    let theme = opts.theme || 'page';

    const text = el('p.mv-text');
    const refBig = el('p.mv-refbig', { text: opts.label });
    const box = el('div.mv-box', {}, [text, refBig]);
    const say = el('p.mv-step', { 'aria-live': 'polite' });
    const copy = el('p.mv-copy');
    const dots = el('span.mv-dots', { role: 'group', 'aria-label': 'Steps' });
    const back = el('button.btn.btn--small.mv-back', { title: 'Back a step (←)', onclick: () => go(step - 1) }, '← Back');
    const next = el('button.btn.btn--small.mv-next', { title: 'Take more words away (→)', onclick: () => go(step + 1) }, 'Next →');
    const reveal = el('button.btn.btn--small.mv-reveal', {
      title: 'Hold to show every word, or tap to leave them showing (R)',
      'aria-pressed': 'false',
    }, 'Reveal');
    const themeBtn = el('button.btn.btn--small.mv-theme', { title: 'Change the page colour', onclick: cycleTheme });
    const fullBtn = el('button.btn.btn--small.mv-full', { title: 'Fill the screen (F)', onclick: toggleFull }, 'Full screen');
    const pinBtn = opts.onPin ? el('button.btn.btn--small.mv-pin', { title: 'Show this on the desk as this week’s memory verse', onclick: () => opts.onPin() }, 'Pin as this week’s verse') : null;
    const closeBtn = opts.onClose ? el('button.icon-btn.mv-close', { title: 'Close memory verse (Esc)', 'aria-label': 'Close memory verse', svg: Desk.icon('close', 18), onclick: close }) : null;

    const node = el('div.mv', { role: 'region', 'aria-label': `Memory verse: ${opts.label}`, 'data-theme': theme, tabindex: '-1' }, [
      el('div.mv-top', {}, [
        el('p.mv-ref', {}, [el('span', { text: opts.label }), el('span.mv-ver', { text: opts.abbrev || '' })]),
        say,
        closeBtn,
      ].filter(Boolean)),
      box,
      el('div.mv-bar', {}, [
        el('span.mv-group', {}, [back, dots, next]),
        reveal,
        el('span.mv-group.mv-more', {}, [themeBtn, fullBtn, pinBtn].filter(Boolean)),
      ]),
      copy,
    ]);
    if (opts.fixed) node.classList.add('is-fixed');
    host.classList.add('has-mv');
    host.append(node);

    // Reveal: down shows; a short press leaves it showing until pressed again.
    const press = () => { holding = true; downAt = Date.now(); paint(); };
    const release = () => {
      if (!holding) return;
      holding = false;
      if (Date.now() - downAt < 350) latched = !latched;
      paint();
    };
    reveal.addEventListener('pointerdown', (e) => { if (e.button > 0) return; e.preventDefault(); try { reveal.setPointerCapture(e.pointerId); } catch { /* fine */ } press(); });
    reveal.addEventListener('pointerup', release);
    reveal.addEventListener('pointercancel', () => { holding = false; paint(); });
    reveal.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); press(); } });
    reveal.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); release(); } });

    function paint() {
      const on = holding || latched;
      node.classList.toggle('is-reveal', on);
      reveal.setAttribute('aria-pressed', on ? 'true' : 'false');
      node.dataset.step = STEPS[step].key;
      say.textContent = `Step ${step + 1} of ${STEPS.length} · ${STEPS[step].name}`;
      back.disabled = step === 0;
      next.disabled = step === STEPS.length - 1;
      Desk.clear(dots);
      STEPS.forEach((st, i) => dots.append(el('button.mv-dot', {
        title: `Step ${i + 1}: ${st.name}`, 'aria-label': `Step ${i + 1}: ${st.name}`,
        'aria-current': i === step ? 'step' : null, onclick: () => go(i),
      })));
      themeBtn.textContent = THEMES.find((t) => t.key === theme).name;
      fullBtn.setAttribute('aria-pressed', isFull() ? 'true' : 'false');
    }

    function go(i) {
      if (i < 0 || i >= STEPS.length || !toks.length) return;
      step = i;
      latched = false;
      draw(text, toks, step, keep);
      paint();
    }

    function cycleTheme() {
      const i = THEMES.findIndex((t) => t.key === theme);
      theme = THEMES[(i + 1) % THEMES.length].key;
      node.dataset.theme = theme;
      if (opts.setTheme) opts.setTheme(theme);
      paint();
    }

    // Full screen: the browser's, asked for on top of filling the window,
    // and allowed to be refused (inside a frame, say).
    const isFull = () => node.classList.contains('is-full');
    function toggleFull() {
      const on = !isFull();
      node.classList.toggle('is-full', on);
      if (on && node.requestFullscreen) node.requestFullscreen().catch(() => {});
      else if (!on && document.fullscreenElement === node) document.exitFullscreen().catch(() => {});
      paint();
      refit();
    }
    const onFs = () => { if (isFull() && document.fullscreenElement !== node && !document.fullscreenElement) { node.classList.remove('is-full'); paint(); refit(); } };
    document.addEventListener('fullscreenchange', onFs);

    const refit = () => requestAnimationFrame(() => { if (toks.length) fit(box, text); });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(refit) : null;
    if (ro) ro.observe(box);

    const me = {
      close,
      key(e, down) {
        if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        const k = e.key;
        const ours = ['ArrowLeft', 'ArrowRight', 'r', 'R', 'f', 'F', '1', '2', '3', '4'].includes(k) || (k === 'Escape' && (closeBtn || isFull()));
        if (!ours) return;
        if (k === 'r' || k === 'R') {
          e.preventDefault(); e.stopImmediatePropagation();
          if (down && !e.repeat) press(); else if (!down) release();
          return;
        }
        if (!down) return;
        e.preventDefault(); e.stopImmediatePropagation();
        if (k === 'ArrowRight') go(step + 1);
        else if (k === 'ArrowLeft') go(step - 1);
        else if (k === 'f' || k === 'F') toggleFull();
        else if (k === 'Escape') { if (isFull()) toggleFull(); else close(); }
        else go(Number(k) - 1);
      },
    };
    current = me;

    let closed = false;
    function close() {
      if (closed) return;
      closed = true;
      if (current === me) current = null;
      if (ro) ro.disconnect();
      document.removeEventListener('fullscreenchange', onFs);
      if (document.fullscreenElement === node) document.exitFullscreen().catch(() => {});
      node.remove();
      if (!host.querySelector('.mv')) host.classList.remove('has-mv');
      if (opts.onClose) opts.onClose();
    }

    text.append(el('span.mv-wait', { text: 'Getting the verse…' }));
    paint();
    load(opts.fetchPassage, opts.version, opts.ref).then((got) => {
      if (closed) return;
      toks = got.tokens;
      keep = anchors(toks);
      if (got.abbrev) node.querySelector('.mv-ver').textContent = got.abbrev;
      copy.textContent = got.copyright;
      go(0);
      refit();
      node.focus({ preventScroll: true });
    }, (e) => {
      if (closed) return;
      Desk.clear(text);
      text.append(el('span.mv-error', { text: e.message || 'Could not get that verse.' }));
    });
    return me;
  }

  /**
   * Pins a verse as this week's: the weekly card on the desk takes it, or a
   * new one is added. Only the reference and translation go.
   */
  let pending = null;
  function pin(spec) {
    const data = { ref: spec.id, version: spec.version, abbrev: spec.abbrev || '', pinned: today() };
    const ev = new CustomEvent('desk:memoryverse', { detail: { data, taken: false } });
    document.dispatchEvent(ev);
    if (ev.detail.taken) { Desk.toast(`${spec.label} is this week’s memory verse.`); return; }
    if (!Desk.board || !Desk.board.addItem) return;
    pending = data;
    Desk.board.addItem('memoryverse');
    pending = null;
    Desk.toast(`${spec.label} is on your desk as this week’s memory verse.`);
  }
  const takePending = () => { const p = pending; pending = null; return p; };
  const canPin = (me) => {
    const def = Desk.widgets && Desk.widgets.get('memoryverse');
    return !!(def && !document.body.classList.contains('is-embed') && Desk.widgets.allowed(me, def));
  };
  function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  /**
   * The Bible card's side of it: a Memorise button for its toolbar, and the
   * chooser that opens under the toolbar. bible.js passes what it knows:
   *   wrap, after (the toolbar), expanded, me, versionId(), abbrev(),
   *   shownRefs(), fetchPassage, theme(), setTheme(key)
   */
  function forBible(b) {
    let chooser = null;
    let mode = null;

    function button() {
      return el('button.btn.btn--small.bib-mem', {
        title: 'Memory verse: take the words away a step at a time',
        'aria-expanded': chooser ? 'true' : 'false',
        onclick: toggle,
      }, 'Memorise');
    }

    function toggle() {
      if (chooser) { chooser.remove(); chooser = null; b.redraw(); return; }
      const input = el('input.input.mv-q', {
        type: 'text', maxlength: 120, value: suggest(b.shownRefs(), B()),
        placeholder: 'John 3:16-17', 'aria-label': 'The verse to memorise',
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); start(); } if (e.key === 'Escape') { e.stopPropagation(); toggle(); } },
      });
      const err = el('p.mv-chooser-err', { 'aria-live': 'polite' });
      const picked = () => {
        const c = choose(input.value, B());
        err.textContent = c.error || '';
        return c.error ? null : c;
      };
      function start() {
        const c = picked();
        if (!c) return;
        chooser.remove(); chooser = null; b.redraw();
        mode = open(b.expanded ? b.wrap : document.body, {
          label: c.label, ref: c.ref, version: b.versionId(), abbrev: b.abbrev(),
          fetchPassage: b.fetchPassage, fixed: !b.expanded,
          theme: b.theme(), setTheme: b.setTheme,
          onClose: () => { mode = null; },
          onPin: canPin(b.me) ? () => pin({ ...c, version: b.versionId(), abbrev: b.abbrev() }) : null,
        });
      }
      chooser = el('div.mv-chooser', {}, [
        el('label.mv-chooser-say', { text: 'Memory verse' }),
        input,
        el('button.btn.btn--small', { onclick: start }, 'Start'),
        canPin(b.me) ? el('button.btn.btn--small', {
          onclick: () => { const c = picked(); if (c) pin({ ...c, version: b.versionId(), abbrev: b.abbrev() }); },
        }, 'Pin as this week’s verse') : null,
        err,
      ].filter(Boolean));
      b.after.after(chooser);
      b.redraw();
      input.focus();
      input.select();
    }

    return {
      button,
      destroy() { if (mode) mode.close(); if (chooser) chooser.remove(); },
    };
  }

  Object.assign(api, { open, fit, load, pin, takePending, canPin, forBible, THEMES });
}(typeof window !== 'undefined' ? window : globalThis));
