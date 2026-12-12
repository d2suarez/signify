// ===================================================================
// Bible widget — saved lessons
//
// A teacher keeps the current lookup as a named lesson: its passages in
// order, the translation, their highlights on those verses, and a note per
// passage or for the whole lesson. "Lessons" lists them; opening one steps
// through its passages (the arrows, or ←/→ in the big view and reading
// mode). A lesson can be sent to Signify classes the teacher teaches, and
// those pupils' Bible cards list it under "From your teachers": the
// teacher's highlights show as a coloured underline beneath the pupil's own,
// read-only.
//
// Only references, word positions and notes go to the server
// (server/lessons.js); the text is looked up afresh each time, like any
// lookup. Which lesson is open is kept on the card (s.lesson = { id, step }).
//
// widgets/bible.js calls DeskBibleLessons.attach(host) once per mount and
// uses what it returns: a toolbar button, a bar above the reader, a panel
// in the picker, notes under each passage, the teacher's marks for paint(),
// a hook after each highlight, and the arrow keys.
// ===================================================================

(function (root) {
  'use strict';

  const req = (method, path, body) => root.Desk.api.bibleLessons(method, path, body);

  // One list per page, shared by every Bible card, refreshed when changed.
  let listing = null;
  const listeners = new Set();
  function fetchList(fresh) {
    if (!listing || fresh) listing = req('GET', '').catch((e) => { listing = null; throw e; });
    return listing;
  }
  function changed() { listing = null; for (const fn of listeners) fn(); }

  function attach(h) {
    const { el, s, B } = h;
    const Desk = root.Desk;
    let data = null;               // { mine, sent, classesOk, canKeep }
    let open = null;               // the lesson open on this card
    let editing = null;            // a working copy in the editor
    let classes = null;            // teacher's sendable classes, when asked
    let syncTimer = null;
    let alive = true;

    // ----- state on the card -----
    if (!s.lesson || typeof s.lesson !== 'object' || typeof s.lesson.id !== 'string' || !/^les_[\w-]{4,40}$/.test(s.lesson.id)) s.lesson = null;
    else s.lesson = { id: s.lesson.id, step: Number.isInteger(s.lesson.step) && s.lesson.step >= -1 && s.lesson.step < 30 ? s.lesson.step : 0 };

    const bar = el('div.bib-lesson', { hidden: true });

    async function load(fresh) {
      try {
        data = await fetchList(fresh);
      } catch (e) {
        data = { mine: [], sent: [], classesOk: false, canKeep: false, error: e.message };
      }
      if (!alive) return;
      if (s.lesson) {
        const l = find(s.lesson.id);
        if (l) { open = l; drawBar(); } else if (!data.error) { s.lesson = null; open = null; h.save(); drawBar(); }
      }
    }
    const find = (id) => (data ? [...data.mine, ...data.sent].find((l) => l.id === id) : null) || null;
    const onChange = () => load(true).then(() => { if (h.panelOpen()) drawPanel(); h.redraw(); });
    listeners.add(onChange);

    const refOf = (p) => B().fromId(p.r);
    /** The card's highlights in this version on these references' verses. */
    function marksIn(version, refs) {
      const out = {};
      for (const [k, v] of Object.entries(s.marks)) {
        const m = /^(.+)\|([1-3A-Z]{3})\.(\d+)\.(\d+)$/.exec(k);
        if (!m || m[1] !== version) continue;
        const c = +m[3]; const vv = +m[4];
        if (refs.some((r) => r && r.code === m[2] && c >= r.c1 && c <= r.c2
          && (r.v1 == null || ((c > r.c1 || vv >= r.v1) && (c < r.c2 || vv <= r.v2))))) out[k] = v;
      }
      return out;
    }
    const labelOf = (p) => { const r = refOf(p); return r ? B().label(r) : p.r; };
    const queryOf = (l, step) => (step < 0 ? l.passages : [l.passages[step]]).map(labelOf).join('; ');

    // ----- opening and stepping -----
    function openLesson(l, step = 0) {
      open = l;
      s.lesson = { id: l.id, step };
      if (l.mine) {
        // A teacher's own lesson: its highlights go onto their card, where
        // they can change them; the lesson follows (marked()).
        for (const [k, v] of Object.entries(l.marks || {})) s.marks[k] = v.map((r) => r.slice());
      }
      h.setVersion(l.version);
      h.closePanel();
      drawBar();
      h.show(queryOf(l, step));
    }

    /** Next or previous passage. Handled = true; at either end it stays put (the spotlight's edge, `edge`, then just stops). */
    function step(dir, { edge = false } = {}) {
      if (!open || s.lesson.step < 0) return false;
      const next = s.lesson.step + dir;
      if (next < 0 || next >= open.passages.length) return !edge;
      s.lesson.step = next;
      drawBar();
      h.show(queryOf(open, next));
      return true;
    }

    function close() {
      open = null;
      s.lesson = null;
      h.save();
      drawBar();
      h.redraw();
    }

    function drawBar() {
      Desk.clear(bar);
      bar.hidden = !open;
      if (!open) return;
      const n = open.passages.length;
      const at = s.lesson.step;
      const all = at < 0;
      const head = el('div.bib-lesson-head', {}, [
        el('span.bib-lesson-tag', { text: open.mine ? 'Lesson' : `From ${open.from}` }),
        el('strong.bib-lesson-name', { text: open.name }),
        el('span.bib-group', {}, [
          el('button.icon-btn.bib-tbtn.bib-prev', { title: 'Previous passage', 'aria-label': 'Previous passage', svg: Desk.icon('chevron', 18), disabled: all || at === 0, onclick: () => step(-1) }),
          el('span.bib-lesson-at', { text: all ? `All ${n}` : `${at + 1} of ${n}` }),
          el('button.icon-btn.bib-tbtn.bib-next', { title: 'Next passage', 'aria-label': 'Next passage', svg: Desk.icon('chevron', 18), disabled: all || at === n - 1, onclick: () => step(1) }),
        ]),
        n > 1 ? el('button.btn.btn--small', {
          'aria-pressed': all ? 'true' : 'false', title: 'Show every passage of the lesson at once',
          onclick: () => { s.lesson.step = all ? 0 : -1; drawBar(); h.show(queryOf(open, s.lesson.step)); },
        }, 'All passages') : null,
        el('button.icon-btn.bib-tbtn', { title: 'Close the lesson', 'aria-label': 'Close the lesson', svg: Desk.icon('close', 16), onclick: close }),
      ].filter(Boolean));
      bar.append(head);
      if (open.note) bar.append(el('p.bib-lesson-note', { text: open.note }));
      if (!open.mine && Object.keys(open.marks || {}).length) {
        bar.append(el('p.bib-lesson-key', { text: `Underlined: ${open.from}’s highlights. Yours are on top.` }));
      }
    }

    // ----- what the reader asks for -----
    /** The note for one passage on screen, when it is a passage of the open lesson. */
    function passageNote(ref) {
      if (!open) return null;
      const id = B().toId(ref);
      const p = open.passages.find((x) => x.r === id);
      return p && p.note ? el('p.bib-lesson-pnote', { text: p.note }) : null;
    }

    /** The teacher's highlights on a verse, for a lesson sent to this pupil: { word: colour }. */
    function overlay(key, expand) {
      if (!open || open.mine || !open.marks || !open.marks[key]) return null;
      return expand(open.marks[key]);
    }

    /** After the teacher highlights: their own open lesson takes the change, a moment later. */
    function marked() {
      if (!open || !open.mine) return;
      clearTimeout(syncTimer);
      const l = open;
      syncTimer = setTimeout(() => {
        const marks = marksIn(l.version, l.passages.map(refOf));
        req('PUT', `/${encodeURIComponent(l.id)}`, { marks }).then((r) => { l.marks = r.lesson.marks; }, (e) => Desk.toast(e.message || 'Could not save the lesson’s highlights.', 'warn'));
      }, 1200);
    }

    // ----- the panel -----
    const button = () => el('button.btn.btn--small.bib-lessons-btn', {
      'aria-expanded': h.panelOpen() ? 'true' : 'false',
      title: 'Saved lessons',
      onclick: () => {
        if (h.panelOpen()) { h.closePanel(); return; }
        editing = null;
        h.openPanel();
        // Fresh each time it opens: a lesson may have been sent from another tab.
        load(true).then(() => { if (alive && h.panelOpen()) drawPanel(); });
      },
    }, [el('span', { svg: Desk.icon('list', 15) }), ' Lessons']);

    let panel = null;
    function drawPanel(into) {
      if (into) panel = into;
      if (!panel) return;
      Desk.clear(panel);
      panel.append(el('div.bib-pick-top', {}, [
        el('button.btn.btn--small', { onclick: () => { editing = null; h.closePanel(); } }, '← Back'),
        el('p.bib-pick-head', { text: editing ? 'Edit lesson' : 'Lessons' }),
      ]));
      if (!data) { panel.append(el('p.bib-wait', { text: 'Loading…' })); load().then(() => drawPanel()); return; }
      if (editing) { drawEditor(); return; }
      if (data.error) panel.append(el('p.bib-error', { text: data.error }));

      if (data.canKeep) {
        const refs = h.refs();
        const name = el('input.input.bib-lesson-in', { maxlength: 80, placeholder: 'Week 3 – The Good Samaritan', 'aria-label': 'Lesson name' });
        const keep = el('button.btn.btn--small.btn--primary', {
          disabled: !refs.length,
          onclick: async () => {
            keep.disabled = true;
            try {
              const marks = marksIn(s.version, refs);
              const r = await req('POST', '', {
                name: name.value || refs.map((x) => B().label(x)).join(', '),
                version: s.version,
                passages: refs.map((x) => ({ r: B().toId(x), note: '' })),
                marks,
              });
              Desk.toast(`Kept “${r.lesson.name}”.`);
              changed();
              editing = clone(r.lesson);
              await load(true);
              drawPanel();
            } catch (e) { Desk.toast(e.message || 'Could not keep that lesson.', 'warn'); keep.disabled = false; }
          },
        }, 'Keep as a lesson');
        panel.append(el('div.bib-lesson-keep', {}, [
          el('p.bib-lesson-hint', { text: refs.length ? `Keep ${refs.map((x) => B().label(x)).join(', ')} (${h.abbrev()}) with your highlights:` : 'Look up a passage or two first, then keep them here as a lesson.' }),
          el('div.bib-bar', {}, [name, keep]),
        ]));
        panel.append(el('p.bib-pick-head', { text: 'Your lessons' }));
        if (!data.mine.length) panel.append(el('p.hint', { text: 'None yet.' }));
        const list = el('ul.bib-lesson-list');
        data.mine.forEach((l, i) => list.append(row(l, i)));
        panel.append(list);
      }

      if (data.sent.length || !data.canKeep) {
        panel.append(el('p.bib-pick-head', { text: 'From your teachers' }));
        if (!data.classesOk) panel.append(el('p.bib-error', { text: 'Could not check your classes just now. Try again in a moment.' }));
        else if (!data.sent.length) panel.append(el('p.hint', { text: 'Nothing has been sent to your classes yet.' }));
        const list = el('ul.bib-lesson-list');
        for (const l of data.sent) list.append(row(l, -1));
        panel.append(list);
      }
    }

    function row(l, i) {
      const summary = l.passages.map(labelOf).join(' · ');
      const meta = l.mine
        ? (l.sentTo.length ? `Sent to ${l.sentTo.map((c) => c.className || 'a class').join(', ')}` : '')
        : `${l.from}${l.className ? ` · ${l.className}` : ''}`;
      const move = (by) => async () => {
        const ids = data.mine.map((x) => x.id);
        const j = i + by;
        if (j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        try { await req('PUT', '/order', { ids }); changed(); } catch (e) { Desk.toast(e.message, 'warn'); }
      };
      return el('li.bib-lesson-row', {}, [
        el('button.bib-lesson-open', { title: `Open ${l.name}`, onclick: () => openLesson(l, 0) }, [
          el('span.bib-shelf-title', { text: l.name }),
          el('span.bib-shelf-by', { text: summary }),
          meta ? el('span.bib-lesson-meta', { text: meta }) : null,
        ].filter(Boolean)),
        l.mine ? el('span.bib-group', {}, [
          el('button.icon-btn.bib-tbtn', { title: 'Move up', 'aria-label': `Move ${l.name} up`, disabled: i === 0, onclick: move(-1) }, '↑'),
          el('button.icon-btn.bib-tbtn', { title: 'Move down', 'aria-label': `Move ${l.name} down`, disabled: i === data.mine.length - 1, onclick: move(1) }, '↓'),
          el('button.btn.btn--small', { onclick: () => { editing = clone(l); classes = null; drawPanel(); } }, 'Edit'),
        ]) : null,
      ].filter(Boolean));
    }

    const clone = (l) => JSON.parse(JSON.stringify(l));

    function drawEditor() {
      const l = editing;
      const name = el('input.input', { maxlength: 80, value: l.name, 'aria-label': 'Lesson name', oninput: () => { l.name = name.value; } });
      const note = el('textarea.input.bib-lesson-ta', { maxlength: 1500, rows: 2, placeholder: 'A note for the whole lesson (optional)', 'aria-label': 'Note for the whole lesson', oninput: () => { l.note = note.value; } });
      note.value = l.note || '';
      const passages = el('ol.bib-lesson-passages');
      const drawPassages = () => {
        Desk.clear(passages);
        l.passages.forEach((p, i) => {
          const ta = el('textarea.input.bib-lesson-ta', { maxlength: 600, rows: 1, placeholder: 'A note for this passage (optional)', 'aria-label': `Note for ${labelOf(p)}`, oninput: () => { p.note = ta.value; } });
          ta.value = p.note || '';
          const swap = (j) => () => { [l.passages[i], l.passages[j]] = [l.passages[j], l.passages[i]]; drawPassages(); };
          passages.append(el('li', {}, [
            el('div.bib-lesson-prow', {}, [
              el('strong', { text: labelOf(p) }),
              el('span.bib-group', {}, [
                el('button.icon-btn.bib-tbtn', { title: 'Earlier', 'aria-label': `Move ${labelOf(p)} earlier`, disabled: i === 0, onclick: swap(i - 1) }, '↑'),
                el('button.icon-btn.bib-tbtn', { title: 'Later', 'aria-label': `Move ${labelOf(p)} later`, disabled: i === l.passages.length - 1, onclick: swap(i + 1) }, '↓'),
                el('button.icon-btn.bib-tbtn', { title: 'Take out', 'aria-label': `Take ${labelOf(p)} out`, disabled: l.passages.length < 2, svg: Desk.icon('close', 14), onclick: () => { l.passages.splice(i, 1); drawPassages(); } }),
              ]),
            ]),
            ta,
          ]));
        });
      };
      drawPassages();
      const add = el('input.input', { maxlength: 200, placeholder: 'Add passages: Rom 13:8-10, 1 John 4:7', 'aria-label': 'Add passages' });
      const addBtn = el('button.btn.btn--small', {
        onclick: () => {
          const { refs, errors } = B().parse(add.value);
          if (errors.length) Desk.toast(errors.join(' '), 'warn');
          for (const r of refs) if (l.passages.length < 30) l.passages.push({ r: B().toId(r), note: '' });
          add.value = '';
          drawPassages();
        },
      }, 'Add');

      const sendBox = el('div.bib-lesson-send');
      const drawSend = () => {
        Desk.clear(sendBox);
        sendBox.append(el('p.bib-pick-head', { text: 'Send to classes' }));
        if (!classes) {
          sendBox.append(el('p.bib-wait', { text: 'Asking Signify ID for your classes…' }));
          req('GET', '/classes').then((r) => { classes = r.classes; drawSend(); }, (e) => { Desk.clear(sendBox); sendBox.append(el('p.bib-error', { text: e.message })); });
          return;
        }
        if (!classes.length) { sendBox.append(el('p.hint', { text: 'You have no Signify classes to send to. Typed-in class lists cannot receive lessons: those pupils have no accounts.' })); return; }
        const on = new Set(l.sentTo.map((c) => c.classId));
        for (const c of classes) {
          const box = el('input', { type: 'checkbox', checked: on.has(c.id), onchange: () => { if (box.checked) on.add(c.id); else on.delete(c.id); l._send = [...on]; } });
          sendBox.append(el('label.bib-lesson-class', {}, [box, ` ${c.name}`]));
        }
        sendBox.append(el('p.hint', { text: 'Pupils in a class you tick see this lesson in their Bible card, with your highlights and notes, and cannot change it.' }));
      };
      drawSend();

      const save = el('button.btn.btn--small.btn--primary', {
        onclick: async () => {
          save.disabled = true;
          try {
            const r = await req('PUT', `/${encodeURIComponent(l.id)}`, { name: l.name, note: l.note, passages: l.passages.map((p) => ({ r: p.r, note: p.note })) });
            if (l._send) await req('PUT', `/${encodeURIComponent(l.id)}/send`, { classIds: l._send });
            Desk.toast(`Saved “${r.lesson.name}”.`);
            editing = null;
            changed();
          } catch (e) { Desk.toast(e.message || 'Could not save the lesson.', 'warn'); save.disabled = false; }
        },
      }, 'Save');
      const del = el('button.btn.btn--small.btn--danger', {
        onclick: async () => {
          const yes = await Desk.ask({ title: `Delete “${l.name}”?`, body: l.sentTo.length ? 'It goes from your lessons and from the classes it was sent to. This cannot be undone.' : 'This cannot be undone.', confirmLabel: 'Delete', danger: true });
          if (!yes) return;
          try {
            await req('DELETE', `/${encodeURIComponent(l.id)}`);
            if (open && open.id === l.id) close();
            editing = null;
            changed();
          } catch (e) { Desk.toast(e.message, 'warn'); }
        },
      }, 'Delete');

      panel.append(el('div.bib-lesson-edit', {}, [
        name,
        el('p.bib-lesson-hint', { text: `${(h.versionName(l.version))} · highlights are changed by opening the lesson and marking the text.` }),
        note,
        el('p.bib-pick-head', { text: 'Passages, in order' }),
        passages,
        el('div.bib-bar', {}, [add, addBtn]),
        sendBox,
        el('div.bib-bar.bib-lesson-actions', {}, [
          save,
          el('button.btn.btn--small', { onclick: () => { editing = null; drawPanel(); } }, 'Cancel'),
          el('span', { style: { flex: '1' } }),
          del,
        ]),
      ]));
    }

    load();

    return {
      bar,
      button,
      drawPanel,
      passageNote,
      overlay,
      marked,
      step,
      isOpen: () => !!open,
      destroy() { alive = false; clearTimeout(syncTimer); listeners.delete(onChange); },
    };
  }

  root.DeskBibleLessons = { attach };
}(window));
