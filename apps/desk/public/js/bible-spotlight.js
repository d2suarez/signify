/* Read-along spotlight for the Bible widget (widgets/bible.js).
 *
 * For a class taking turns reading aloud from the big screen: one verse is
 * lit and the rest of the passage dimmed, and the lit verse glides into view.
 * Only in the big view and reading mode. Works on the words the reader has
 * already drawn (span.bib-w, data-k = "<version>|<BOOK>.<c>.<v>"): it never
 * reads, keeps or sends any Bible text, only those keys.
 *
 * Keys while it is on (the hint on screen says the same):
 *   → ↓ PageDown (a clicker's "next")  the next verse
 *   ← ↑ PageUp   (a clicker's "back")  the verse before
 *   Shift + ← →                        a chapter back or on (as ←/→ do when it is off)
 * Past the last verse of a whole chapter it goes on to the next chapter, and
 * back from the first verse to the end of the one before.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DeskBibleSpotlight = api;
}(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const NEXT = new Set(['ArrowRight', 'ArrowDown', 'PageDown']);
  const PREV = new Set(['ArrowLeft', 'ArrowUp', 'PageUp']);

  /** What a key does while the spotlight is on: 'next', 'prev', or null (left to the widget). */
  function keyAction(e) {
    if (!e || e.metaKey || e.ctrlKey || e.altKey) return null;
    if (e.shiftKey) return null;                    // Shift + ←/→ still change the chapter
    if (NEXT.has(e.key)) return 'next';
    if (PREV.has(e.key)) return 'prev';
    return null;
  }

  /** The verses on the page, in reading order, each once. */
  function verseKeys(keys) {
    const seen = new Set();
    const out = [];
    for (const k of keys) if (k && !seen.has(k)) { seen.add(k); out.push(k); }
    return out;
  }

  /**
   * One step from the lit verse. { key } to light, or { edge: 'end' | 'start' }
   * when there is nowhere further in this passage.
   */
  function step(keys, cur, dir) {
    if (!keys.length) return { edge: dir > 0 ? 'end' : 'start' };
    const i = keys.indexOf(cur);
    if (i < 0) return { key: dir > 0 ? keys[0] : keys[keys.length - 1] };
    const j = i + (dir > 0 ? 1 : -1);
    if (j < 0) return { edge: 'start' };
    if (j >= keys.length) return { edge: 'end' };
    return { key: keys[j] };
  }

  /** Which verse to light after the page is drawn again. */
  function settle(keys, cur, landing) {
    if (!keys.length) return null;
    if (landing === 'last') return keys[keys.length - 1];
    if (landing === 'first') return keys[0];
    return keys.includes(cur) ? cur : keys[0];
  }

  const HINT = 'Spotlight: → or clicker for the next verse, ← to go back · Shift + ← → for a chapter';

  /**
   * Wires the spotlight to one big view.
   *   wrap, reader   the widget's .bib and .bib-read
   *   isOn()         the saved switch (state.spot)
   *   usable()       false while a picker, word search or companion book covers the reader
   *   onEdge(dir)    asked when stepping past either end; true if it opened another chapter
   *   listen(target, type, fn, opts)  the widget's own listener helper, taken down with it
   */
  function attach({ wrap, reader, isOn, usable, onEdge, listen }) {
    let cur = null;          // the lit verse's key
    let landing = null;      // 'first' | 'last' while another chapter is loading
    const hint = document.createElement('p');
    hint.className = 'bib-spot-hint';
    hint.setAttribute('aria-hidden', 'true');
    hint.textContent = HINT;
    wrap.append(hint);
    const live = document.createElement('p');      // read out by screen readers
    live.className = 'bib-spot-live';
    live.setAttribute('aria-live', 'polite');
    wrap.append(live);

    // A verse is lit in every translation on the page at once (side by side,
    // bible-compare.js): `cur` is the verse alone, "<BOOK>.<c>.<v>".
    const verseOf = (k) => String(k || '').slice(String(k || '').indexOf('|') + 1);
    const words = () => [...reader.querySelectorAll('.bib-w[data-k]')];
    const keys = () => verseKeys(words().map((w) => verseOf(w.dataset.k)));
    const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function paint(scroll) {
      const on = isOn();
      wrap.classList.toggle('is-spot', on);
      hint.hidden = !on;
      for (const n of reader.querySelectorAll('[data-spot]')) n.removeAttribute('data-spot');
      if (!on || !cur) return;
      // A row's number stands for the verse in every column: its data-k lists them.
      const lit = [...reader.querySelectorAll('.bib-w[data-k], .bib-vn[data-k]')]
        .filter((n) => n.dataset.k.split(' ').some((k) => verseOf(k) === cur));
      for (const n of lit) n.setAttribute('data-spot', '');
      if (scroll && lit.length) into(lit[0], lit[lit.length - 1]);
    }

    // Keeps the verse a third of the way down the reader, gliding there,
    // inside the reader only (scrollIntoView would move the page around it).
    function into(first, last) {
      const box = reader.getBoundingClientRect();
      const a = first.getBoundingClientRect();
      const b = last.getBoundingClientRect();
      const top = a.top - box.top;
      const bottom = b.bottom - box.top;
      const room = reader.clientHeight;
      const fits = bottom - top < room * 0.8;
      let to;
      if (fits && top >= room * 0.12 && bottom <= room * 0.88) return;   // already in good view
      if (fits) to = reader.scrollTop + top - room * 0.3;
      else to = reader.scrollTop + top - room * 0.08;
      reader.scrollTo({ top: Math.max(0, to), behavior: reduced() ? 'auto' : 'smooth' });
    }

    function light(key) {
      cur = key;
      paint(true);
      const m = /(?:^|\|)([1-3A-Z]{3})\.(\d+)\.(\d+)$/.exec(key || '');
      if (m) live.textContent = `Verse ${m[3]}`;
    }

    function move(dir) {
      const r = step(keys(), cur, dir);
      if (r.key) { light(r.key); return true; }
      if (onEdge(dir)) { landing = dir > 0 ? 'first' : 'last'; cur = null; return true; }
      return false;
    }

    // Before the widget's own keys (capture), so ←/→ move the verse, not the chapter.
    listen(document, 'keydown', (e) => {
      if (!isOn() || !usable() || reader.hidden) return;
      const t = e.target;
      if (t && (/^(INPUT|SELECT|TEXTAREA|AUDIO|VIDEO|IFRAME)$/.test(t.tagName) || t.isContentEditable)) return;
      const act = keyAction(e);
      if (!act) return;
      if (!reader.querySelector('.bib-w')) return;
      e.preventDefault();
      e.stopPropagation();
      move(act === 'next' ? 1 : -1);
    }, true);

    // A click on a verse lights it (links inside it still work).
    listen(reader, 'click', (e) => {
      if (!isOn() || !usable() || wrap.classList.contains('is-pen')) return;
      if (e.target.closest && e.target.closest('a, button')) return;
      const w = e.target.closest && e.target.closest('.bib-w[data-k]');
      if (!w) return;
      if (window.getSelection && String(window.getSelection())) return;  // selecting text, not pointing
      light(verseOf(w.dataset.k));
    });

    return {
      /** After the reader is drawn: keep the lit verse, or land on the new chapter's first or last. */
      refresh() {
        if (!isOn()) { paint(false); return; }
        const ks = keys();
        if (!ks.length) { paint(false); return; }
        const was = cur;
        cur = settle(ks, cur, landing);
        const landed = !!landing;
        landing = null;
        paint(false);
        // After the widget's own "back to the top" on a new passage.
        if (landed || was !== cur) setTimeout(() => paint(true), 0);
      },
      /** The switch changed. */
      toggled() {
        landing = null;
        if (isOn()) {
          // Start at the first verse that shows at the top of the reader.
          const box = reader.getBoundingClientRect();
          const seen = words().find((w) => w.getBoundingClientRect().bottom > box.top + 4);
          cur = seen ? verseOf(seen.dataset.k) : null;
          this.refresh();
          paint(true);
        } else {
          paint(false);
          live.textContent = '';
        }
      },
      get lit() { return cur; },
      next: () => move(1),
      prev: () => move(-1),
      destroy() { hint.remove(); live.remove(); },
    };
  }

  return { attach, keyAction, verseKeys, step, settle, HINT };
}));
