// ===================================================================
// Widget — Companion books
//
// Books read alongside the Bible, and never as part of it: Ellen G. White,
// the commentaries of Clarke, Wesley, Henry and Barnes, and books by Bunyan,
// Spurgeon, Murray, Smith, Andrews and Waggoner, each with its tradition
// named and a note on the author and each book. Browse the books, or type a
// passage to find what they wrote on it. Everything opens where the text is
// published (EGW Writings, Bible Hub, CCEL, Project Gutenberg, the Internet
// Archive). The data and sources are in public/js/companion-books.js.
//
// The card itself is a tool (`companions`); each author is a switch of its
// own (`companions-<id>`), set per role in Signify ID's Tools by role, so a
// school can take an author off its whole campus. The Bible widget's
// "Companion reading" box follows the same author switches. On for
// students too (the owner's choice, 2026-12-05); a school can still turn
// any author off for students in Tools by role.
// ===================================================================

(function (Desk) {
  'use strict';

  const { el, icon } = Desk;
  const C = () => window.DeskCompanions;
  const B = () => window.DeskBible;

  Desk.widget({
    type: 'companions',
    name: 'Companion books',
    blurb: 'Ellen G. White, classic commentaries (Clarke, Wesley, Henry, Barnes) and books by Bunyan, Spurgeon, Murray and early Adventist writers, beside the Bible: what they wrote on a passage, opened where it is published. Not Scripture.',
    icon: 'books',
    category: 'board',
    students: true,
    fills: true,
    size: { w: 4, h: 6 },
    min: { w: 3, h: 4 },

    init(s) {
      if (typeof s.book !== 'string' || !/^[A-Za-z]{1,6}$/.test(s.book)) s.book = '';
      if (typeof s.find !== 'string') s.find = '';
      s.find = s.find.slice(0, 120);
    },

    mount(ctx) {
      const s = ctx.state;
      // Only the authors this person's school allows (Tools by role in
      // Signify ID, one switch per author).
      const ids = C().allowedFrom(ctx.me && ctx.me.tools);
      const cols = C().COLLECTIONS.filter((c) => ids.includes(c.id));

      const find = el('input.input.comp-find', {
        type: 'search', maxlength: 120, value: s.find, enterkeyhint: 'search',
        placeholder: 'A passage, e.g. John 4',
        'aria-label': 'Find what these books say on a Bible passage',
        oninput: () => { s.find = find.value; ctx.save(); draw(); },
      });
      const body = el('div.comp-body');
      const wrap = el('div.comp', {}, [
        el('p.comp-tag', {}, [el('span', { svg: icon('books', 15) }), ' Companion reading']),
        el('p.comp-note', {}, [el('strong', { text: 'Not Scripture.' }), ' These books are read alongside the Bible and tested by it.']),
        cols.length ? find : null,
        body,
      ].filter(Boolean));
      ctx.root.append(wrap);

      const chapterRow = (ch, showBook) => el('li', {}, [
        el('a.comp-link', {
          href: C().readUrl(ch), target: '_blank', rel: 'noopener noreferrer',
          title: `Open on ${ch.book.collection.source.name}: ${ch.book.title}, ${C().chapterLabel(ch)}`,
        }, [
          showBook ? el('span.comp-book', { text: ch.book.title }) : null,
          el('span.comp-ch', { text: C().chapterLabel(ch) }),
          ch.based ? el('span.comp-on', { text: `Written on ${C().basedLabel(ch)}${ch.fixed ? ' (corrected)' : ''}`, title: ch.fixed || '' }) : null,
        ].filter(Boolean)),
      ]);

      const section = (col, kids) => el('section.comp-section', {}, [
        el('p.comp-author', { text: C().authorLabel(col) }),
        el('details.comp-about', {}, [el('summary', { text: `About ${col.name}` }), el('p', { text: col.about })]),
        ...kids,
      ]);
      const bookAbout = (b) => (b.about ? el('details.comp-about.comp-about--book', {}, [el('summary', { text: 'About this book' }), el('p', { text: b.about })]) : null);
      const source = (col) => el('p.comp-src', {}, [
        'Opens on ', el('a', { href: col.source.url, target: '_blank', rel: 'noopener noreferrer', text: col.source.name }), `: ${col.sourceNote}.`,
      ]);

      function draw() {
        Desk.clear(body);
        if (!cols.length) { body.append(el('p.comp-none', { text: 'Your school has not turned on any companion books for you.' })); return; }
        const q = s.find.trim();
        if (q) {
          const { refs, errors } = B().parse(q);
          if (!refs.length) { body.append(el('p.comp-none', { text: errors[0] || 'Type a Bible passage.' })); return; }
          const which = refs.map((r) => B().label(r)).join(', ');
          let any = false;
          for (const col of cols) {
            const seen = new Set();
            const hits = [];
            for (const r of refs) for (const ch of C().parallels(r, 40, [col.id])) {
              const k = `${ch.book.code}.${ch.n}.${C().readUrl(ch)}`;
              if (!seen.has(k)) { seen.add(k); hits.push(ch); }
            }
            if (!hits.length) continue;
            any = true;
            body.append(section(col, [el('ul.comp-list', {}, hits.map((ch) => chapterRow(ch, true)))]));
          }
          if (!any) body.append(el('p.comp-none', { text: `Nothing in these books is written on ${which}.` }));
          return;
        }
        const book = C().books.find((b) => b.code === s.book && ids.includes(b.collection.id) && b.chapters.length);
        if (book) {
          body.append(el('div.comp-top', {}, [
            el('button.btn.btn--small', { onclick: () => { s.book = ''; ctx.save(); draw(); } }, '← Books'),
            el('p.comp-title', { text: `${book.title} (${book.year})` }),
          ]));
          if (book.about) body.append(el('p.comp-book-note', { text: book.about }));
          if (book.note) body.append(el('p.comp-book-note', { text: book.note }));
          body.append(el('ul.comp-list', {}, book.chapters.map((ch) => chapterRow(ch, false))));
          body.append(source(book.collection));
          return;
        }
        for (const col of cols) {
          const items = C().books.filter((b) => b.collection === col).map((b) => {
            const linked = b.chapters.filter((ch) => ch.ranges.length).length;
            const meta = b.chapters.length
              ? `${b.year} · ${b.chapters.length} chapters${linked ? ` · ${linked} on Bible passages` : ''}`
              : `${b.year}${b.note ? ` · ${b.note}` : ''}`;
            const kids = [el('span.comp-book', { text: b.title }), el('span.comp-meta', { text: meta })];
            return el('li', {}, [b.chapters.length
              ? el('button.comp-pick', { onclick: () => { s.book = b.code; ctx.save(); draw(); } }, kids)
              : el('a.comp-pick.comp-link', { href: b.url, target: '_blank', rel: 'noopener noreferrer', title: `Open ${b.title} on ${col.source.name}` }, kids),
            bookAbout(b)].filter(Boolean));
          });
          body.append(section(col, [el('ul.comp-books', {}, items), source(col)]));
        }
      }

      draw();
      return {};
    },
  });
}(window.Desk));
