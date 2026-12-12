// ===================================================================
// Widget — Memory verse (this week's)
//
// The verse the class is learning this week, on its own small card: the
// text, the reference, and Practise, which opens it in memory verse mode
// (js/bible-memory.js) over the whole window. Opened larger, the card IS
// memory mode.
//
// A teacher pins it from the Bible card (Memorise → Pin as this week's
// verse), or types a reference here. Pinning again replaces it.
//
// Only the reference and translation are kept, never the words: the ESV may
// not be stored, so the text is asked for whenever the card is drawn. The
// server already caches the translations it is allowed to.
//
// A tool of its own rather than a mode of the Bible card: it sits on the
// desk all week at a small size, beside a Bible card that goes on being
// used for other passages, and it can be moved, coloured or removed alone.
// ===================================================================

(function (Desk) {
  'use strict';

  const { el } = Desk;
  const B = () => window.DeskBible;
  const M = () => window.DeskBibleMemory;
  const T = () => window.DeskBibleText;

  const tidy = (s) => {
    const m = M();
    if (m) { m.tidyPin(s); return; }
    // The server reads this file without bible-memory.js: the same rules.
    if (typeof s.ref !== 'string') s.ref = '';
    if (typeof s.version !== 'string') s.version = '';
  };

  Desk.widget({
    type: 'memoryverse',
    name: 'Memory verse',
    blurb: 'This week’s verse on the desk, and a way to learn it: the words go a step at a time.',
    icon: 'book',
    category: 'board',
    fills: true,
    students: true,
    size: { w: 4, h: 4 },
    min: { w: 3, h: 3 },
    added: '2026-12-12',
    news: 'Pin this week’s memory verse from the Bible card, then practise it: the words disappear a step at a time.',

    init(s) { tidy(s); },

    mount(ctx) {
      const s = ctx.state;
      let seq = 0;
      let mode = null;
      const fresh = M() && M().takePending();
      if (fresh) { Object.assign(s, fresh); tidy(s); ctx.save(); }

      const body = el('div.mvc');
      ctx.root.append(body);

      const ref = () => (s.ref && B() ? B().fromId(s.ref) : null);
      const label = () => { const r = ref(); return r ? B().label(r) : ''; };
      const fetchPassage = (v, id) => Desk.api.biblePassage(v, id);

      async function versionOrDefault() {
        if (s.version) return s.version;
        const v = await Desk.api.bibleVersions();
        s.version = v.default;
        const one = v.versions.find((x) => x.id === v.default);
        s.abbrev = one ? one.abbrev : '';
        return s.version;
      }

      function practise() {
        const r = ref();
        if (!r) return;
        if (mode) mode.close();
        mode = M().open(document.body, {
          label: label(), ref: r, version: s.version, abbrev: s.abbrev, fetchPassage, fixed: true,
          theme: s.theme, setTheme: (t) => { s.theme = t; ctx.save(); },
          onClose: () => { mode = null; },
        });
      }

      function typed() {
        const input = el('input.input.mvc-q', {
          type: 'text', maxlength: 120, placeholder: 'John 3:16', 'aria-label': 'This week’s memory verse',
          onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); set(); } },
        });
        const err = el('p.mvc-err', { 'aria-live': 'polite' });
        async function set() {
          const c = M().choose(input.value, B());
          if (c.error) { err.textContent = c.error; return; }
          s.ref = c.id;
          s.pinned = new Date().toISOString().slice(0, 10);
          try { await versionOrDefault(); } catch (e) { err.textContent = e.message || 'Could not reach the Bible just now.'; return; }
          ctx.save();
          draw();
        }
        return el('div.mvc-set', {}, [
          el('div.mvc-row', {}, [input, el('button.btn.btn--small', { onclick: set }, 'Set')]),
          err,
        ]);
      }

      function draw() {
        const mine = ++seq;
        if (ro) { ro.disconnect(); ro = null; }
        Desk.clear(body);
        const r = ref();
        if (!M() || !B()) { body.append(el('p.mvc-err', { text: 'The memory verse needs the Bible tool on this desk.' })); return; }

        if (ctx.expanded && r) {
          // Opened larger: the card is memory mode itself, no Close (the big
          // view's own close does that).
          body.classList.add('is-big');
          mode = M().open(body, {
            label: label(), ref: r, version: s.version, abbrev: s.abbrev, fetchPassage,
            theme: s.theme, setTheme: (t) => { s.theme = t; ctx.save(); },
          });
          return;
        }

        body.append(el('p.mvc-head', { text: 'This week’s memory verse' }));
        if (!r) {
          body.append(el('p.mvc-hint', { text: 'Pin one from the Bible card (Memorise), or type it here.' }), typed());
          return;
        }
        const text = el('p.mvc-text', {}, [el('span.mvc-wait', { text: '…' })]);
        const box = el('div.mvc-box', {}, [text]);
        const changing = el('div.mvc-change', { hidden: true }, [typed()]);
        body.append(box,
          el('p.mvc-ref', {}, [el('strong', { text: label() }), el('span.mvc-ver', { text: s.abbrev ? ` ${s.abbrev}` : '' })]),
          el('div.mvc-actions', {}, [
            el('button.btn.btn--small.btn--primary.mvc-go', { onclick: practise }, 'Practise'),
            el('button.btn.btn--small.mvc-edit', { onclick: () => { changing.hidden = !changing.hidden; } }, 'Change'),
          ]),
          changing,
          el('p.mvc-copy'));
        M().load(fetchPassage, s.version, r).then((got) => {
          if (mine !== seq) return;
          Desk.clear(text);
          text.textContent = got.tokens.map((t) => (t.br ? '\n' : t.w)).join(' ').replace(/ ?\n ?/g, '\n');
          body.querySelector('.mvc-copy').textContent = got.copyright;
          const refit = () => M().fit(box, text, { min: 10, max: 64 });
          refit();
          if (typeof ResizeObserver !== 'undefined') { ro = new ResizeObserver(() => requestAnimationFrame(refit)); ro.observe(box); }
        }, (e) => {
          if (mine !== seq) return;
          Desk.clear(text);
          text.append(el('span.mvc-err', { text: e.message || 'Could not get the verse.' }));
        });
      }

      let ro = null;
      const onPin = (e) => {
        if (e.detail.taken || ctx.expanded) return;
        e.detail.taken = true;
        Object.assign(s, e.detail.data);
        tidy(s);
        ctx.save();
        draw();
      };
      document.addEventListener('desk:memoryverse', onPin);
      draw();

      return {
        destroy() {
          seq += 1;
          if (ro) ro.disconnect();
          if (mode) mode.close();
          document.removeEventListener('desk:memoryverse', onPin);
        },
      };
    },
  });
}(window.Desk));
