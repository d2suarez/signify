// ===================================================================
// Teacher's Desk — Bible text into something to read
//
// One file for two apps. The Desk's Bible widget and Classroom Atlas's Bible
// tab both turn a passage from the server into blocks with this, and both find
// the places a passage names on those blocks, so a word is a place in one app
// exactly when it is in the other. Atlas keeps a verbatim copy at
// classroom-atlas/js/bible-text.js: change it here, then copy it across.
//
// Loaded as a plain script (window.DeskBibleText) and with require() in tests.
// fromHtml needs a browser (DOMParser); the rest runs anywhere.
// ===================================================================

(function (root) {
  'use strict';

  // ---------- turning an answer into something to read ----------
  //
  // Blocks: { t: 'h', text } a heading, or
  // { t: 'p', poetry, indent, pieces: [{ c, v, num, br, text }] } a paragraph.
  // Chapter labels are the reader's business, from each piece's `c`.
  // A verse can run across paragraphs; `num` marks the piece that begins it.

  function fromVerses(verses) {
    const blocks = [];
    let para = null;
    let chapter = null;
    for (const x of verses || []) {
      if (x.c !== chapter) {
        chapter = x.c;
        para = { t: 'p', poetry: false, indent: 0, pieces: [] };
        blocks.push(para);
      }
      para.pieces.push({ c: x.c, v: x.v, num: true, br: false, text: String(x.text || '').replace(/\s+/g, ' ').trim() });
    }
    return blocks;
  }

  const SKIP = /(^|\s)(note|notes|f|fe|x|r|sr|mr|fr|ft|fq|fqa|xo|xt|cl|cp|footnote|footnotes|crossref|crossrefs|audio|mp3link|extra_text|copyright|esv-copyright)(\s|$)/;
  const HEADING = /^(s\d?|ms\d?|mt\d?|d|sp|qa)$/;
  const POETRY = /^(q\d?|qc|qr|qm\d?|pi\d?|li\d?)$/;

  function fromHtml(html, ref) {
    const doc = new DOMParser().parseFromString(`<div id="bib-root">${html}</div>`, 'text/html');
    const rootNode = doc.getElementById('bib-root');
    const blocks = [];
    let c = ref.c1;
    let v = ref.v1 || 0;

    const clean = (t) => String(t).replace(/ /g, ' ').replace(/\s+/g, ' ');
    const classOf = (n) => String(n.getAttribute('class') || '').trim();

    function verseMarker(n) {
      const cls = classOf(n);
      if (n.tagName === 'B' && /(^|\s)(verse-num|chapter-num)(\s|$)/.test(cls)) {
        // ESV: id="v43003016-1" is book, chapter, verse.
        const m = /^v\d{2}(\d{3})(\d{3})/.exec(n.id || '');
        if (m) return { c: +m[1], v: +m[2] };
        const t = clean(n.textContent).trim();
        const cv = /^(\d+):(\d+)/.exec(t);
        if (cv) return { c: +cv[1], v: +cv[2] };
        return /^\d+$/.test(t) ? { c, v: +t } : null;
      }
      if (/(^|\s)v(\s|$)/.test(cls) || n.hasAttribute('data-number') && n.hasAttribute('data-sid')) {
        // API.Bible: <span data-number="16" data-sid="JHN 3:16" class="v">.
        const sid = /(\d+):(\d+)/.exec(n.getAttribute('data-sid') || '');
        if (sid) return { c: +sid[1], v: +sid[2] };
        const num = parseInt(n.getAttribute('data-number') || n.textContent, 10);
        return Number.isFinite(num) ? { c, v: num } : null;
      }
      return null;
    }

    function paragraph(node, poetry, indent) {
      const para = { t: 'p', poetry, indent, pieces: [] };
      let piece = null;
      let breakNext = false;

      const start = (num) => {
        piece = { c, v, num, br: breakNext && para.pieces.length > 0, text: '' };
        breakNext = false;
        para.pieces.push(piece);
      };

      (function walk(n) {
        for (const k of n.childNodes) {
          if (k.nodeType === 3) {
            const t = clean(k.nodeValue);
            if (!t.trim() && !piece) continue;
            if (!piece || breakNext) start(false);
            piece.text += t;
            continue;
          }
          if (k.nodeType !== 1) continue;
          const tag = k.tagName;
          const cls = classOf(k);
          if (tag === 'BR') { breakNext = true; continue; }
          const marker = verseMarker(k);
          if (marker) {
            c = marker.c; v = marker.v;
            start(true);
            continue;
          }
          if (tag === 'SUP' || tag === 'SCRIPT' || tag === 'STYLE' || SKIP.test(cls)) continue;
          // ESV poetry: each <span class="line"> is a line of its own.
          if (/(^|\s)line(\s|$)/.test(cls) && para.pieces.length) breakNext = true;
          walk(k);
        }
      }(node));

      for (const p of para.pieces) p.text = p.text.replace(/^\s+/, p.br || p === para.pieces[0] ? '' : ' ');
      para.pieces = para.pieces.filter((p) => p.num || p.text.trim());
      return para;
    }

    (function blocksOf(container) {
      for (const n of container.children) {
        const tag = n.tagName;
        const cls = classOf(n);
        const first = cls.split(/\s+/)[0] || '';
        if (tag === 'SCRIPT' || tag === 'STYLE' || SKIP.test(cls)) continue;
        if (tag === 'DIV' || tag === 'SECTION') { blocksOf(n); continue; }
        if (/^H[1-6]$/.test(tag) || HEADING.test(first)) {
          // A psalm's title ("A Psalm of David") carries a verse number in
          // some editions; that one is read, not shown as a heading.
          if (n.querySelector('.v, [data-number], b.verse-num')) { push(paragraph(n, false, 0)); continue; }
          const text = clean(n.textContent).trim();
          if (text) blocks.push({ t: 'h', text });
          continue;
        }
        const poetry = POETRY.test(first) || !!n.querySelector('.line') || /block-indent/.test(cls);
        const indent = poetry ? Math.max(1, parseInt((/\d/.exec(first) || ['1'])[0], 10)) : 0;
        push(paragraph(n, poetry, indent));
      }
    }(rootNode));

    function push(para) { if (para.pieces.length) blocks.push(para); }

    return blocks;
  }

  // ---------- the places a passage names ----------
  //
  // `places` is the atlas's gazetteer (window.BiblePlaces). Each paragraph is
  // read as one string, so a name split across verses or poetry lines is still
  // found and the matcher sees the words before a name ("the land of Canaan").
  // Headings are left out: "Jesus and the Woman of Samaria" is not the text.
  // Sets piece.places = [{ from, to, place }], offsets into piece.text.

  function paraText(para) {
    let text = '';
    const starts = [];
    para.pieces.forEach((p, i) => { if (i) text += ' '; starts.push(text.length); text += p.text; });
    return { text, starts };
  }

  function findPlaces(blocks, places) {
    for (const b of blocks || []) {
      if (b.t !== 'p') continue;
      for (const p of b.pieces) p.places = [];
      if (!places) continue;
      const { text, starts } = paraText(b);
      let at = 0;
      for (const h of places.matches(text)) {
        if (h.index < at) continue;            // overlapping match, keep the first (as annotate() does)
        at = h.end;
        b.pieces.forEach((p, i) => {
          const from = Math.max(h.index, starts[i]);
          const to = Math.min(h.end, starts[i] + p.text.length);
          if (from < to) p.places.push({ from: from - starts[i], to: to - starts[i], place: h.place });
        });
      }
    }
    return blocks;
  }

  /** The reading text alone, a paragraph per line: what the place list and route read. */
  function plainText(blocks) {
    return (blocks || []).filter((b) => b.t === 'p').map((b) => paraText(b).text).join('\n');
  }

  /**
   * One run of text cut where the places are: [{ text, place|null }], for a
   * word or a whole piece. `from` is where `text` starts inside the piece.
   */
  function cut(text, from, spans) {
    const out = [];
    let at = 0;
    for (const s of spans || []) {
      const a = Math.max(0, s.from - from);
      const b = Math.min(text.length, s.to - from);
      if (b <= a || a < at) continue;
      if (a > at) out.push({ text: text.slice(at, a), place: null });
      out.push({ text: text.slice(a, b), place: s.place });
      at = b;
    }
    if (at < text.length) out.push({ text: text.slice(at), place: null });
    return out;
  }

  const api = { fromVerses, fromHtml, findPlaces, plainText, cut };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DeskBibleText = api;
}(typeof window !== 'undefined' ? window : this));
