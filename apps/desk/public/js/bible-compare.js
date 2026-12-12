// ===================================================================
// Teacher's Desk — Bible side by side (window.DeskBibleCompare)
//
// The Bible card can show a passage in two or three translations at once,
// in columns, a verse to a row: "+ Compare" beside the translation picker
// chooses up to two more (`s.compare`, kept in the card's state).
//
// Each translation's text is cut into verses (`units`), and the rows are
// every verse any of them has, in order (`align`). A translation that leaves
// a verse out, or joins it to the one beside it, shows a dash in that row, so
// the others never slip out of line. Headings stay in their own column, at
// the verse they come before. Verse numbers show once, at the start of the
// row; highlights are kept per translation, as on the single page.
//
// A narrow card stacks the columns: each row then reads the verse in one
// translation under another, each with its name.
//
// The ESV's rules hold column by column: its "ESV" tag heads its column, its
// notice sits at the foot of that column, and its 500-verse / half-a-book
// limit is counted for the page as on the single page.
//
// Pure parts (units, align, tidy) run in node for test/run.js; `draw` and
// `control` need the page and the widget's helpers, passed in as `env`.
// ===================================================================

(function (root) {
  'use strict';

  const MAX_EXTRA = 2;                 // two more, three columns in all

  /** The saved choice, cleaned: up to two translation ids, no repeats. */
  function tidy(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const id of list) {
      if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id) || out.includes(id)) continue;
      out.push(id);
      if (out.length === MAX_EXTRA) break;
    }
    return out;
  }

  /**
   * A passage's blocks (bible-text.js) cut into verses:
   * Map('c.v' -> { c, v, num, poetry, parts: [{ h } | { piece, br, bi }] }), in order.
   * A heading belongs to the verse that begins after it; a verse that runs on
   * across paragraphs keeps a break where the paragraph or line ended.
   */
  function units(blocks) {
    const map = new Map();
    let heads = [];
    (blocks || []).forEach((b, bi) => {
      if (b.t === 'h') { heads.push({ h: b.text, bi }); return; }
      if (b.t !== 'p') return;
      (b.pieces || []).forEach((piece, i) => {
        const key = `${piece.c}.${piece.v}`;
        let u = map.get(key);
        const fresh = !u;
        if (fresh) {
          u = { c: piece.c, v: piece.v, num: !!piece.num, poetry: !!b.poetry, parts: [] };
          map.set(key, u);
        }
        if (heads.length) { u.parts.push(...heads); heads = []; }
        const last = u.parts[u.parts.length - 1];
        // A break before this piece when it starts a new line, or a new
        // paragraph, part-way through the verse.
        const br = !fresh && !!last && !last.h && (piece.br || i === 0);
        if (piece.num) u.num = true;
        u.parts.push({ piece, br, poetry: !!b.poetry });
      });
    });
    // A heading at the very end, after the last verse, is left out.
    return map;
  }

  /**
   * Several translations' verses into rows: [{ c, v, cells: [unit|null, …] }],
   * every verse any of them has, in chapter-and-verse order.
   */
  function align(cols) {
    const seen = new Map();
    for (const m of cols) for (const u of m.values()) {
      const k = `${u.c}.${u.v}`;
      if (!seen.has(k)) seen.set(k, { c: u.c, v: u.v });
    }
    const rows = [...seen.values()].sort((a, b) => a.c - b.c || a.v - b.v);
    return rows.map((r) => ({ c: r.c, v: r.v, cells: cols.map((m) => m.get(`${r.c}.${r.v}`) || null) }));
  }

  // ---------- the page ----------

  /**
   * The "+ Compare" button and the list it opens.
   * env: { el, s, versions() -> [{ id, abbrev, name }], main() -> id, change() }
   */
  function control(env) {
    const { el, s } = env;
    const panel = el('div.bib-cmp-pick', { hidden: true, role: 'group', 'aria-label': 'Translations to compare' });
    const button = el('button.btn.btn--small.bib-cmp-btn', {
      type: 'button', 'aria-expanded': 'false',
      onclick: () => { panel.hidden = !panel.hidden; refresh(); },
    });
    function chosen() {
      const ids = new Set(env.versions().map((v) => v.id));
      return s.compare.filter((id) => ids.has(id) && id !== env.main());
    }
    function set(list) {
      s.compare = tidy(list);
      env.change();
      refresh();
    }
    function refresh() {
      const on = chosen();
      const name = (id) => (env.versions().find((v) => v.id === id) || { abbrev: id }).abbrev;
      button.textContent = on.length ? `Compare: ${on.map(name).join(', ')}` : '+ Compare';
      button.title = on.length ? 'Change or stop the side-by-side translations' : 'Show this passage in two or three translations side by side';
      button.setAttribute('aria-pressed', on.length ? 'true' : 'false');
      button.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
      while (panel.firstChild) panel.firstChild.remove();
      if (panel.hidden) return;
      const main = env.versions().find((v) => v.id === env.main());
      panel.append(el('p.bib-cmp-say', { text: `Beside the ${main ? main.abbrev : 'translation above'}, up to ${MAX_EXTRA} more:` }));
      const list = el('div.bib-cmp-list');
      for (const v of env.versions()) {
        if (v.id === env.main()) continue;
        const picked = on.includes(v.id);
        list.append(el('button.chip.bib-cmp-chip', {
          type: 'button', title: v.name, 'aria-pressed': picked ? 'true' : 'false',
          disabled: !picked && on.length >= MAX_EXTRA,
          onclick: () => set(picked ? on.filter((id) => id !== v.id) : [...on, v.id]),
        }, v.abbrev));
      }
      panel.append(list);
      panel.append(el('div.bib-cmp-end', {}, [
        on.length ? el('button.btn.btn--small', { type: 'button', onclick: () => { set([]); panel.hidden = true; refresh(); } }, 'Stop comparing') : null,
        el('button.btn.btn--small', { type: 'button', onclick: () => { panel.hidden = true; refresh(); } }, 'Done'),
      ].filter(Boolean)));
    }
    return { button, panel, refresh, chosen };
  }

  /**
   * Draws every passage on screen side by side, then one foot of
   * copyright lines, a column to each translation.
   *
   * env: { el, B, T, P, places, s, reader, words, shown, columns: [{ id, abbrev }],
   *        blocksOf(data, ref), parallels(refs, atVerse), toggleXr(btn, key, at, ids, credit),
   *        citation(id, data), outside(href, text) }
   * Each shown item: { ref, data|error, xr, more: [{ data|error }] } — `more`
   * in the order of env.columns after the first.
   */
  function draw(env) {
    const { el, B, T, P, s, reader, words } = env;
    const n = env.columns.length;
    const foot = env.columns.map(() => ({ copy: new Set(), cites: new Map(), links: new Set(), notes: new Set() }));
    let esvVerses = 0;
    const esvChapters = new Map();
    let xrCredit = null;

    for (const item of env.shown) {
      const { ref, xr } = item;
      const book = B().bookOf(ref);
      const many = ref.c2 !== ref.c1;
      const cols = [{ data: item.data, error: item.error }, ...(item.more || env.columns.slice(1).map(() => ({ error: item.error })))];
      const section = el(`section.bib-pass.bib-cmp.bib-cmp--n${n}`);
      section.style.setProperty('--cols', String(n));
      section.append(el('header.bib-pass-head', {}, [el('h3.bib-ref', { text: B().label(ref) })]));

      const grid = el('div.bib-cmp-grid.bib-text');      // .bib-text: the spotlight's dimming applies
      // Column heads: each translation's tag over its own column.
      grid.append(el('div.bib-cmp-row.bib-cmp-top', {}, [
        el('span.bib-cmp-vn'),
        ...env.columns.map((v) => el('div.bib-cmp-cell', {}, [el('span.bib-ver-tag', { text: v.abbrev, title: v.name || v.abbrev })])),
      ]));

      const maps = cols.map((col, ci) => {
        if (col.error || !col.data) { foot[ci].notes.add(col.error || 'Could not load that passage.'); return new Map(); }
        let blocks;
        try { blocks = env.blocksOf(col.data, ref); } catch (e) { console.error(e); blocks = []; }
        T().findPlaces(blocks, env.places);
        if (col.data.version.id === 'esv') {
          const verses = new Set();
          const chs = new Set(esvChapters.get(ref.code) || []);
          for (const b of blocks) for (const p of b.pieces || []) if (p.num) { verses.add(`${p.c}.${p.v}`); chs.add(p.c); }
          const half = book.chapters > 2 ? Math.floor(book.chapters / 2) : book.chapters;
          if (esvVerses + verses.size > 500 || chs.size > half) {
            col.limited = true;
            foot[ci].notes.add(`The ESV allows 500 verses, or half of a book, on screen at once. Look ${B().label(ref)} up on its own to read it in the ESV.`);
            return new Map();
          }
          esvVerses += verses.size;
          esvChapters.set(ref.code, chs);
        }
        if (col.data.copyright) foot[ci].copy.add(col.data.copyright);
        if (col.data.cite) foot[ci].cites.set(col.data.version.id, col.data);
        else if (col.data.link) foot[ci].links.add(col.data.link);
        col.par = ci === 0 && s.headings && P() ? P().place(blocks, P().forPassage(ref), true) : null;
        return units(blocks);
      });

      const xv = (xr && xr.verses) || {};
      if (xr && Object.keys(xv).length) xrCredit = xr.credit;
      const colWords = cols.map(() => []);
      let lastC = ref.c1;
      for (const row of align(maps)) {
        if (many && row.c > lastC) {
          grid.append(el('p.bib-chap.bib-cmp-chap', { text: `${book.name} ${row.c}` }));
        }
        const cv = `${row.c}.${row.v}`;
        const keys = cols.map((col, ci) => (row.cells[ci] && col.data ? `${col.data.version.id}|${ref.code}.${row.c}.${row.v}` : null));
        const vn = el('span.bib-cmp-vn');
        if (row.v > 0 && row.cells.some((u) => u && u.num) && s.numbers) {
          vn.append(el('a.bib-vn', {
            href: B().blbUrl(ref, env.columns[0].abbrev, row.c, row.v),
            target: '_blank', rel: 'noopener noreferrer',
            title: `${book.name} ${row.c}:${row.v} on Blue Letter Bible`,
            // Tapped with a pen in hand, the number marks the verse in every column.
            'data-k': keys.filter(Boolean).join(' '),
          }, row.c > lastC ? `${row.c}:${row.v}` : String(row.v)));
        }
        if (row.c > lastC) lastC = row.c;
        const tr = el('div.bib-cmp-row', {}, [vn]);
        if (xv[cv]) {
          const at = `${book.name} ${row.c}:${row.v}`;
          vn.append(el('button.bib-xr', {
            type: 'button', title: `Cross references for ${at}`, 'aria-label': `Cross references for ${at}`, 'aria-expanded': 'false',
            onclick: (e) => {
              const btn = e.currentTarget;
              env.toggleXr(btn, keys.find(Boolean) || '', at, xv[cv], xr.credit);
              // Opened beside the number; moved to run under the whole row.
              const pop = btn.parentNode.querySelector('.bib-xr-pop');
              if (pop) tr.append(pop);
            },
          }, '•'));
        }
        const par0 = cols[0].par;
        row.cells.forEach((u, ci) => {
          const col = cols[ci];
          const v = env.columns[ci];
          const cell = el(`div.bib-cmp-cell${u && u.poetry ? '.bib-poem' : ''}`, { 'data-ver': v.abbrev });
          // A verse number with no words after it (the NIV's Matthew 17:21)
          // reads as a verse left out.
          const empty = u && !u.parts.some((p) => p.piece && p.piece.text.trim());
          if (!u || (empty && !(s.headings && u.parts.some((p) => p.h != null)))) {
            if (col.data && !col.limited) {
              cell.append(el('span.bib-cmp-gap', {
                text: '—',
                title: `Not in the ${v.abbrev} at ${row.c}:${row.v}: left out, or joined to a verse beside it`,
              }));
            }
            tr.append(cell);
            return;
          }
          const key = keys[ci];
          const verseP = el('p.bib-p');
          if (ci === 0 && par0 && par0.verses.has(cv) && u.num) { verseP.append(env.parallels(par0.verses.get(cv), true)); par0.verses.delete(cv); }
          let count = 0;
          let prev = null;
          let gap = false;             // a space owed before the next word
          for (const part of u.parts) {
            if (part.h != null) {
              if (!s.headings) continue;
              cell.append(el('h4.bib-h', { text: part.h }));
              if (ci === 0 && par0 && par0.heads.has(part.bi)) cell.append(env.parallels(par0.heads.get(part.bi), false));
              continue;
            }
            if (!cell.contains(verseP)) cell.append(verseP);
            if (part.br && prev) { verseP.append(el('br')); prev = null; gap = false; }
            else if (prev) gap = true;
            const piece = part.piece;
            let at = 0;
            for (const bit of piece.text.split(/(\s+)/)) {
              const from = at;
              at += bit.length;
              if (!bit) continue;
              if (/^\s+$/.test(bit)) { if (prev) gap = true; continue; }
              if (gap && prev) {
                // A space of its own, so a highlight can run across it.
                const sp = el('span.bib-sp', {}, ' ');
                prev.bibSpace = sp;
                verseP.append(sp);
              }
              gap = false;
              const runs = T().cut(bit, from, piece.places);
              const w = el('span.bib-w', { 'data-k': key, 'data-w': String(count) }, runs.map((r) => (r.place
                ? el('a.bib-place', {
                  href: B().mapsUrl(ref, r.place.name), target: '_blank', rel: 'noopener noreferrer',
                  title: `${r.place.name} — show it on Classroom Atlas, with ${B().label(ref)}`,
                }, r.text)
                : r.text)));
              colWords[ci].push(w);
              verseP.append(w);
              prev = w;
              count += 1;
            }
          }
          if (!cell.contains(verseP)) cell.append(verseP);
          tr.append(cell);
        });
        grid.append(tr);
      }
      // Column by column into the page's word list, so a drag with the
      // highlighter runs down one translation, not across the others.
      for (const list of colWords) for (const w of list) { w.dataset.i = String(words.length); words.push(w); }
      section.append(grid);
      reader.append(section);
    }

    // The foot: each translation's notice under its own column.
    const footRow = el('div.bib-cmp-row.bib-cmp-foot', {}, [el('span.bib-cmp-vn')]);
    env.columns.forEach((v, ci) => {
      const f = foot[ci];
      footRow.append(el('div.bib-cmp-cell', { 'data-ver': v.abbrev }, [
        el('p.bib-cmp-foot-tag', {}, [el('span.bib-ver-tag', { text: v.abbrev })]),
        ...[...f.notes].map((t) => el('p.bib-error', { text: t })),
        ...[...f.copy].map((t) => el('p', { text: t })),
        ...[...f.cites].map(([id, data]) => env.citation(id, data)),
        ...[...f.links].map((href) => el('p', {}, [env.outside(href, href.replace(/^https:\/\/(www\.)?|\/$/g, ''))])),
      ]));
    });
    const footer = el(`footer.bib-copy.bib-cmp-copy.bib-cmp--n${n}`, {}, [
      xrCredit ? el('p.bib-xr-note', {}, [env.outside(xrCredit.url, xrCredit.text)]) : null,
      el('div.bib-cmp-grid', {}, [footRow]),
    ].filter(Boolean));
    footer.style.setProperty('--cols', String(n));
    reader.append(footer);
  }

  const api = { tidy, units, align, control, draw, MAX_EXTRA };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DeskBibleCompare = api;
}(typeof window !== 'undefined' ? window : this));
