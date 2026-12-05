// ===================================================================
// Widget — Companion books
//
// Books read alongside the Bible, and never as part of it: for now Ellen G.
// White's own books (whole books she wrote, no compilations). Browse a book's
// chapters, or type a passage to find the chapters written on it. Every
// chapter opens on EGW Writings, the White Estate's official edition, where
// its own audio plays too. The data and its sources are in
// public/js/companion-books.js.
//
// Being its own tool is what makes it a switch: a school chooses per role in
// Signify ID (Tools by role) who has it, and the Bible widget shows its
// "Companion reading" box only to those who do. Off for students by default,
// like every new tool, until the owner decides otherwise.
// ===================================================================

(function (Desk) {
  'use strict';

  const { el, icon } = Desk;
  const C = () => window.DeskCompanions;
  const B = () => window.DeskBible;

  Desk.widget({
    type: 'companions',
    name: 'Companion books',
    blurb: 'Ellen G. White’s books beside the Bible: the chapters written on a passage, to read or listen to. Not Scripture.',
    icon: 'books',
    category: 'board',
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
      const col = C().COLLECTIONS[0];

      const find = el('input.input.comp-find', {
        type: 'search', maxlength: 120, value: s.find, enterkeyhint: 'search',
        placeholder: 'A passage, e.g. John 4',
        'aria-label': 'Find the chapters written on a Bible passage',
        oninput: () => { s.find = find.value; ctx.save(); draw(); },
      });
      const body = el('div.comp-body');
      const wrap = el('div.comp', {}, [
        el('p.comp-tag', {}, [el('span', { svg: icon('books', 15) }), ' Companion reading']),
        el('p.comp-note', {}, [el('strong', { text: col.notice.split('. ')[0] + '.' }), ' ' + col.notice.split('. ').slice(1).join('. ')]),
        find,
        body,
      ]);
      ctx.root.append(wrap);

      const chapterRow = (ch, showBook) => el('li', {}, [
        el('a.comp-link', {
          href: C().readUrl(ch), target: '_blank', rel: 'noopener noreferrer',
          title: `Read or listen on EGW Writings: ${ch.book.title}, ${C().chapterLabel(ch)}`,
        }, [
          showBook ? el('span.comp-book', { text: ch.book.title }) : null,
          el('span.comp-ch', { text: C().chapterLabel(ch) }),
          ch.ranges.length ? el('span.comp-on', { text: `Written on ${C().basedLabel(ch)}${ch.fixed ? ' (corrected)' : ''}`, title: ch.fixed || '' }) : null,
        ].filter(Boolean)),
      ]);

      function draw() {
        Desk.clear(body);
        const q = s.find.trim();
        if (q) {
          const { refs, errors } = B().parse(q);
          if (!refs.length) { body.append(el('p.comp-none', { text: errors[0] || 'Type a Bible passage.' })); return; }
          const seen = new Set();
          const hits = [];
          for (const r of refs) for (const ch of C().parallels(r, 40)) {
            const k = `${ch.book.code}.${ch.n}`;
            if (!seen.has(k)) { seen.add(k); hits.push(ch); }
          }
          const which = refs.map((r) => B().label(r)).join(', ');
          if (!hits.length) { body.append(el('p.comp-none', { text: `None of these chapters is written on ${which}.` })); return; }
          body.append(el('p.comp-head', { text: `Written on ${which}` }));
          body.append(el('ul.comp-list', {}, hits.map((ch) => chapterRow(ch, true))));
          return;
        }
        const book = C().books.find((b) => b.code === s.book);
        if (book) {
          body.append(el('div.comp-top', {}, [
            el('button.btn.btn--small', { onclick: () => { s.book = ''; ctx.save(); draw(); } }, '← Books'),
            el('p.comp-title', { text: `${book.title} (${book.year})` }),
          ]));
          if (book.note) body.append(el('p.comp-book-note', { text: book.note }));
          body.append(el('ul.comp-list', {}, book.chapters.map((ch) => chapterRow(ch, false))));
          return;
        }
        body.append(el('ul.comp-books', {}, C().books.map((b) => {
          const linked = b.chapters.filter((ch) => ch.ranges.length).length;
          return el('li', {}, [el('button.comp-pick', { onclick: () => { s.book = b.code; ctx.save(); draw(); } }, [
            el('span.comp-book', { text: b.title }),
            el('span.comp-meta', { text: `${b.year} · ${b.chapters.filter((ch) => ch.n).length} chapters${linked ? ` · ${linked} on Bible passages` : ''}` }),
          ])]);
        })));
        body.append(el('p.comp-src', {}, [
          'Chapters open on ',
          el('a', { href: col.source.url, target: '_blank', rel: 'noopener noreferrer', text: col.source.name }),
          ', the official edition, where the White Estate’s own audio plays too.',
        ]));
      }

      draw();
      return {};
    },
  });
}(window.Desk));
