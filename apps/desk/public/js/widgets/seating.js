// ===================================================================
// Widget — Seating plan
//
// A room you arrange, and a class you sit in it.
//
// Three decisions shape the whole thing:
//
//   * The plan belongs to the CLASS, not to the widget. One seating widget
//     holds a plan per class and switching the picker switches the room, so a
//     teacher with five classes needs one card, not five.
//   * The card is read-only. A seating chart's job during a lesson is to be
//     looked at — dragging a child across the room by accident while taking
//     the register is not a feature. Editing happens in the big view.
//   * Every drag has a tap equivalent. Interactive whiteboards and tablets
//     make drag-and-drop miserable; tap a name, tap a seat does the same job.
//
// Geometry is in grid cells, not pixels, so the same plan draws at thumbnail
// size on the card and wall size on the projector.
// ===================================================================

(function (Desk) {
  'use strict';

  const { el, icon, clamp, shuffle, toast, initials } = Desk;

  // The room, in cells. 48x32 is about six pairs across and six rows deep —
  // a real classroom, with space left over to push the furniture around.
  const COLS = 48;
  const ROWS = 32;

  const SEAT_W = 4;   // a seat is always this way round, whichever way the
  const SEAT_H = 3;   // desk faces, so names never read sideways
  const DESK_D = 2;   // how deep the desk surface is

  const SHAPES = {
    row:   { label: 'Desks in a row', min: 1, max: 6, blurb: 'Seats along one side.' },
    table: { label: 'Table', min: 2, max: 10, blurb: 'Seats along both sides.' },
    round: { label: 'Round table', min: 3, max: 10, blurb: 'Seats all the way round.' },
  };

  const FACINGS = ['up', 'right', 'down', 'left'];
  const isVertical = (facing) => facing === 'left' || facing === 'right';

  // ---------------- which wall the front is ----------------
  //
  // Not every room faces the way the plan was drawn. A teacher whose board is
  // on the long wall needs the front on the long wall, or every desk they
  // place is turned the wrong way and the plan reads as somebody else's room.
  //
  // Everything below works in "along / away" terms — along the front wall,
  // and away from it — and converts to room coordinates at the last moment.

  const FRONTS = ['top', 'right', 'bottom', 'left'];
  const FRONT_LABEL = { top: 'Top', right: 'Right', bottom: 'Bottom', left: 'Left' };
  const frontIsSide = (front) => front === 'left' || front === 'right';

  // Which way a pupil looks to face the board.
  const FACE_FRONT = { top: 'up', bottom: 'down', left: 'left', right: 'right' };
  // ...and which way is "further along the front wall", for the side arms of a horseshoe.
  const ALONG_PLUS = { top: 'right', bottom: 'right', left: 'down', right: 'down' };
  const ALONG_MINUS = { top: 'left', bottom: 'left', left: 'up', right: 'up' };

  const alongMax = (front) => (frontIsSide(front) ? ROWS : COLS);
  const awayMax = (front) => (frontIsSide(front) ? COLS : ROWS);

  /** (along, away) plus a footprint, in room coordinates. */
  function toRoom(front, along, away, w, h) {
    if (front === 'top') return { x: along, y: away };
    if (front === 'bottom') return { x: along, y: ROWS - away - h };
    if (front === 'left') return { x: away, y: along };
    return { x: COLS - away - w, y: along };
  }

  // Objects are the furniture that is not a desk: the teacher's own desk, a
  // bookcase, the door, a rug. Three plain shapes the teacher labels
  // themselves, because every classroom has something no catalogue would.
  const OBJECTS = {
    rect:   { label: 'Box',   w: 8, h: 5, blurb: 'A desk, a bookcase, a cupboard.' },
    circle: { label: 'Round', w: 8, h: 8, blurb: 'A rug, a round table, a bin.' },
    strip:  { label: 'Strip', w: 12, h: 2, blurb: 'A door, a window, the board, a wall.' },
  };

  // ...and, since most rooms DO have the same dozen things, those come ready
  // made: the right size, already labelled, with a small line drawing so the
  // whiteboard reads as the whiteboard from the back of the room. Each is
  // still one of the three plain shapes underneath (a template or Learning
  // that does not know a kind just draws the shape), and the teacher can
  // relabel, recolour, resize and turn it like any other.
  // Drawings are 24x24, stroked in the object's own ink.
  const KINDS = {
    door:       { label: 'Door', shape: 'rect', w: 5, h: 2, art: '<path d="M6 21V3h12v18M3 21h18"/><circle cx="14.5" cy="12" r="1.1"/>' },
    window:     { label: 'Window', shape: 'strip', w: 10, h: 2, art: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M12 4v16M3 12h18"/>' },
    whiteboard: { label: 'Whiteboard', shape: 'strip', w: 14, h: 2, art: '<rect x="2.5" y="4" width="19" height="12" rx="1"/><path d="M6 10c2-2 4 2 6 0s4-2 6 0M8 20l2-4M16 20l-2-4"/>' },
    screen:     { label: 'Screen', shape: 'strip', w: 10, h: 2, art: '<rect x="3" y="3" width="18" height="12" rx="1"/><path d="M12 15v5M8 20h8"/>' },
    teacher:    { label: 'Teacher’s desk', shape: 'rect', w: 9, h: 4, art: '<rect x="3" y="6" width="18" height="5" rx="1"/><path d="M5 11v8M19 11v8M10 15h4v6"/>' },
    computer:   { label: 'Computer', shape: 'rect', w: 4, h: 3, art: '<rect x="3" y="4" width="18" height="12" rx="1.5"/><path d="M12 16v4M8 20h8"/>' },
    printer:    { label: 'Printer', shape: 'rect', w: 4, h: 3, art: '<rect x="3" y="9" width="18" height="8" rx="1.5"/><path d="M7 9V3h10v6M7 14h10v7H7z"/>' },
    bookshelf:  { label: 'Bookshelf', shape: 'rect', w: 8, h: 2, art: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M3 12h18M7 5.5v4.5M10 5.5v4.5M14 6l1.6 4M7 14.5V19M11 14.5V19M15 14.5V19"/>' },
    cabinet:    { label: 'Cabinet', shape: 'rect', w: 5, h: 3, art: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M12 3v18M10 11v2M14 11v2"/>' },
    lockers:    { label: 'Lockers', shape: 'rect', w: 8, h: 2, art: '<rect x="3" y="3" width="18" height="18" rx="1"/><path d="M9 3v18M15 3v18M5.5 7h1.5M11.5 7h1.5M17.5 7h1.5"/>' },
    sink:       { label: 'Sink', shape: 'rect', w: 4, h: 3, art: '<path d="M3 11h18v1a7 7 0 0 1-7 7h-4a7 7 0 0 1-7-7z"/><path d="M12 11V6a2 2 0 0 1 4 0"/>' },
    rug:        { label: 'Rug', shape: 'rect', w: 10, h: 7, colour: 'blush', art: '<rect x="5" y="4" width="14" height="16" rx="1"/><path d="M8 2v2M12 2v2M16 2v2M8 20v2M12 20v2M16 20v2M9 9h6M9 12h6M9 15h6"/>' },
    plant:      { label: 'Plant', shape: 'circle', w: 3, h: 3, colour: 'green', art: '<path d="M8 15h8l-1 6H9zM12 15V9"/><path d="M12 11c-3 0-5-2-5-5 3 0 5 2 5 5zM12 9c0-3 2-5 5-5 0 3-2 5-5 5z"/>' },
    bin:        { label: 'Bin', shape: 'circle', w: 2, h: 2, art: '<path d="M5 6h14M9 6V4h6v2M7 6l1 14h8l1-14"/>' },
    pegs:       { label: 'Coat pegs', shape: 'strip', w: 8, h: 1, art: '<path d="M3 6h18M7 6v4a2 2 0 0 0 2 2M15 6v4a2 2 0 0 0 2 2"/>' },
  };
  const kindOf = (o) => (o && Object.prototype.hasOwnProperty.call(KINDS, o.kind) ? KINDS[o.kind] : null);

  /**
   * The room-aligned box an object takes up once it is turned. An object
   * turns about its own centre, so its x/y/w/h stay what the teacher drew and
   * only this box grows. Used to keep it inside the walls and to size the
   * room around it. Pure.
   */
  function objectBox(o) {
    const a = (((Number(o.angle) || 0) % 360) * Math.PI) / 180;
    const c = Math.abs(Math.cos(a));
    const sn = Math.abs(Math.sin(a));
    const w = o.w * c + o.h * sn;
    const h = o.w * sn + o.h * c;
    return { x: o.x + o.w / 2 - w / 2, y: o.y + o.h / 2 - h / 2, w, h };
  }

  /** Keeps a (possibly turned) object's size sane and the whole of it inside the walls, in place. */
  function fitObject(o) {
    o.w = clamp(Number(o.w) || 1, 1, COLS);
    o.h = clamp(Number(o.h) || 1, 1, ROWS);
    o.angle = ((Math.round(Number(o.angle) || 0) % 360) + 360) % 360;
    if (!o.angle) delete o.angle;
    const round = (n) => Math.round(n * 2) / 2;   // half cells: enough to sit flush, no long fractions in the save
    const b = objectBox(o);
    // Bigger than the room once turned: centre it rather than fight.
    const shiftX = b.w >= COLS ? (COLS - b.w) / 2 - b.x : clamp(b.x, 0, COLS - b.w) - b.x;
    const shiftY = b.h >= ROWS ? (ROWS - b.h) / 2 - b.y : clamp(b.y, 0, ROWS - b.h) - b.y;
    o.x = round((Number(o.x) || 0) + shiftX);
    o.y = round((Number(o.y) || 0) + shiftY);
    // Rounding can nudge a flush object half a cell through a wall; once more.
    const again = objectBox(o);
    if (again.x < 0 && again.w < COLS) o.x += 0.5;
    if (again.y < 0 && again.h < ROWS) o.y += 0.5;
    if (again.x + again.w > COLS && again.w < COLS) o.x -= 0.5;
    if (again.y + again.h > ROWS && again.h < ROWS) o.y -= 0.5;
    return o;
  }

  // ---------------- geometry ----------------

  /**
   * Where a desk's surface and seats sit, in cells, relative to its own
   * top-left corner. `facing` is the way the pupils look; the desk is always
   * on the side they are looking towards.
   */
  function layout(desk) {
    const n = clamp(desk.seats | 0, 1, 12);
    const seats = [];

    if (desk.shape === 'round') {
      // Enough radius that the seats go round without touching.
      const ring = Math.max(4.5, (n * SEAT_W) / (2 * Math.PI) + 1.8);
      const side = 2 * ring + Math.max(SEAT_W, SEAT_H);
      const c = side / 2;
      for (let i = 0; i < n; i += 1) {
        const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
        seats.push({ x: c + ring * Math.cos(a) - SEAT_W / 2, y: c + ring * Math.sin(a) - SEAT_H / 2, w: SEAT_W, h: SEAT_H });
      }
      return { w: side, h: side, circle: { cx: c, cy: c, r: Math.max(3, ring - SEAT_H / 2 - 0.5) }, seats };
    }

    if (desk.shape === 'table') {
      const near = Math.ceil(n / 2);
      const far = n - near;
      const runs = Math.max(near, far, 1);
      if (isVertical(desk.facing)) {
        const w = SEAT_W + DESK_D + SEAT_W;
        const h = runs * SEAT_H;
        for (let i = 0; i < near; i += 1) seats.push({ x: 0, y: i * SEAT_H, w: SEAT_W, h: SEAT_H });
        for (let i = 0; i < far; i += 1) seats.push({ x: SEAT_W + DESK_D, y: i * SEAT_H, w: SEAT_W, h: SEAT_H });
        return { w, h, body: { x: SEAT_W, y: 0, w: DESK_D, h }, seats };
      }
      const w = runs * SEAT_W;
      const h = SEAT_H + DESK_D + SEAT_H;
      for (let i = 0; i < near; i += 1) seats.push({ x: i * SEAT_W, y: 0, w: SEAT_W, h: SEAT_H });
      for (let i = 0; i < far; i += 1) seats.push({ x: i * SEAT_W, y: SEAT_H + DESK_D, w: SEAT_W, h: SEAT_H });
      return { w, h, body: { x: 0, y: SEAT_H, w, h: DESK_D }, seats };
    }

    // row — one line of seats, desk on the side they face
    if (desk.facing === 'up' || desk.facing === 'down') {
      const w = n * SEAT_W;
      const h = DESK_D + SEAT_H;
      const deskFirst = desk.facing === 'up';
      for (let i = 0; i < n; i += 1) seats.push({ x: i * SEAT_W, y: deskFirst ? DESK_D : 0, w: SEAT_W, h: SEAT_H });
      return { w, h, body: { x: 0, y: deskFirst ? 0 : SEAT_H, w, h: DESK_D }, seats };
    }
    const w = DESK_D + SEAT_W;
    const h = n * SEAT_H;
    const deskFirst = desk.facing === 'left';
    for (let i = 0; i < n; i += 1) seats.push({ x: deskFirst ? DESK_D : 0, y: i * SEAT_H, w: SEAT_W, h: SEAT_H });
    return { w, h, body: { x: deskFirst ? 0 : SEAT_W, y: 0, w: DESK_D, h }, seats };
  }

  /**
   * The same desk seen from the other end of the room.
   *
   * Which axis to mirror follows the front wall: a class at the top of the
   * plan looks up, so their left and right are swapped horizontally — but a
   * class facing a side wall has theirs swapped vertically instead.
   */
  function mirror(l, axis) {
    const flip = axis === 'y'
      ? (r) => ({ ...r, y: l.h - r.y - r.h })
      : (r) => ({ ...r, x: l.w - r.x - r.w });
    return {
      w: l.w,
      h: l.h,
      body: l.body ? flip(l.body) : undefined,
      circle: l.circle
        ? (axis === 'y'
          ? { ...l.circle, cy: l.h - l.circle.cy }
          : { ...l.circle, cx: l.w - l.circle.cx })
        : undefined,
      seats: l.seats.map(flip),
    };
  }

  const overlaps = (a, b) => !(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y);

  /** Somewhere this desk fits without sitting on top of another. */
  function findSpace(desks, size, objects = []) {
    const taken = desks.map((d) => ({ x: d.x, y: d.y, ...pick(layout(d)) }))
      .concat(objects.map(objectBox));
    for (let y = 0; y + size.h <= ROWS; y += 1) {
      for (let x = 0; x + size.w <= COLS; x += 1) {
        // Two cells of air, so a new desk lands beside its neighbour rather
        // than welded to it.
        const probe = { x, y, w: size.w + 2, h: size.h + 2 };
        if (!taken.some((t) => overlaps(t, probe))) return { x, y };
      }
    }
    return { x: 0, y: 0 };
  }
  const pick = (l) => ({ w: l.w, h: l.h });

  const seatId = (deskId, i) => `${deskId}#${i}`;

  // The three wall sizes a teacher picks from (see viewOf in mount).
  const ROOMS = [
    { key: 'small', label: 'Small', cols: 24 },
    { key: 'medium', label: 'Medium', cols: 34 },
    { key: 'large', label: 'Large', cols: COLS },
  ];
  const ROOM_RATIO = ROWS / COLS;

  /** How big the walls are for this plan: the chosen room, never smaller than the furniture in it. */
  function roomView(p, roomKey) {
    const chosen = ROOMS.find((r) => r.key === roomKey) || ROOMS[1];
    let cols = chosen.cols;
    let rows = Math.round(cols * ROOM_RATIO);
    for (const d of (p ? p.desks || [] : [])) {
      const l = layout(d);
      cols = Math.max(cols, d.x + l.w);
      rows = Math.max(rows, d.y + l.h);
    }
    for (const o of (p ? p.objects || [] : [])) {
      const b = objectBox(o);
      cols = Math.max(cols, b.x + b.w);
      rows = Math.max(rows, b.y + b.h);
    }
    return { cols: clamp(Math.ceil(cols), 12, COLS), rows: clamp(Math.ceil(rows), 8, ROWS), ox: 0, oy: 0 };
  }

  /**
   * A plan as it is drawn, in room cells, with nothing else to work out:
   * every desk's place and surface, every seat's rectangle and who sits in
   * it, the furniture, the walls. What the card shows, flipped or not, so
   * Signify Learning can draw the same room on a slide without carrying a
   * copy of this file (server/learning.js serves it). Pure.
   */
  function drawPlan(p, { room = 'medium', flipped = false } = {}) {
    const front = FRONTS.includes(p && p.front) ? p.front : 'top';
    const desks = Array.isArray(p && p.desks) ? p.desks : [];
    const objects = Array.isArray(p && p.objects) ? p.objects : [];
    const seats = (p && p.seats && typeof p.seats === 'object') ? p.seats : {};
    const view = roomView({ desks, objects }, room);
    const axis = frontIsSide(front) ? 'y' : 'x';
    return {
      cols: view.cols,
      rows: view.rows,
      front,
      flipped: !!flipped,
      desks: desks.map((desk) => {
        const l = flipped ? mirror(layout(desk), axis) : layout(desk);
        return {
          id: desk.id,
          x: flipped && axis === 'x' ? COLS - desk.x - l.w : desk.x,
          y: flipped && axis === 'y' ? ROWS - desk.y - l.h : desk.y,
          w: l.w,
          h: l.h,
          surface: l.body ? { ...l.body } : null,
          circle: l.circle ? { ...l.circle } : null,
          seats: l.seats.map((r, i) => ({ id: seatId(desk.id, i), x: r.x, y: r.y, w: r.w, h: r.h, pupil: seats[seatId(desk.id, i)] || null })),
        };
      }),
      objects: objects.map((o) => ({
        id: o.id,
        shape: OBJECTS[o.shape] ? o.shape : 'rect',
        x: flipped && axis === 'x' ? COLS - o.x - o.w : o.x,
        y: flipped && axis === 'y' ? ROWS - o.y - o.h : o.y,
        w: o.w,
        h: o.h,
        label: String(o.label || ''),
        // Turned about its centre; the mirror turns it the other way.
        angle: o.angle ? (flipped ? (360 - o.angle) % 360 : o.angle) : 0,
        kind: kindOf(o) ? o.kind : null,
        colour: hueByKey.has(o.colour) ? o.colour : null,
        hex: hueByKey.has(o.colour) ? hueByKey.get(o.colour).hex : null,
      })),
    };
  }

  /**
   * Tidies a plan against the class list, in place.
   *
   * `rosterKnown` is the important argument and the reason this is its own
   * function. A desk that has shrunk must give up seats it no longer has —
   * that depends only on the furniture and is always safe. Dropping a PUPIL,
   * though, is only safe when we were actually told who is in the class: a
   * refused roster lookup returns nobody, and treating that as "everybody has
   * left" deletes the entire arrangement.
   *
   * That is not hypothetical. While the sign-in bug was answering 401 to every
   * roster request, this wiped a term's worth of seating plans — four classes
   * — and the teacher was left wondering what they had clicked. Silence is
   * not an empty class.
   */
  function prunePlan(p, studentIds, rosterKnown) {
    if (!p) return p;

    const live = new Set();
    for (const d of p.desks) for (let i = 0; i < d.seats; i += 1) live.add(seatId(d.id, i));
    for (const seat of Object.keys(p.seats)) if (!live.has(seat)) delete p.seats[seat];

    if (!rosterKnown) return p;
    const here = new Set(studentIds);
    for (const [seat, who] of Object.entries(p.seats)) if (!here.has(who)) delete p.seats[seat];
    return p;
  }
  const newId = () => `d${Math.random().toString(36).slice(2, 9)}`;

  /**
   * What to write in a seat.
   *
   * A chair is about forty pixels wide, and "Elliot Shaw" in forty pixels is
   * "Elliot S…" — which is worse than useless, because the bit that got cut
   * is the bit that tells two Elliots apart. So: first names, and a surname
   * initial only for the pupils who actually share one. That is how a class
   * list is read aloud anyway.
   */
  function shortNames(students) {
    const firsts = new Map();
    for (const st of students) {
      const first = String(st.name).trim().split(/\s+/)[0] || st.name;
      firsts.set(first, (firsts.get(first) || 0) + 1);
    }
    const out = new Map();
    for (const st of students) {
      const parts = String(st.name).trim().split(/\s+/);
      const first = parts[0] || st.name;
      const surname = parts.length > 1 ? parts[parts.length - 1] : '';
      out.set(st.id, firsts.get(first) > 1 && surname ? `${first} ${surname[0]}.` : first);
    }
    return out;
  }

  // ---------------- starting arrangements ----------------
  // An empty room is a wall to climb. These are the three ways a classroom is
  // actually laid out, sized to the class that is in it.

  /**
   * Lays desks out in rows parallel to the front wall, everybody facing it.
   * Works in along/away terms so the same code produces a sensible room
   * whichever wall the board is on.
   */
  function gridOf(front, specs) {
    if (!specs.length) return [];
    const facing = FACE_FRONT[front];
    const probe = layout({ ...specs[0], facing });
    const side = frontIsSide(front);
    const aSize = side ? probe.h : probe.w;      // extent along the front
    const dSize = side ? probe.w : probe.h;      // extent away from it

    const across = Math.max(1, Math.min(6, Math.floor((alongMax(front) - 2) / (aSize + 2))));
    const gapA = Math.max(1, Math.floor((alongMax(front) - across * aSize) / (across + 1)));

    const desks = [];
    specs.forEach((spec, i) => {
      const along = gapA + (i % across) * (aSize + gapA);
      const away = 4 + Math.floor(i / across) * (dSize + 3);
      if (away + dSize > awayMax(front)) return;
      const w = side ? dSize : aSize;
      const h = side ? aSize : dSize;
      desks.push({ id: newId(), shape: spec.shape, seats: spec.seats, facing, ...toRoom(front, along, away, w, h) });
    });
    return desks;
  }

  const repeat = (n, spec) => Array.from({ length: Math.max(1, n) }, () => spec);

  const rowsOfPairs = (count, front) => gridOf(front, repeat(Math.ceil(count / 2), { shape: 'row', seats: 2 }));
  const tablesOfFour = (count, front) => gridOf(front, repeat(Math.ceil(count / 4), { shape: 'table', seats: 4 }));

  /**
   * Three arms round an open front, everybody facing in. The arms are sized
   * from the class rather than fixed, so a class of 12 does not get a
   * horseshoe with eight empty seats down one side.
   */
  function horseshoe(count, front) {
    const desks = [];
    const side = frontIsSide(front);
    const perArm = Math.max(1, Math.round(count / 4));
    const backCount = Math.max(1, count - perArm * 2);

    // The two arms run away from the front, facing each other across the room.
    const armFacing = [ALONG_PLUS[front], ALONG_MINUS[front]];
    const arm = layout({ shape: 'row', seats: 1, facing: armFacing[0] });
    const armA = side ? arm.h : arm.w;
    const armD = side ? arm.w : arm.h;
    for (let i = 0; i < perArm; i += 1) {
      const away = 5 + i * armD;
      if (away + armD > awayMax(front) - 3) break;
      const w = side ? armD : armA;
      const h = side ? armA : armD;
      desks.push({ id: newId(), shape: 'row', seats: 1, facing: armFacing[0], ...toRoom(front, 1, away, w, h) });
      desks.push({ id: newId(), shape: 'row', seats: 1, facing: armFacing[1], ...toRoom(front, alongMax(front) - 1 - armA, away, w, h) });
    }

    // ...and a back row across the wall opposite the front, looking at it.
    const across = Math.min(5, Math.max(1, Math.ceil(backCount / 2)));
    const per = Math.max(1, Math.ceil(backCount / across));
    const back = layout({ shape: 'row', seats: per, facing: FACE_FRONT[front] });
    const backA = side ? back.h : back.w;
    const backD = side ? back.w : back.h;
    const usable = alongMax(front) - 2 * (armA + 2);
    const gap = Math.max(1, Math.floor((usable - across * backA) / (across + 1)));
    for (let i = 0; i < across; i += 1) {
      const along = armA + 2 + gap + i * (backA + gap);
      if (along + backA > alongMax(front)) break;
      const w = side ? backD : backA;
      const h = side ? backA : backD;
      desks.push({ id: newId(), shape: 'row', seats: per, facing: FACE_FRONT[front], ...toRoom(front, along, awayMax(front) - backD - 2, w, h) });
    }
    return desks;
  }

  /**
   * How many pupils to put at each desk.
   *
   * Two rules, in this order:
   *
   *   1. **Nobody sits on their own if the room allows it otherwise.** Dealing
   *      the class out desk by desk, or filling seats in order, both strand
   *      whoever falls on the boundary — seven pupils across three threes
   *      becomes 3, 3, 1, and that last child is sitting alone for the lesson.
   *      3, 2, 2 seats exactly the same class with nobody isolated.
   *   2. **Then use as many tables as possible.** Six pupils across three
   *      threes has no lone child either way, but 3, 3, 0 leaves a table
   *      standing empty while the rest of the class is packed shoulder to
   *      shoulder; 2, 2, 2 uses the room the teacher actually laid out.
   *
   * First beats second where they pull apart, and they do: four pupils across
   * three threes has to leave a table empty, because 2, 1, 1 buys that table
   * at the price of two children sitting alone. A child on their own is worse
   * than a spare table.
   *
   * `caps` and `already` are per desk and must be in the caller's shuffled
   * order, because the order decides which desks end up fuller.
   * Returns how many MORE go at each desk, and how many are left standing.
   */
  function shareOut(caps, already, total, { need = [], limit = [] } = {}) {
    const k = caps.length;
    const room = caps.map((c, i) => Math.max(0, c - already[i]));
    const spare = room.reduce((a, b) => a + b, 0);
    const seating = Math.min(total, spare);

    // Solved exactly rather than greedily. Handing out pairs and hoping the
    // remainder lands somewhere sensible does not work: three pupils across
    // desks of 2, 3 and 4 becomes 2, 1, 0 that way, when 0, 3, 0 strands
    // nobody. The room is small enough — desks x pupils x seats — that
    // working out the genuine best costs nothing.
    //
    // Both rules are carried in one number: a lone pupil costs a whole desk's
    // worth, an empty desk costs one. Since no arrangement can leave more than
    // k desks empty, any saving in lone pupils outweighs every empty desk
    // there could ever be — which is the ordering, stated as arithmetic rather
    // than left to a tie-break that only happens to work.
    const LONE = k + 1;
    // The teacher's own table rules ("always full", "leave a seat empty")
    // come before both, so each seat they are missed by costs more than every
    // lone pupil and empty desk together could. A rule is still only a cost,
    // not a wall: a class too big for the seats the teacher left free is
    // seated anyway, rather than leaving children standing by an empty chair.
    const HARD = (k + 1) * (k + 2);
    const ruleCost = (i, sitting) => HARD * (
      (need[i] && sitting < need[i] ? need[i] - sitting : 0)
      + (limit[i] != null && sitting > limit[i] ? sitting - limit[i] : 0));

    // cost[i][p] = the best that score can be if desks i..end seat p between
    // them, with take[i][p] the number that goes at desk i to achieve it.
    const INF = Infinity;
    const cost = Array.from({ length: k + 1 }, () => new Array(seating + 1).fill(INF));
    const take = Array.from({ length: k + 1 }, () => new Array(seating + 1).fill(0));
    cost[k][0] = 0;

    for (let i = k - 1; i >= 0; i -= 1) {
      for (let p = 0; p <= seating; p += 1) {
        let best = INF;
        let bestTake = 0;
        for (let t = 0; t <= Math.min(room[i], p); t += 1) {
          const rest = cost[i + 1][p - t];
          if (rest === INF) continue;
          const sitting = already[i] + t;
          const here = rest + (sitting === 1 ? LONE : 0) + (sitting === 0 ? 1 : 0) + ruleCost(i, sitting);
          if (here < best) { best = here; bestTake = t; }
        }
        cost[i][p] = best;
        take[i][p] = bestTake;
      }
    }

    const add = new Array(k).fill(0);
    let left = seating;
    for (let i = 0; i < k; i += 1) {
      add[i] = take[i][left];
      left -= add[i];
    }

    return { add, standing: total - seating };
  }

  // ---------------- not beside last time's neighbour ----------------
  //
  // A fair shuffle is not quite what a teacher wants. With thirty children
  // there are hundreds of possible pairs, so SOME pair from last time lands
  // together again most weeks — and that is the pair the teacher notices.
  // So "Seat at random" now deals until nobody is next to anyone they sat
  // beside in the last arrangement, the same best-of-many approach the group
  // maker uses for keep-apart pairs.

  const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  /**
   * Which seats count as next to each other, as [seat, seat] pairs: two seats
   * at the same desk, or at two desks pushed together side by side. The desk
   * in front does not count — its surface is two cells deep, so the row ahead
   * is never within one cell.
   */
  function seatNeighbours(desks) {
    const seats = [];
    for (const d of desks) {
      layout(d).seats.forEach((r, i) => seats.push({
        id: seatId(d.id, i), desk: d.id, x: (d.x || 0) + r.x, y: (d.y || 0) + r.y, w: r.w, h: r.h,
      }));
    }
    const edges = [];
    for (let i = 0; i < seats.length; i += 1) {
      for (let j = i + 1; j < seats.length; j += 1) {
        const a = seats[i];
        const b = seats[j];
        if (a.desk === b.desk) { edges.push([a.id, b.id]); continue; }
        // Gap on each axis; negative means they overlap on that axis.
        const gx = Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w));
        const gy = Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h));
        if (Math.max(gx, gy) <= 1 && Math.min(gx, gy) < 0) edges.push([a.id, b.id]);
      }
    }
    return edges;
  }

  /** Every pair of pupils sitting next to each other in a plan. */
  function neighbourPairs(plan) {
    const out = new Set();
    if (!plan || !Array.isArray(plan.desks)) return out;
    const seats = plan.seats || {};
    for (const [a, b] of seatNeighbours(plan.desks)) {
      if (seats[a] && seats[b]) out.add(pairKey(seats[a], seats[b]));
    }
    return out;
  }

  const repeatCount = (edges, seats, avoid) => edges.reduce(
    (n, [a, b]) => n + (seats[a] && seats[b] && avoid.has(pairKey(seats[a], seats[b])) ? 1 : 0), 0);

  /**
   * "Last time" is the newest kept arrangement with at least half the class
   * in it — not merely the newest, which is often the room a moment after
   * "Empty the seats", or three pupils placed by hand.
   */
  function lastArrangement(list, classSize) {
    const enough = Math.max(2, Math.ceil(classSize / 2));
    return (list || []).find((snap) => Object.keys((snap.plan && snap.plan.seats) || {}).length >= enough) || null;
  }

  /**
   * One random dealing of `waiting` (pupil ids) into the plan's free seats.
   * Returns the whole seat map, the seats filled in the order they were
   * filled, and how many were left with nowhere to sit.
   *
   * With `rules`, a pupil fixed to a desk goes to that desk first, and the
   * desks' own "always full" / "leave N empty" go to shareOut as costs.
   */
  function dealSeats(p, waiting, rules = null) {
    const pupils = shuffle(waiting);
    // Shuffling the DESKS is what moves the spare seats around the room.
    // Filling seats in order always left the same desks short — the empty
    // places piled up wherever the list happened to end.
    const desks = shuffle(p.desks.filter((d) => d.seats > 0));
    const caps = desks.map((d) => d.seats);
    const already = desks.map((d) => {
      let n = 0;
      for (let i = 0; i < d.seats; i += 1) if (p.seats[seatId(d.id, i)]) n += 1;
      return n;
    });

    // Pupils who always sit at one desk are put there before anybody else,
    // while it has a chair for them; any more than that are dealt as usual
    // (and the rule is reported as broken).
    const fixedAt = desks.map(() => []);
    let free = pupils;
    if (rules && rules.fixed) {
      const index = new Map(desks.map((d, i) => [d.id, i]));
      free = [];
      for (const id of pupils) {
        const i = index.get(rules.fixed[id]);
        if (i != null && already[i] + fixedAt[i].length < caps[i]) fixedAt[i].push(id);
        else free.push(id);
      }
    }
    const base = already.map((n, i) => n + fixedAt[i].length);
    const need = desks.map((d) => (d.full ? d.seats : 0));
    const limit = desks.map((d) => (d.empty ? Math.max(0, d.seats - d.empty) : null));

    const { add, standing } = shareOut(caps, base, free.length, { need, limit });

    const seats = { ...p.seats };
    const placed = [];
    let next = 0;
    desks.forEach((desk, di) => {
      if (!add[di] && !fixedAt[di].length) return;
      // ...and shuffling within the desk decides WHICH chair is the empty
      // one, so it is not always the last seat that goes spare.
      const chairs = shuffle(
        Array.from({ length: desk.seats }, (_, i) => seatId(desk.id, i))
          .filter((id) => !p.seats[id]),
      );
      let c = 0;
      for (const id of fixedAt[di]) { seats[chairs[c]] = id; placed.push(chairs[c]); c += 1; }
      for (let k = 0; k < add[di]; k += 1) {
        seats[chairs[c]] = free[next];
        placed.push(chairs[c]);
        next += 1; c += 1;
      }
    });
    return { seats, placed, standing };
  }

  // ---------------- the teacher's seating rules ----------------
  //
  // What a teacher knows about a class that a shuffle does not: these two
  // must not sit together, these two must, this one always sits at the desk
  // by the door. Kept per class as pupil ids, so like the plan they are only
  // ever pruned against a roster we actually got. Teacher-private: they never
  // go on paper, to Signify Learning, or into a saved room.
  //
  //   apart:    [[a, b], ...]            never next to each other
  //   together: [[a, b, c], ...]         each group sits together
  //   fixed:    { pupil: deskId }        always at that desk
  //
  // The desks' own rules ("always full", "leave N empty") are furniture, so
  // they live on the desk: `desk.full`, `desk.empty`.

  const MAX_APART = 60;
  const MAX_GROUPS = 30;
  const MAX_GROUP = 8;
  const MAX_FIXED = 60;

  const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 80;

  /** A rules object in its proper shape, whatever was stored. Pure; returns a new object. */
  function cleanRules(r) {
    const out = { apart: [], together: [], fixed: {} };
    if (!r || typeof r !== 'object') return out;
    const seen = new Set();
    for (const pair of Array.isArray(r.apart) ? r.apart : []) {
      if (!Array.isArray(pair) || pair.length !== 2 || !isId(pair[0]) || !isId(pair[1]) || pair[0] === pair[1]) continue;
      const key = pairKey(pair[0], pair[1]);
      if (seen.has(key)) continue;
      seen.add(key);
      out.apart.push([pair[0], pair[1]]);
      if (out.apart.length >= MAX_APART) break;
    }
    const grouped = new Set();
    for (const g of Array.isArray(r.together) ? r.together : []) {
      if (!Array.isArray(g)) continue;
      const ids = [...new Set(g.filter(isId))].filter((id) => !grouped.has(id)).slice(0, MAX_GROUP);
      if (ids.length < 2) continue;
      ids.forEach((id) => grouped.add(id));
      out.together.push(ids);
      if (out.together.length >= MAX_GROUPS) break;
    }
    if (r.fixed && typeof r.fixed === 'object') {
      for (const [id, desk] of Object.entries(r.fixed)) {
        if (isId(id) && isId(desk)) out.fixed[id] = desk;
        if (Object.keys(out.fixed).length >= MAX_FIXED) break;
      }
    }
    return out;
  }

  const hasRules = (r) => !!r && (r.apart.length > 0 || r.together.length > 0 || Object.keys(r.fixed).length > 0);
  const countRules = (r) => (r ? r.apart.length + r.together.length + Object.keys(r.fixed).length : 0);

  /**
   * Drops pupils who have left the class from the rules — ONLY when the
   * roster was actually read (see prunePlan: silence is not an empty class).
   * A group left with one member is no longer a rule. Pure.
   */
  function pruneRules(r, studentIds, rosterKnown) {
    const rules = cleanRules(r);
    if (!rosterKnown) return rules;
    const here = new Set(studentIds);
    rules.apart = rules.apart.filter(([a, b]) => here.has(a) && here.has(b));
    rules.together = rules.together.map((g) => g.filter((id) => here.has(id))).filter((g) => g.length >= 2);
    for (const id of Object.keys(rules.fixed)) if (!here.has(id)) delete rules.fixed[id];
    return rules;
  }

  /**
   * Adds a rule, refusing one that contradicts another. Returns '' when it
   * was added, or what is wrong. Changes `r` (a clean rules object) in place.
   *   kind 'apart': ids = [a, b]
   *   kind 'together': ids = [a, b, ...]; joins any group either is in already
   */
  function addRule(r, kind, ids) {
    const list = [...new Set((ids || []).filter(isId))];
    if (list.length < 2) return 'Choose two different pupils.';
    const groupOf = (id) => r.together.find((g) => g.includes(id)) || null;
    if (kind === 'apart') {
      const [a, b] = list;
      if (r.apart.some((p) => pairKey(p[0], p[1]) === pairKey(a, b))) return 'Those two are already kept apart.';
      const g = groupOf(a);
      if (g && g.includes(b)) return 'Those two are set to sit together.';
      if (r.apart.length >= MAX_APART) return `That is the most (${MAX_APART}) this class can hold.`;
      r.apart.push([a, b]);
      return '';
    }
    if (kind === 'together') {
      // Everyone named, plus everyone already in a group with any of them.
      const merged = new Set(list);
      const joined = r.together.filter((g) => g.some((id) => merged.has(id)));
      for (const g of joined) g.forEach((id) => merged.add(id));
      const all = [...merged];
      if (all.length > MAX_GROUP) return `A group can be at most ${MAX_GROUP}.`;
      for (const [a, b] of r.apart) if (merged.has(a) && merged.has(b)) return 'Two of them are set to be kept apart.';
      if (!joined.length && r.together.length >= MAX_GROUPS) return `That is the most groups (${MAX_GROUPS}) this class can hold.`;
      r.together = r.together.filter((g) => !joined.includes(g));
      r.together.push(all);
      return '';
    }
    return 'Unknown rule.';
  }

  /** seat -> Set of the seats next to it. */
  function adjacency(desks) {
    const adj = new Map();
    const link = (a, b) => { (adj.get(a) || adj.set(a, new Set()).get(a)).add(b); };
    for (const [a, b] of seatNeighbours(desks)) { link(a, b); link(b, a); }
    return adj;
  }
  const deskOfSeat = (seat) => seat.slice(0, seat.lastIndexOf('#'));

  /**
   * Every rule the arrangement `seats` does not keep, each with a weight
   * (how badly): a pair beside each other, a group (how many are not with
   * the biggest part of it), a
   * pupil away from their desk, a full desk short by N, an empty-seat desk
   * over by N. `present` is who is in the room today (seated or waiting);
   * rules about anybody else are not counted, and a pupil present but not
   * seated breaks their group or desk. `adj` can be passed in when the same
   * room is asked about many times. Pure.
   */
  function brokenRules(desks, seats, rules, present = null, adj = null) {
    const r = rules || { apart: [], together: [], fixed: {} };
    const near = adj || adjacency(desks);
    const at = new Map();
    for (const [seat, who] of Object.entries(seats)) at.set(who, seat);
    const here = (id) => (present ? present.has(id) : at.has(id));
    const out = [];

    for (const [a, b] of r.apart) {
      const sa = at.get(a);
      const sb = at.get(b);
      if (sa && sb && near.get(sa) && near.get(sa).has(sb)) out.push({ kind: 'apart', ids: [a, b], weight: 1 });
    }

    for (const g of r.together) {
      const ids = g.filter(here);
      if (ids.length < 2) continue;
      // The biggest piece of the group sitting together (a walk over
      // neighbouring seats); everyone outside it is someone out of place.
      // Counting people rather than pieces matters to the search: 2 + 2 to
      // 3 + 1 is progress, though it is still two pieces.
      const left = new Set(ids.filter((id) => at.has(id)).map((id) => at.get(id)));
      let biggest = 0;
      while (left.size) {
        const stack = [left.values().next().value];
        left.delete(stack[0]);
        let size = 0;
        while (stack.length) {
          const s = stack.pop();
          size += 1;
          for (const n of near.get(s) || []) if (left.has(n)) { left.delete(n); stack.push(n); }
        }
        biggest = Math.max(biggest, size);
      }
      const weight = ids.length - biggest;
      if (weight) out.push({ kind: 'together', ids, weight });
    }

    const deskIds = new Set(desks.map((d) => d.id));
    for (const [id, desk] of Object.entries(r.fixed)) {
      if (!here(id) || !deskIds.has(desk)) continue;
      const seat = at.get(id);
      if (!seat || deskOfSeat(seat) !== desk) out.push({ kind: 'fixed', ids: [id], desk, weight: 1 });
    }

    for (const d of desks) {
      if (!d.full && !d.empty) continue;
      let n = 0;
      for (let i = 0; i < d.seats; i += 1) if (seats[seatId(d.id, i)]) n += 1;
      if (d.full && n < d.seats) out.push({ kind: 'full', desk: d.id, weight: d.seats - n });
      if (d.empty && n > Math.max(0, d.seats - d.empty)) out.push({ kind: 'empty', desk: d.id, weight: n - Math.max(0, d.seats - d.empty) });
    }
    return out;
  }

  /**
   * Deals the class, keeping nobody next to a pair in `avoid` if it can.
   *
   * Deals afresh until one has no repeats, so when a clean arrangement exists
   * the one chosen is still a fair pick among them. Tables of four or more
   * can make that rare by chance alone; then the best dealing is improved by
   * swapping pupils just seated, which only moves names between chairs and so
   * never undoes shareOut's choice of how many sit at each desk.
   *
   * With the teacher's `rules` (see cleanRules, and desk.full / desk.empty)
   * the order is: the teacher's rules, then nobody alone, then as many
   * tables used as possible, then nobody beside last time's neighbour. The
   * rules can pull against how many sit where — a group of three needs a
   * desk with three — so then a pupil may also move to an empty chair. What
   * cannot be kept comes back in `broken` (see brokenRules), so the teacher
   * is told rather than finding out.
   */
  function seatAvoiding(p, waiting, avoid, opts = {}) {
    const { tries = 300, rules = null } = typeof opts === 'number' ? { tries: opts } : (opts || {});
    const r = rules ? cleanRules(rules) : null;
    const deskRules = p.desks.some((d) => d.full || d.empty);
    if (!hasRules(r) && !deskRules) return plainAvoiding(p, waiting, avoid, tries);

    // A pair the teacher wants together is not a repeat to be avoided.
    const together = new Set();
    for (const g of r ? r.together : []) for (const a of g) for (const b of g) if (a < b) together.add(pairKey(a, b));
    const shun = new Set([...(avoid || [])].filter((k) => !together.has(k)));

    const edges = seatNeighbours(p.desks);
    const adj = adjacency(p.desks);
    const mover = new Set(waiting);
    const present = new Set([...Object.values(p.seats), ...waiting]);
    const all = [];
    for (const d of p.desks) for (let i = 0; i < d.seats; i += 1) all.push(seatId(d.id, i));

    // One number, in the order above. Each part is far below the next one's
    // unit: lone pupils and empty desks are under 1000 in any real room.
    const score = (seats) => {
      let lone = 0;
      let empty = 0;
      for (const d of p.desks) {
        let n = 0;
        for (let i = 0; i < d.seats; i += 1) if (seats[seatId(d.id, i)]) n += 1;
        if (n === 1) lone += 1;
        if (n === 0) empty += 1;
      }
      const hard = brokenRules(p.desks, seats, r, present, adj).reduce((n, b) => n + b.weight, 0);
      return hard * 1e9 + lone * 1e6 + empty * 1e3 + repeatCount(edges, seats, shun);
    };

    let best = dealSeats(p, waiting, r);
    let bestScore = score(best.seats);
    for (let t = 1; t < tries && bestScore; t += 1) {
      const next = dealSeats(p, waiting, r);
      const sc = score(next.seats);
      if (sc < bestScore) { best = next; bestScore = sc; }
    }

    // Improve by hand: swap two pupils just seated, or move one into an empty
    // chair. That can stall (a pair sitting where a group needs to be has to
    // move twice before it helps), so it starts again from a fresh dealing a
    // few times while a rule is still broken. Bounded throughout, so a room
    // that cannot be solved still answers at once.
    const improve = (start) => {
      const seats = { ...start };
      let current = score(seats);
      let budget = 25000;
      let better = true;
      while (better && current && budget > 0) {
        better = false;
        const mine = all.filter((id) => seats[id] && mover.has(seats[id]));
        const open = all.filter((id) => !seats[id]);
        for (let i = 0; i < mine.length && budget > 0; i += 1) {
          for (let j = i + 1; j < mine.length && budget > 0; j += 1) {
            const a = mine[i];
            const b = mine[j];
            if (!seats[a] || !seats[b]) continue;   // one of them moved to an empty chair this pass
            [seats[a], seats[b]] = [seats[b], seats[a]];
            budget -= 1;
            const sc = score(seats);
            if (sc < current) { current = sc; better = true; } else [seats[a], seats[b]] = [seats[b], seats[a]];
          }
          // Only worth changing how many sit where when a rule is still broken.
          if (current < 1e9) continue;
          for (const o of open) {
            if (seats[o] || !seats[mine[i]]) continue;
            seats[o] = seats[mine[i]];
            delete seats[mine[i]];
            budget -= 1;
            const sc = score(seats);
            if (sc < current) { current = sc; better = true; break; }
            seats[mine[i]] = seats[o];
            delete seats[o];
          }
        }
      }
      return { seats, current };
    };
    const solved = (sc) => sc < 1e9 && sc % 1e3 === 0;   // every rule kept, nobody beside last time's neighbour
    let { seats, current } = improve(best.seats);
    for (let restart = 0; restart < 10 && !solved(current); restart += 1) {
      const next = improve(dealSeats(p, waiting, r).seats);
      if (next.current < current) ({ seats, current } = next);
    }

    // Arrival order: as dealt, then any chair a pupil moved into.
    const placed = all.filter((id) => seats[id] && mover.has(seats[id]));
    const order = new Map(best.placed.map((id, i) => [id, i]));
    placed.sort((a, b) => (order.has(a) ? order.get(a) : 1e6) - (order.has(b) ? order.get(b) : 1e6));
    return {
      seats,
      placed,
      standing: waiting.length - placed.length,
      repeats: repeatCount(edges, seats, shun),
      broken: brokenRules(p.desks, seats, r, present, adj),
    };
  }

  /** seatAvoiding as it was before rules: last time's neighbours only. */
  function plainAvoiding(p, waiting, avoid, tries) {
    let best = dealSeats(p, waiting);
    if (!avoid || !avoid.size) return { ...best, repeats: 0, broken: [] };
    const edges = seatNeighbours(p.desks);
    let score = repeatCount(edges, best.seats, avoid);
    for (let t = 1; t < tries && score; t += 1) {
      const next = dealSeats(p, waiting);
      const s = repeatCount(edges, next.seats, avoid);
      if (s < score) { best = next; score = s; }
    }

    const spots = best.placed;
    const seats = best.seats;
    let better = true;
    while (better && score) {
      better = false;
      for (let i = 0; i < spots.length && score; i += 1) {
        for (let j = i + 1; j < spots.length && score; j += 1) {
          const a = spots[i];
          const b = spots[j];
          [seats[a], seats[b]] = [seats[b], seats[a]];
          const s = repeatCount(edges, seats, avoid);
          if (s < score) { score = s; better = true; } else [seats[a], seats[b]] = [seats[b], seats[a]];
        }
      }
    }
    return { ...best, repeats: score, broken: [] };
  }

  // How many previous arrangements to keep per class. Enough to cover a
  // half-term of weekly changes, small enough that a board full of classes
  // stays a few tens of kilobytes.
  const KEEP_HISTORY = 12;

  const samePlan = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const hasSeated = (plan) => Object.keys((plan && plan.seats) || {}).length > 0;

  /** Takes out rows kept before empty ones stopped being saved. */
  function dropEmptyHistory(history) {
    for (const [classKey, list] of Object.entries(history)) {
      const kept = Array.isArray(list) ? list.filter((snap) => hasSeated(snap && snap.plan)) : [];
      if (kept.length) history[classKey] = kept;
      else delete history[classKey];
    }
    return history;
  }

  /**
   * Puts a copy of a plan on the front of its class's history.
   *
   * Called before anything that destroys an arrangement, which is the only
   * moment it matters — a plan being built up seat by seat is not worth a
   * snapshot per click, and a plan that is about to be shuffled, emptied or
   * cleared is the one somebody will want back.
   *
   * A plan with nobody seated is not an arrangement, whatever furniture it
   * has: a "0 seated" row in the list is only a way to empty the room by
   * accident while trying to get one back. Neither is one identical to the
   * snapshot already at the front worth keeping — restoring twice in a row
   * should not fill the list with copies of the same room.
   */
  function keepHistory(history, classKey, plan, why) {
    if (!plan || !hasSeated(plan)) return history;
    const list = history[classKey] || (history[classKey] = []);
    const copy = JSON.parse(JSON.stringify(plan));
    if (list.length && samePlan(list[0].plan, copy)) return history;
    list.unshift({ at: Date.now(), why: why || '', plan: copy });
    list.length = Math.min(list.length, KEEP_HISTORY);
    return history;
  }

  // ---------------- a colour for every pupil ----------------
  //
  // A class walking in looks for its own name on the board, and a name is
  // slow to find among thirty. A colour is quick: "I'm the orange one" is
  // found from the door. So every pupil gets one, at random, the first time
  // their class is opened, and keeps it — it is stored, not worked out, so a
  // new pupil joining never shuffles everyone else's.
  //
  // The colours are the desk's own: the block colours of its five palettes,
  // each with the ink the palette already puts on it, drawn as solid blocks
  // like the cards. A soft tint of each makes the second dozen, handed out
  // only once the solid ones are taken. They are fixed rather than following
  // the teacher's palette, because a child's colour must not change when the
  // teacher repaints the board. No free colour picker, on purpose: anything
  // off this list would not belong on the desk.
  //
  // Unique within a class while the list lasts (24; past that the least-used
  // are shared). Kept per class, because a pupil in two of the teacher's
  // classes may have to give way to somebody in one of them — but they are
  // given the colour they already have in another class whenever it is free.

  const HUES = [
    ['red', 'Red', '#ec3013', '#fff'], ['blue', 'Blue', '#1f4fd1', '#fff'],
    ['yellow', 'Yellow', '#f5c400', '#201e1d'], ['teal', 'Teal', '#0e7f89', '#fff'],
    ['green', 'Green', '#1f8a4c', '#fff'], ['purple', 'Purple', '#7a3fd1', '#fff'],
    ['pink', 'Pink', '#d63c72', '#fff'], ['orange', 'Orange', '#f28c28', '#201e1d'],
    ['coral', 'Coral', '#ef6f5c', '#201e1d'], ['maroon', 'Maroon', '#7c1405', '#fff'],
    ['blush', 'Blush', '#ffc4b8', '#201e1d'], ['ink', 'Black', '#201e1d', '#fff'],
  ];
  const COLOURS = [
    ...HUES.map(([key, name, hex, ink]) => ({ key, name, hex, ink, soft: false })),
    ...HUES.map(([key, name, hex]) => ({ key: `${key}-soft`, name: `Light ${name.toLowerCase()}`, hex, ink: '', soft: true })),
  ];
  const colourByKey = new Map(COLOURS.map((c) => [c.key, c]));
  // Objects take the twelve solid ones only: a cupboard does not need a tint.
  const hueByKey = new Map(COLOURS.filter((c) => !c.soft).map((c) => [c.key, c]));
  const isColour = (v) => typeof v === 'string' && colourByKey.has(v);

  /**
   * Gives every pupil in `ids` who has no colour yet one that nobody else in
   * the class has. `mine` is this class's map (pupil id -> colour key) and is
   * changed in place; `elsewhere` is the same map for the teacher's other
   * classes. Returns how many were given one. `rand` is there for the tests.
   */
  function giveColours(mine, ids, elsewhere = [], rand = Math.random) {
    const here = new Set(ids);
    const uses = new Map(COLOURS.map((c) => [c.key, 0]));
    for (const [id, key] of Object.entries(mine)) {
      if (!isColour(key)) { delete mine[id]; continue; }
      if (here.has(id)) uses.set(key, uses.get(key) + 1);
    }
    let given = 0;
    for (const id of ids) {
      if (mine[id]) continue;
      // The colour this pupil already has in another class, if it is free here.
      let pick = elsewhere.map((m) => m && m[id]).find((key) => isColour(key) && !uses.get(key));
      if (!pick) {
        // Least used first; among those, a solid block before a soft one.
        const rank = (c) => uses.get(c.key) * 2 + (c.soft ? 1 : 0);
        const best = Math.min(...COLOURS.map(rank));
        const free = COLOURS.filter((c) => rank(c) === best);
        pick = free[Math.floor(rand() * free.length)].key;
      }
      mine[id] = pick;
      uses.set(pick, uses.get(pick) + 1);
      given += 1;
    }
    return given;
  }

  /**
   * The teacher gives `id` the colour `key`. If a classmate already had it,
   * the two swap, so the class stays one-colour-each. Returns the classmate
   * who swapped, or null.
   */
  function setColour(mine, ids, id, key) {
    if (!isColour(key)) return null;
    const old = mine[id];
    const other = ids.find((x) => x !== id && mine[x] === key) || null;
    mine[id] = key;
    if (other) { if (old) mine[other] = old; else delete mine[other]; }
    return other;
  }

  const STARTERS = [
    { key: 'pairs', label: 'Rows of pairs', make: rowsOfPairs },
    { key: 'fours', label: 'Tables of four', make: tablesOfFour },
    { key: 'horseshoe', label: 'Horseshoe', make: horseshoe },
  ];

  // ===================================================================

  Desk.widget({
    type: 'seating',
    name: 'Seating plan',
    blurb: 'Arrange the room, then sit the class in it. One plan per class, switched from the same card.',
    icon: 'seating',
    category: 'class',
    tone: 'card',
    guest: true,
    fills: true,
    size: { w: 6, h: 7 },
    min: { w: 3, h: 5 },
    needsRoster: true,

    // Pure, and the one piece of this widget where getting it wrong seats a
    // child on their own — so it is exported and tested directly.
    _shareOut: shareOut,
    _seatNeighbours: seatNeighbours,
    _neighbourPairs: neighbourPairs,
    _lastArrangement: lastArrangement,
    _seatAvoiding: seatAvoiding,
    _prunePlan: prunePlan,
    _layout: layout,
    _drawPlan: drawPlan,
    _shortNames: shortNames,
    _keepHistory: keepHistory,
    _dropEmptyHistory: dropEmptyHistory,
    _KEEP_HISTORY: KEEP_HISTORY,
    _giveColours: giveColours,
    _setColour: setColour,
    _COLOURS: COLOURS,
    _cleanRules: cleanRules,
    _pruneRules: pruneRules,
    _addRule: addRule,
    _brokenRules: brokenRules,
    _objectBox: objectBox,
    _fitObject: fitObject,
    _KINDS: KINDS,

    init(s) {
      // classKey -> { pupil id -> colour key }. See giveColours. Named
      // pupilColours because `colours` held a first, off-palette set for one
      // morning (13 Nov 2026); that is dropped and everyone is dealt afresh.
      if (!s.pupilColours || typeof s.pupilColours !== 'object') s.pupilColours = {};
      delete s.colours;
      if (typeof s.classKey !== 'string') s.classKey = '';
      if (!s.plans || typeof s.plans !== 'object') s.plans = {};
      if (typeof s.flipped !== 'boolean') s.flipped = false;
      // Which of the three room sizes the walls are set to.
      if (!['small', 'medium', 'large'].includes(s.room)) s.room = 'medium';
      // classKey -> [{ at, why, plan }], newest first. See keep() below.
      if (!s.history || typeof s.history !== 'object') s.history = {};
      dropEmptyHistory(s.history);
      // classKey -> the teacher's seating rules for that class (see cleanRules).
      if (!s.rules || typeof s.rules !== 'object' || Array.isArray(s.rules)) s.rules = {};
      // The whole "edit the room" panel folded away, to just seat the class.
      if (typeof s.roomFolded !== 'boolean') s.roomFolded = false;
    },

    holdsContent(s) {
      const plans = Object.values(s.plans || {}).filter((p) => p.desks && p.desks.length);
      return plans.length ? `${plans.length} seating plan${plans.length === 1 ? '' : 's'} go with it.` : '';
    },

    mount(ctx) {
      const s = ctx.state;
      const editable = !!ctx.expanded;

      let students = [];
      // Remembered when the class loads, because printing happens in one
      // gesture and cannot wait on a lookup.
      let className = '';
      let short = new Map();         // student id -> what fits in a chair
      let selectedStudent = null;    // tap-to-place
      let named = null;              // whose full name is showing, when not editing
      let arriving = null;           // pupil id -> order, for the one draw after seating at random
      let selected = null;           // { kind: 'desk' | 'object', id } — what the inspector is showing
      let dragging = null;
      let ghost = null;
      // The rules name pupils, so they open only when asked, every time —
      // the edit view is often the one on the projector.
      let rulesOpen = false;
      let pickDeskFor = null;        // pupil id waiting for the teacher to tap their desk

      const room = el('div.room', { style: { '--cols': COLS, '--rows': ROWS } });

      /**
       * How big the room is.
       *
       * Not how big the desks are: the desks are a fixed size in cells, and
       * the room is the walls around them. A small room with six desks in it
       * draws those desks large, because they take more of it — which is the
       * same thing a real classroom does. The teacher picks the room; the
       * plan underneath never changes, so it reads the same to everyone.
       *
       * The room is never smaller than the furniture standing in it, or a
       * desk would be outside the wall.
       */
      function viewOf(p) { return roomView(p, s.room); }

      // The walls only move when the teacher moves them, or when a piece of
      // furniture would otherwise end up outside them.
      let view = { cols: COLS, rows: ROWS, ox: 0, oy: 0 };
      let viewKey = '';

      function refreshView(p) {
        if (dragging) return;
        const key = `${s.classKey}|${s.room}|${p ? p.desks.length : 0}|${p ? p.objects.length : 0}`;
        const outside = p && [
          ...p.desks.map((d) => { const l = layout(d); return { x: d.x, y: d.y, w: l.w, h: l.h }; }),
          ...p.objects.map(objectBox),
        ].some((b) => b.x + b.w > view.cols || b.y + b.h > view.rows);
        if (key === viewKey && !outside) return;
        viewKey = key;
        view = viewOf(p);
      }

      const tray = el('div.plan-tray');
      const toolbar = el('div.plan-toolbar');
      const inspector = el('div.plan-inspector');
      const rulesBox = el('div.plan-rules');

      const picker = Desk.roster.picker({
        value: s.classKey,
        onPick: (key) => {
          // The picker announces the current class on mount too; only a real
          // change should swap the room out from under the teacher.
          if (key !== s.classKey) { s.classKey = key; selected = null; selectedStudent = null; ctx.save(); }
          load();
        },
      });

      // The front bar is inside the room now rather than stacked above it,
      // because it has to be able to sit on any of the four walls.
      const frontBar = el('div.room-front', { text: 'Front of the room' });
      room.append(frontBar);
      const roomBox = el('div.room-box', {}, room);
      const roomWrap = el('div.room-wrap', {}, roomBox);
      // What goes on paper: the room and nothing else. A block wrapper rather
      // than the centring flex box, so the printed heading sits above the
      // plan instead of beside it.
      const printArea = el('div.plan-print', {}, roomWrap);

      const shell = el('div.seating', { class: editable ? 'is-editable' : '' }, [
        el('div.plan-head', {}, [picker, toolbar]),
        el('div.plan-stage', {}, [
          printArea,
          editable ? el('aside.plan-side', {}, [tray, rulesBox, inspector]) : null,
        ]),
      ]);
      ctx.root.append(shell);
      // Folded, the furniture also stays put: no desk dragged across the room
      // by a hand reaching for a pupil.
      const roomLocked = () => editable && !!s.roomFolded;

      // ---------------- the plan for the class in front of us ----------------

      function plan() {
        if (!s.classKey) return null;
        if (!s.plans[s.classKey]) s.plans[s.classKey] = { desks: [], seats: {}, objects: [], front: 'top' };
        const p = s.plans[s.classKey];
        if (!Array.isArray(p.desks)) p.desks = [];
        if (!Array.isArray(p.objects)) p.objects = [];              // added later than desks
        if (!p.seats || typeof p.seats !== 'object') p.seats = {};
        if (!FRONTS.includes(p.front)) p.front = 'top';
        return p;
      }

      const frontOf = () => (plan() ? plan().front : 'top');
      // Mirroring swaps left and right for a class facing up or down the
      // plan, and top and bottom for one facing a side wall.
      const mirrorAxis = () => (frontIsSide(frontOf()) ? 'y' : 'x');

      const isSelected = (kind, id) => !!selected && selected.kind === kind && selected.id === id;
      const selectedDeskObj = () => (selected && selected.kind === 'desk' ? plan().desks.find((d) => d.id === selected.id) : null);
      const selectedObject = () => (selected && selected.kind === 'object' ? plan().objects.find((o) => o.id === selected.id) : null);

      /**
       * Loads the class, then tidies the plan against it.
       *
       * Everything here is held in LOCALS until the awaits are done, and the
       * result is thrown away if another load has started meanwhile. Both of
       * those matter, and the reason is the bug that emptied a term of seating
       * plans:
       *
       * `students` used to be assigned straight into the closure variable, and
       * this function awaits twice — once for the roster, once for the class
       * name. Opening a card into the big view mounts a second copy of the
       * widget, which starts its own load; that second load reset the shared
       * `students` to [] while the first was still waiting on its second
       * await. The first then pruned the plan against an empty list it had no
       * business believing, with `rosterKnown` still true from its own
       * successful fetch — so every seat went, and the next save made it
       * permanent. It looked exactly like what the teacher reported: the plan
       * is there on the card, and gone the moment you expand it.
       */
      let loadSeq = 0;
      async function load() {
        const mine = ++loadSeq;
        let got = [];
        let name = '';
        // Whether we actually KNOW who is in this class, as opposed to having
        // failed to ask. The difference is the whole of prunePlan.
        let rosterKnown = false;

        if (s.classKey) {
          try {
            got = await Desk.roster.members(s.classKey);
            rosterKnown = true;
          } catch (e) { toast(e.message, 'warn'); }
          try {
            const found = (await Desk.roster.classes()).find((c) => c.key === s.classKey);
            name = (found && found.name) || '';
          } catch { /* the plan prints without a name in its heading */ }
        }

        // A newer load started while this one was waiting: it has asked the
        // same questions more recently, so the answers here are stale and must
        // not be allowed to touch the plan.
        if (mine !== loadSeq) return;

        students = got;
        className = name;
        short = shortNames(students);

        prunePlan(plan(), students.map((x) => x.id), rosterKnown);
        // The rules hold pupil ids too, and are pruned by the same rule.
        if (rosterKnown && s.classKey && s.rules[s.classKey]) {
          const kept = pruneRules(s.rules[s.classKey], students.map((x) => x.id), true);
          if (hasRules(kept)) s.rules[s.classKey] = kept; else delete s.rules[s.classKey];
        }
        // Only against a roster we actually got: colours are handed out to
        // the pupils who are here, and never taken from anybody.
        if (rosterKnown && s.classKey && giveColours(classColours(), students.map((x) => x.id),
          Object.entries(s.pupilColours).filter(([k]) => k !== s.classKey).map(([, m]) => m))) ctx.save();
        draw();
      }

      /** Snapshot this class's plan before something destroys it. */
      const keep = (why) => { if (s.classKey) keepHistory(s.history, s.classKey, plan(), why); };

      const seatedIds = () => new Set(Object.values(plan() ? plan().seats : {}));
      const unseated = () => { const taken = seatedIds(); return students.filter((x) => !taken.has(x.id)); };
      const studentById = (id) => students.find((x) => x.id === id) || null;
      const classColours = () => {
        if (!s.pupilColours[s.classKey] || typeof s.pupilColours[s.classKey] !== 'object') s.pupilColours[s.classKey] = {};
        return s.pupilColours[s.classKey];
      };
      const colourOf = (id) => {
        const key = s.classKey && s.pupilColours[s.classKey] && s.pupilColours[s.classKey][id];
        return isColour(key) ? colourByKey.get(key) : null;
      };
      /** The class and custom properties that paint a seat or chip in a pupil's colour. */
      const paint = (id) => {
        const c = id ? colourOf(id) : null;
        if (!c) return { cls: '', style: {} };
        return { cls: c.soft ? 'has-colour is-soft' : 'has-colour', style: { '--pupil': c.hex, '--pupil-ink': c.ink || 'var(--ink)' } };
      };

      function allSeats() {
        const p = plan();
        if (!p) return [];
        const out = [];
        for (const d of p.desks) for (let i = 0; i < d.seats; i += 1) out.push(seatId(d.id, i));
        return out;
      }

      // ---------------- drawing ----------------

      function draw() {
        /* The side panel is rebuilt from scratch on every change — that is
           what keeps it honest about the desk you have selected. But a rebuilt
           panel starts at the top, and a teacher who has scrolled down to the
           rotate button was being thrown back up the moment they used it. So
           the panel's own scroll position is kept across the rebuild: it is
           the teacher's place in the page, not the panel's. */
        const keep = holdScroll();
        drawToolbar();
        drawRoom();
        if (editable) { drawTray(); drawRules(); drawInspector(); }
        shell.classList.toggle('is-room-folded', roomLocked());
        keep();
      }

      /**
       * Remembers where the panel is scrolled to, and puts it back.
       *
       * Which element actually scrolls depends on the width: the side panel
       * beside the room on a wide screen, the whole stage below about 1100px
       * where the panel sits under it. Both are asked, and only the one that
       * had been scrolled is restored.
       */
      function holdScroll() {
        const marks = ['.plan-side', '.plan-stage'].map((sel) => {
          const node = ctx.root.querySelector(sel);
          return { sel, top: node ? node.scrollTop : 0 };
        });
        return () => {
          for (const mark of marks) {
            if (!mark.top) continue;
            const node = ctx.root.querySelector(mark.sel);
            if (node) node.scrollTop = mark.top;
          }
        };
      }

      function drawToolbar() {
        Desk.clear(toolbar);
        const p = plan();

        toolbar.append(el('button.btn.btn--small', {
          svg: icon(s.flipped ? 'person' : 'present', 14),
          title: s.flipped
            ? 'Showing the room as the class sees it. Switch back to your own view.'
            : 'Showing the room as you see it from the front. Switch to the pupils’ view.',
          onclick: () => { s.flipped = !s.flipped; ctx.save(); draw(); },
        }, s.flipped ? ' Class’s view' : ' My view'));

        if (!editable) {
          toolbar.append(el('button.btn.btn--small.btn--primary', {
            svg: icon('expand', 14), onclick: () => ctx.expand && ctx.expand(),
          }, ' Open to edit'));
          return;
        }

        if (p && p.desks.length) {
          toolbar.append(
            el('button.btn.btn--small.btn--primary', { svg: icon('shuffle', 14), onclick: fillAtRandom }, ' Seat at random'),
            el('button.btn.btn--small', { svg: icon('print', 14), onclick: printPlan }, ' Print'),
            el('button.btn.btn--small', { onclick: clearSeats }, 'Empty the seats'),
            el('button.btn.btn--small', { svg: icon('trash', 14), onclick: clearRoom }, ' Clear the room'),
          );
        }
      }

      /**
       * The plan on paper — for the supply teacher, the wall, or a clipboard.
       *
       * The room is re-sized for the sheet first. It is drawn at whatever
       * pixel size its box happens to be, and on a card that is a thumbnail
       * showing initials; printing that would waste a page. 700px across is
       * about the printable width of A4 or Letter at portrait, which leaves
       * every seat wide enough for a real name.
       *
       * Which way round it prints follows what is on screen, and the heading
       * says which — a plan handed to somebody standing at the front and a
       * plan read from a pupil's desk are mirror images, and one of them is
       * useless if you cannot tell which you are holding.
       */
      function printPlan() {
        const p = plan();
        if (!p || !p.desks.length) { toast('There is no plan to print yet.', 'warn'); return; }

        const PRINT_W = 700;
        Desk.print(printArea, {
          title: className || 'Seating plan',
          subtitle: s.flipped ? 'As the class sees it' : 'As you see it from the front',
          prepare: () => { printing = true; sizeRoom(PRINT_W, PRINT_W); },
          restore: () => { printing = false; fit(); },
        });
      }

      function drawRoom() {
        Desk.clear(room);
        const p = plan();
        room.append(frontBar);

        if (!p) { room.dataset.front = 'top'; room.append(el('p.hint.room-note', { text: 'Choose a class list to begin.' })); return; }

        room.dataset.front = p.front;
        room.classList.toggle('is-picking', !!pickDeskFor);
        refreshView(p);
        room.style.setProperty('--cols', String(view.cols));
        room.style.setProperty('--rows', String(view.rows));
        fit();
        drawObjects(p);
        if (!p.desks.length && !p.objects.length) { drawStarters(); return; }

        const axis = mirrorAxis();
        for (const desk of p.desks) {
          // Flipping shows the room the way the class sees it. Mirror the
          // geometry rather than the elements, so names stay readable — and
          // mirror INSIDE each desk as well as across the room, because from
          // the back of the class the left-hand chair of a pair is the
          // right-hand one. Getting only the desks the right way round makes
          // every pair read backwards, which is worse than not flipping.
          const l = s.flipped ? mirror(layout(desk), axis) : layout(desk);
          const x = (s.flipped && axis === 'x' ? COLS - desk.x - l.w : desk.x) - view.ox;
          const y = (s.flipped && axis === 'y' ? ROWS - desk.y - l.h : desk.y) - view.oy;

          const node = el('div.desk', {
            'data-id': desk.id,
            class: isSelected('desk', desk.id) ? 'is-selected' : '',
            style: { '--x': x, '--y': y, '--w': l.w, '--h': l.h },
          });

          if (l.circle) {
            node.append(el('div.desk-surface.desk-surface--round', {
              style: { '--bx': l.circle.cx - l.circle.r, '--by': l.circle.cy - l.circle.r, '--bw': l.circle.r * 2, '--bh': l.circle.r * 2 },
            }));
          } else {
            node.append(el('div.desk-surface', { style: { '--bx': l.body.x, '--by': l.body.y, '--bw': l.body.w, '--bh': l.body.h } }));
          }

          l.seats.forEach((rect, i) => {
            const id = seatId(desk.id, i);
            const who = studentById(p.seats[id]);
            const seat = el('div.seat', {
              'data-seat': id,
              class: [who ? 'is-taken' : 'is-free', who && who.id === selectedStudent ? 'is-selected' : '',
                who ? paint(who.id).cls : '',
                who && arriving && arriving.has(who.id) ? 'is-arriving' : ''].filter(Boolean).join(' '),
              style: { '--arrive': who && arriving && arriving.has(who.id) ? arriving.get(who.id) : 0, '--bx': rect.x, '--by': rect.y, '--bw': rect.w, '--bh': rect.h,
                ...(who ? paint(who.id).style : {}) },
            }, [
              el('span.seat-name', { text: who ? (short.get(who.id) || who.name) : '', title: who ? who.name : '' }),
              el('span.seat-initials', { text: who ? initials(who.name) : '' }),
            ]);
            if (who) seat.dataset.who = who.id;
            if (editable) {
              seat.addEventListener('pointerdown', (e) => onSeatDown(e, id, who));
              seat.addEventListener('click', () => onSeatClick(id, who));
            } else if (who) {
              // Read-only, a tap has nothing to move — so it answers "who is
              // that?", which a chair-sized first name cannot when two pupils
              // share one.
              seat.addEventListener('click', () => { named = named === who.id ? null : who.id; showFullName(); });
            }
            node.append(seat);
          });

          if (editable) {
            node.querySelector('.desk-surface').addEventListener('pointerdown', (e) => onDeskDown(e, desk));
            // The desk's own rule, where the teacher can see it while arranging.
            // Not on the card or paper: it is a note to the teacher.
            const rule = deskRuleText(desk);
            if (rule) node.append(el('span.desk-rule', { text: rule, title: `This desk: ${rule.toLowerCase()}` }));
          }
          room.append(node);
        }
        showFullName();
      }

      /**
       * The full name of the pupil in hand (or tapped, when not editing),
       * floated over their chair. It hangs off the desk, not the seat, because
       * a seat clips its text — which is the whole problem — and it is placed
       * in the room's own grid units so it moves with the room when the room
       * resizes, rather than being measured once and left behind.
       */
      function showFullName() {
        for (const t of room.querySelectorAll('.seat-tag')) t.remove();
        for (const d of room.querySelectorAll('.desk.has-tag')) d.classList.remove('has-tag');
        const id = editable ? selectedStudent : named;
        const who = id && studentById(id);
        const seat = who && room.querySelector(`.seat[data-who="${CSS.escape(String(id))}"]`);
        if (!seat) return;
        const desk = seat.parentElement;
        const n = (el, k) => parseFloat(el.style.getPropertyValue(k)) || 0;
        const x = n(desk, '--x') + n(seat, '--bx') + n(seat, '--bw') / 2;   // room columns
        const y = n(desk, '--y') + n(seat, '--by');                          // room rows
        const tag = el('div.seat-tag', {
          text: who.name, role: 'status',
          class: [y < 3 ? 'is-below' : '', x < 6 ? 'is-left' : x > COLS - 6 ? 'is-right' : ''].filter(Boolean).join(' '),
          style: { '--bx': seat.style.getPropertyValue('--bx'), '--by': seat.style.getPropertyValue('--by'),
                   '--bw': seat.style.getPropertyValue('--bw'), '--bh': seat.style.getPropertyValue('--bh') },
        });
        desk.classList.add('has-tag');
        desk.append(tag);
      }

      /**
       * The furniture that is not a desk: the ready-made kinds with their
       * little drawings, and the three plain shapes the teacher labels
       * themselves — every classroom has something no catalogue would.
       * Turned about its own centre; the class's view mirrors the turn too.
       */
      function drawObjects(p) {
        const axis = mirrorAxis();
        for (const o of p.objects) {
          const x = (s.flipped && axis === 'x' ? COLS - o.x - o.w : o.x) - view.ox;
          const y = (s.flipped && axis === 'y' ? ROWS - o.y - o.h : o.y) - view.oy;
          const kind = kindOf(o);
          const hue = hueByKey.get(o.colour);
          const shape = OBJECTS[o.shape] ? o.shape : 'rect';
          const node = el(`div.room-object.room-object--${shape}`, {
            'data-id': o.id,
            class: [isSelected('object', o.id) ? 'is-selected' : '', hue ? 'has-colour' : '', kind ? 'has-art' : '',
              o.w >= o.h * 2.2 ? 'is-long' : ''].filter(Boolean).join(' '),
            style: { '--x': x, '--y': y, '--w': o.w, '--h': o.h, '--angle': `${drawnAngle(o)}deg`,
              ...(hue ? { '--obj': hue.hex, '--obj-ink': hue.ink } : {}) },
            title: o.label || (kind ? kind.label : OBJECTS[shape].label),
          }, [
            kind ? el('span.room-object-art', {
              svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${kind.art}</svg>`,
            }) : null,
            el('span.room-object-label', { text: o.label || '' }),
          ]);

          if (editable && !roomLocked()) {
            node.addEventListener('pointerdown', (e) => onObjectDown(e, o));
            node.append(el('span.object-resize', {
              title: 'Drag to resize',
              onpointerdown: (e) => { e.stopPropagation(); onObjectResize(e, o); },
            }));
          }
          room.append(node);
        }
      }

      function setRoom(key) {
        s.room = key;
        ctx.save();
        draw();
      }

      /** Which way an object is drawn on screen: the class's view turns it the other way. */
      const drawnAngle = (o) => { const a = Number(o.angle) || 0; return s.flipped ? (360 - a) % 360 : a; };

      /** A plain shape (rect / circle / strip), or a ready-made kind (door, sink...). */
      function addObject(key) {
        const p = plan();
        if (!p) { toast('Choose a class list first.', 'warn'); return; }
        if (p.objects.length >= 30) { toast('That is as much as one room can hold.', 'warn'); return; }
        const kind = KINDS[key] || null;
        const shapeKey = kind ? kind.shape : key;
        const spec = kind || OBJECTS[shapeKey];
        const draft = { id: newId(), shape: shapeKey, label: kind ? kind.label : '', w: spec.w, h: spec.h };
        if (kind) draft.kind = key;
        if (kind && kind.colour) draft.colour = kind.colour;
        Object.assign(draft, findSpace(p.desks, { w: spec.w, h: spec.h }, p.objects));
        p.objects.push(draft);
        selected = { kind: 'object', id: draft.id };
        ctx.save(); draw();
      }

      function drawStarters() {
        const count = students.length || 30;
        room.append(el('div.starters', {}, [
          el('p.hint', { text: `Nothing in the room yet. Start from one of these — sized for ${students.length ? `the ${count} pupils on this list` : 'a class of 30'} — or add desks yourself.` }),
          el('div.starter-row', {}, STARTERS.map((st) => el('button.btn.btn--small', {
            text: st.label,
            onclick: () => {
              keep(`before ${st.label.toLowerCase()}`);
              plan().desks = st.make(count, plan().front);
              plan().seats = {};
              ctx.save(); draw();
            },
          }))),
        ]));
      }

      /**
       * Makes each titled section of a side panel fold away. The panel is long
       * once a desk is selected, and on a tablet the sections a teacher is not
       * using push the ones they are below the fold. Sections are found by
       * their heading, so the draw functions stay as they were; which are
       * folded is remembered with the widget.
       */
      function foldable(container, fixedKey) {
        const kids = [...container.childNodes];
        Desk.clear(container);
        if (!s.folded || typeof s.folded !== 'object') s.folded = {};
        let body = null;
        for (const node of kids) {
          if (node.matches && node.matches('h3.section-title')) {
            const key = fixedKey || node.textContent.replace(/\s*\(\d+\)\s*$/, '').trim();
            const section = el('div.fold', { class: s.folded[key] ? 'is-folded' : '' });
            const head = el('button.fold-head', {
              type: 'button',
              'aria-expanded': s.folded[key] ? 'false' : 'true',
              onclick: () => {
                s.folded[key] = !s.folded[key];
                section.classList.toggle('is-folded', !!s.folded[key]);
                head.setAttribute('aria-expanded', s.folded[key] ? 'false' : 'true');
                ctx.save();
              },
            }, [el('span', { svg: icon('chevron', 12) }), node.textContent]);
            body = el('div.fold-body');
            section.append(head, body);
            container.append(section);
          } else if (body) body.append(node);
          else container.append(node);
        }
      }

      function drawTray() {
        Desk.clear(tray);
        const waiting = unseated();
        tray.append(el('h3.section-title', { text: waiting.length ? `Not seated (${waiting.length})` : 'Everyone is seated' }));

        if (!students.length) { tray.append(el('p.hint', { text: 'No pupils on this list.' })); foldable(tray, 'tray'); return; }

        const list = el('div.tray-list');
        for (const st of waiting) {
          list.append(el('button.tray-chip', {
            text: st.name,
            class: [selectedStudent === st.id ? 'is-selected' : '', paint(st.id).cls].filter(Boolean).join(' '),
            style: paint(st.id).style,
            onpointerdown: (e) => onChipDown(e, st.id),
            onclick: () => {
              selectedStudent = selectedStudent === st.id ? null : st.id;
              drawTray();
            },
          }));
        }
        tray.append(list);

        if (selectedStudent && seatedIds().has(selectedStudent)) {
          const who = studentById(selectedStudent);
          tray.append(el('button.btn.btn--small.btn--block', {
            onclick: () => { unseat(selectedStudent); selectedStudent = null; },
          }, `Take ${who ? who.name.split(' ')[0] : 'them'} out of their seat`));
        }
        if (selectedStudent && studentById(selectedStudent)) drawColourPicker(studentById(selectedStudent));
        tray.append(el('p.hint', {
          text: waiting.length
            ? 'Drag a name onto a seat, or tap the name and then the seat.'
            : 'Tap somebody in the room to move them.',
        }));
        foldable(tray, 'tray');
      }

      /**
       * The colour of the pupil in hand. Picking a colour a classmate already
       * has swaps the two, so the class stays one colour each — the teacher
       * is told who swapped, because that child's colour just changed too.
       */
      function drawColourPicker(who) {
        const first = who.name.split(' ')[0];
        const ids = students.map((x) => x.id);
        const mine = classColours();
        const current = colourOf(who.id);
        const holder = new Map(ids.filter((x) => x !== who.id && isColour(mine[x])).map((x) => [mine[x], x]));
        const choose = (key) => {
          const other = setColour(mine, ids, who.id, key);
          ctx.save(); draw();
          if (other) {
            const them = studentById(other);
            toast(`${first} and ${them ? them.name.split(' ')[0] : 'a classmate'} swapped colours.`);
          }
        };

        const grid = el('div.colour-grid', { role: 'group', 'aria-label': `${first}’s colour` });
        for (const c of COLOURS) {
          const taken = holder.get(c.key);
          const them = taken && studentById(taken);
          grid.append(el('button.colour-swatch', {
            class: [c.soft ? 'is-soft' : '', current && c.key === current.key ? 'is-on' : '', taken ? 'is-taken' : ''].filter(Boolean).join(' '),
            style: { '--swatch': c.hex },
            title: them ? `${c.name} — ${them.name} has it; they would swap` : c.name,
            'aria-label': them ? `${c.name}, swaps with ${them.name}` : c.name,
            'aria-pressed': current && c.key === current.key ? 'true' : 'false',
            onclick: () => choose(c.key),
          }));
        }

        tray.append(
          el('div.plan-row.colour-head', {}, [
            el('span.colour-swatch.colour-dot', { class: current && current.soft ? 'is-soft' : '', style: { '--swatch': current ? current.hex : 'transparent' } }),
            el('span.hint', { text: `${first}’s colour: ${current ? current.name : 'none yet'}` }),
          ]),
          grid,
        );
      }

      // ---------------- seating rules ----------------

      const deskRuleText = (d) => (d.full ? 'Full' : d.empty ? (d.empty >= d.seats ? 'Empty' : `${d.empty} empty`) : '');

      /** This class's rules, read-only (cleaned, never written back here). */
      const rulesNow = () => cleanRules(s.rules[s.classKey]);

      /** Changes this class's rules through `fn(rules)`; nothing is stored for a class with none. */
      function editRules(fn) {
        if (!s.classKey) return '';
        const r = rulesNow();
        const problem = fn(r) || '';
        if (problem) { toast(problem, 'warn'); return problem; }
        if (hasRules(r)) s.rules[s.classKey] = r; else delete s.rules[s.classKey];
        ctx.save(); draw();
        return '';
      }

      const firstName = (id) => { const who = studentById(id); return who ? (short.get(id) || who.name) : 'Someone who has left'; };

      /** Words for a broken rule, as the teacher would say it. */
      function describeBroken(b) {
        if (b.kind === 'apart') return `${firstName(b.ids[0])} and ${firstName(b.ids[1])} are next to each other.`;
        if (b.kind === 'together') return `${b.ids.map(firstName).join(', ')} are not all together.`;
        if (b.kind === 'fixed') return `${firstName(b.ids[0])} is not at their desk.`;
        if (b.kind === 'full') return `A desk set to always full has ${b.weight} empty seat${b.weight === 1 ? '' : 's'}.`;
        return `A desk set to keep seats empty has ${b.weight} too many in it.`;
      }

      /**
       * Who must not, and who must, sit together; who always sits where.
       * Shown only when the teacher opens it, each time the view is opened:
       * these are things about children the class should not read off the
       * board. They never reach paper, the card, or Signify Learning.
       */
      function drawRules() {
        Desk.clear(rulesBox);
        const p = plan();
        if (!p || !students.length) return;
        const r = rulesNow();
        const n = countRules(r);
        // Nobody seated yet is not a broken rule, it is a room being set up.
        const broken = hasSeated(p) ? brokenRules(p.desks, p.seats, r) : [];
        const brokenKey = new Set(broken.map((b) => `${b.kind}:${(b.ids || []).join(',')}`));
        const isBroken = (kind, ids) => brokenKey.has(`${kind}:${ids.join(',')}`)
          || (kind === 'together' && broken.some((b) => b.kind === 'together' && b.ids.every((id) => ids.includes(id))));

        rulesBox.append(el('button.fold-head.rules-head', {
          type: 'button', 'aria-expanded': rulesOpen ? 'true' : 'false',
          class: rulesOpen ? '' : 'is-shut',
          onclick: () => { rulesOpen = !rulesOpen; if (!rulesOpen) pickDeskFor = null; drawRules(); drawRoom(); },
        }, [el('span', { svg: icon('chevron', 12) }), el('span', { text: `Seating rules${n ? ` (${n})` : ''}` }),
          broken.length ? el('span.rules-warn', { text: '!', title: 'A rule is not kept right now' }) : null]));
        if (!rulesOpen) {
          rulesBox.append(el('p.hint', { text: n ? 'Seat at random keeps to them. Hidden while you are not changing them.' : 'Who can’t sit together, who must, who sits where.' }));
          return;
        }

        const options = (placeholder) => {
          const sel = el('select.input', { 'aria-label': placeholder });
          sel.append(el('option', { value: '', text: placeholder }));
          for (const st of [...students].sort((a, b) => a.name.localeCompare(b.name))) sel.append(el('option', { value: st.id, text: st.name }));
          return sel;
        };
        const ruleRow = (text, broke, onRemove, extra) => el('div.rule-row', { class: broke ? 'is-broken' : '' }, [
          el('span.rule-text', { text }),
          extra || null,
          el('button.icon-btn.icon-btn--danger', { svg: icon('trash', 14), 'aria-label': `Remove: ${text}`, onclick: onRemove }),
        ]);
        const pairForm = (kind, label) => {
          const a = options('Pupil');
          const b = options('and…');
          return el('div.rule-add', {}, [a, b, el('button.btn.btn--small', {
            text: label,
            onclick: () => {
              if (!a.value || !b.value) { toast('Choose two pupils.', 'warn'); return; }
              editRules((rules) => addRule(rules, kind, [a.value, b.value]));
            },
          })]);
        };

        // Kept apart.
        rulesBox.append(el('h4.rules-title', { text: 'Can’t sit together' }));
        r.apart.forEach(([a, b], i) => rulesBox.append(ruleRow(`${firstName(a)} · ${firstName(b)}`, isBroken('apart', [a, b]),
          () => editRules((rules) => { rules.apart.splice(i, 1); }))));
        rulesBox.append(pairForm('apart', 'Keep apart'));

        // Together.
        rulesBox.append(el('h4.rules-title', { text: 'Need to sit together' }));
        r.together.forEach((g, i) => {
          const more = options('+ add');
          more.addEventListener('change', () => { if (more.value) editRules((rules) => addRule(rules, 'together', [...g, more.value])); });
          rulesBox.append(ruleRow(g.map(firstName).join(' · '), isBroken('together', g),
            () => editRules((rules) => { rules.together.splice(i, 1); }), g.length < MAX_GROUP ? more : null));
        });
        rulesBox.append(pairForm('together', 'Together'));

        // Fixed to a desk: pick the pupil, then tap the desk in the room.
        rulesBox.append(el('h4.rules-title', { text: 'Always at one desk' }));
        const deskIds = new Set(p.desks.map((d) => d.id));
        for (const [id, deskId] of Object.entries(r.fixed)) {
          const gone = !deskIds.has(deskId);
          rulesBox.append(ruleRow(`${firstName(id)}${gone ? ' (that desk is gone)' : ''}`, gone || isBroken('fixed', [id]),
            () => editRules((rules) => { delete rules.fixed[id]; }),
            gone ? null : el('button.btn.btn--small', {
              text: 'Show', title: 'Select their desk in the room',
              onclick: () => { selected = { kind: 'desk', id: deskId }; if (s.roomFolded) { drawRoom(); } else draw(); },
            })));
        }
        if (pickDeskFor) {
          rulesBox.append(el('div.rule-pick', {}, [
            el('span', { text: `Now tap ${firstName(pickDeskFor)}’s desk in the room.` }),
            el('button.btn.btn--small', { text: 'Cancel', onclick: () => { pickDeskFor = null; drawRules(); drawRoom(); } }),
          ]));
        } else if (p.desks.length) {
          const who = options('Pupil');
          rulesBox.append(el('div.rule-add', {}, [who, el('button.btn.btn--small', {
            text: 'Choose desk',
            onclick: () => {
              if (!who.value) { toast('Choose a pupil first.', 'warn'); return; }
              pickDeskFor = who.value; selectedStudent = null;
              drawRules(); drawRoom();
            },
          })]));
        }

        if (broken.length) {
          rulesBox.append(el('div.rules-broken', { role: 'status' }, [
            el('strong', { text: 'Not kept right now' }),
            ...broken.map((b) => el('span', { text: describeBroken(b) })),
          ]));
        }
        rulesBox.append(el('p.hint', { text: 'Seat at random keeps to these first, then nobody alone, then nobody beside last time’s neighbour. Tables can be set to always full or to keep seats empty: tap one under Edit the room.' }));
      }

      /** The teacher tapped a desk while choosing one for `pickDeskFor`. */
      function pickDesk(deskId) {
        const id = pickDeskFor;
        pickDeskFor = null;
        editRules((rules) => {
          if (!rules.fixed[id] && Object.keys(rules.fixed).length >= MAX_FIXED) return `That is the most (${MAX_FIXED}) this class can hold.`;
          rules.fixed[id] = deskId;
          return '';
        });
        toast(`${firstName(id)} always sits at that desk now.`);
      }

      function drawInspector() {
        Desk.clear(inspector);
        const p = plan();
        if (!p) return;

        // The whole room-editing panel folds into this one bar, so a teacher
        // who has the room as they want it can get it out of the way and
        // just seat the class. Folded, the furniture cannot be dragged either.
        inspector.append(el('button.room-edit-head', {
          type: 'button',
          'aria-expanded': s.roomFolded ? 'false' : 'true',
          title: s.roomFolded ? 'Show the tools for arranging the room' : 'Hide the tools for arranging the room; the furniture stays put',
          onclick: () => {
            s.roomFolded = !s.roomFolded;
            if (s.roomFolded) selected = null;
            ctx.save(); draw();
          },
        }, [el('span', { svg: icon('chevron', 12) }), el('span', { text: 'Edit the room' }),
          s.roomFolded ? el('span.room-edit-note', { text: 'furniture locked' }) : null]));
        if (s.roomFolded) return;

        // Which wall the board is on. Everything else — which way a starter
        // faces, which way the class's view mirrors — follows from this.
        inspector.append(el('h3.section-title', { text: 'Front of the room' }));
        const fronts = el('div.seg.seg--tiny');
        for (const f of FRONTS) {
          fronts.append(el('button.seg-btn', {
            text: FRONT_LABEL[f],
            class: p.front === f ? 'is-on' : '',
            onclick: () => setFront(f),
          }));
        }
        inspector.append(fronts);

        // How big the room is. Fewer desks in a smaller room means bigger
        // desks — the same thing a real classroom does.
        inspector.append(el('h3.section-title', { text: 'Room size' }));
        const rooms = el('div.seg.seg--tiny');
        for (const r of ROOMS) {
          rooms.append(el('button.seg-btn', {
            text: r.label,
            class: s.room === r.key ? 'is-on' : '',
            onclick: () => setRoom(r.key),
          }));
        }
        inspector.append(rooms);

        inspector.append(el('h3.section-title', { text: 'Add a desk' }));
        const add = el('div.starter-row');
        for (const [key, shape] of Object.entries(SHAPES)) {
          add.append(el('button.btn.btn--small', { text: shape.label, title: shape.blurb, onclick: () => addDesk(key) }));
        }
        inspector.append(add);

        inspector.append(el('h3.section-title', { text: 'Add something else' }));
        const catalogue = el('div.object-catalogue');
        for (const [key, kind] of Object.entries(KINDS)) {
          catalogue.append(el('button.object-pick', { type: 'button', title: `Add ${kind.label.toLowerCase()}`, onclick: () => addObject(key) }, [
            el('span.object-pick-art', { svg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${kind.art}</svg>` }),
            el('span', { text: kind.label }),
          ]));
        }
        inspector.append(catalogue);
        inspector.append(el('p.hint', { text: 'Or a plain shape to label yourself:' }));
        const addObj = el('div.starter-row');
        for (const [key, spec] of Object.entries(OBJECTS)) {
          addObj.append(el('button.btn.btn--small', { text: spec.label, title: spec.blurb, onclick: () => addObject(key) }));
        }
        inspector.append(addObj);

        drawRooms();
        drawHistory();

        const desk = selectedDeskObj();
        const object = selectedObject();

        if (!desk && !object) {
          if (p.desks.length || p.objects.length) {
            inspector.append(el('p.hint', { text: 'Tap anything in the room to change it. Drag it to move it.' }));
          }
          foldable(inspector);
          return;
        }

        if (desk) drawDeskPanel(p, desk);
        if (object) drawObjectPanel(p, object);
        foldable(inspector);
      }

      function drawDeskPanel(p, desk) {
        const shape = SHAPES[desk.shape];
        inspector.append(
          el('h3.section-title', { text: shape.label }),
          el('div.plan-row', {}, [
            el('span.hint', { text: 'Seats' }),
            el('div.stepper', {}, [
              el('button.icon-btn', { svg: icon('minus', 15), 'aria-label': 'Fewer seats', onclick: () => resize(desk, -1) }),
              el('span.stepper-value', { text: String(desk.seats) }),
              el('button.icon-btn', { svg: icon('plus', 15), 'aria-label': 'More seats', onclick: () => resize(desk, 1) }),
            ]),
          ]),
        );

        if (desk.shape !== 'round') {
          inspector.append(el('div.plan-row', {}, [
            el('span.hint', { text: 'Facing' }),
            el('button.btn.btn--small', {
              svg: icon('reset', 14),
              onclick: () => {
                desk.facing = FACINGS[(FACINGS.indexOf(desk.facing) + 1) % 4];
                keepInRoom(desk);
                ctx.save(); draw();
              },
            }, ` Turn (${desk.facing})`),
          ]));
        }

        // "Always full" / "leave N empty": for the table by the door that must
        // stay free, or the front table that must never be half empty.
        // Seat at random keeps to it; seating by hand is left to the teacher.
        const rule = el('select.input', {
          'aria-label': 'Seats at this desk',
          onchange: (e) => {
            const v = e.target.value;
            delete desk.full; delete desk.empty;
            if (v === 'full') desk.full = true;
            else if (/^\d+$/.test(v) && +v > 0) desk.empty = +v;
            ctx.save(); draw();
          },
        });
        const options = [['', 'Any seats'], ['full', 'Always full']];
        for (let n = 1; n <= desk.seats; n += 1) {
          options.push([String(n), n === desk.seats ? 'Leave it empty' : `Leave ${n} seat${n === 1 ? '' : 's'} empty`]);
        }
        const current = desk.full ? 'full' : desk.empty ? String(desk.empty) : '';
        for (const [v, text] of options) rule.append(el('option', { value: v, text, selected: v === current ? 'selected' : null }));
        inspector.append(el('label.field', {}, [el('span.field-label', { text: 'When seating at random' }), rule]));

        inspector.append(el('button.btn.btn--small.btn--danger', {
          svg: icon('trash', 14),
          onclick: () => {
            for (let i = 0; i < desk.seats; i += 1) delete p.seats[seatId(desk.id, i)];
            p.desks = p.desks.filter((d) => d !== desk);
            // Nobody can be fixed to a desk that is gone.
            const r = s.rules[s.classKey];
            if (r && r.fixed) {
              for (const [id, d] of Object.entries(r.fixed)) if (d === desk.id) delete r.fixed[id];
              if (!hasRules(cleanRules(r))) delete s.rules[s.classKey];
            }
            selected = null;
            ctx.save(); draw();
          },
        }, ' Remove this desk'));
      }

      function drawObjectPanel(p, o) {
        const kind = kindOf(o);
        const nodeOf = () => room.querySelector(`.room-object[data-id="${CSS.escape(o.id)}"]`);
        const labelInput = el('input.input', {
          type: 'text', maxlength: 30, value: o.label,
          placeholder: kind ? kind.label : OBJECTS[o.shape].blurb.replace(/\.$/, '').replace(/^A /, 'e.g. '),
          oninput: (e) => {
            o.label = e.target.value;
            ctx.save();
            const node = room.querySelector(`.room-object[data-id="${CSS.escape(o.id)}"] .room-object-label`);
            if (node) node.textContent = o.label;
          },
        });

        inspector.append(
          el('h3.section-title', { text: kind ? kind.label : OBJECTS[o.shape].label }),
          el('label.field', {}, [el('span.field-label', { text: 'Label' }), labelInput]),
        );

        // Colour: the desk's own twelve, as for pupils, and no free picker.
        const swatches = el('div.colour-grid', { role: 'group', 'aria-label': 'Colour' });
        swatches.append(el('button.colour-swatch.colour-none', {
          class: !hueByKey.has(o.colour) ? 'is-on' : '', title: 'No colour', 'aria-label': 'No colour',
          'aria-pressed': !hueByKey.has(o.colour) ? 'true' : 'false',
          onclick: () => { delete o.colour; ctx.save(); draw(); },
        }));
        for (const c of hueByKey.values()) {
          swatches.append(el('button.colour-swatch', {
            class: o.colour === c.key ? 'is-on' : '', style: { '--swatch': c.hex }, title: c.name, 'aria-label': c.name,
            'aria-pressed': o.colour === c.key ? 'true' : 'false',
            onclick: () => { o.colour = c.key; ctx.save(); draw(); },
          }));
        }
        inspector.append(el('span.field-label', { text: 'Colour' }), swatches);

        // Turning: any angle, about its own centre. The slider moves the
        // object live; the panel is rebuilt only when the hand lets go, or
        // the slider would be pulled out from under it.
        const angleText = el('span.stepper-value', { text: `${o.angle || 0}°` });
        const setAngle = (deg, redraw) => {
          o.angle = deg;
          fitObject(o);
          angleText.textContent = `${o.angle || 0}°`;
          const node = nodeOf();
          if (node) {
            const at = screenPos(o, o);
            node.style.setProperty('--angle', `${drawnAngle(o)}deg`);
            node.style.setProperty('--x', at.x - view.ox);
            node.style.setProperty('--y', at.y - view.oy);
          }
          ctx.save();
          if (redraw) draw();
        };
        const slider = el('input.angle-slider', {
          type: 'range', min: 0, max: 359, step: 1, value: o.angle || 0, 'aria-label': 'Angle',
          oninput: (e) => setAngle(+e.target.value, false),
          onchange: (e) => setAngle(+e.target.value, true),
        });
        const turn = (by) => setAngle((((o.angle || 0) + by) % 360 + 360) % 360, true);
        inspector.append(
          el('div.plan-row', {}, [el('span.hint', { text: 'Turn' }), angleText]),
          slider,
          el('div.starter-row.turn-row', {}, [
            el('button.btn.btn--small', { text: '−15°', title: 'Turn 15° anticlockwise', onclick: () => turn(-15) }),
            el('button.btn.btn--small', { text: '+15°', title: 'Turn 15° clockwise', onclick: () => turn(15) }),
            el('button.btn.btn--small', { text: '+90°', title: 'A quarter turn', onclick: () => turn(90) }),
            o.angle ? el('button.btn.btn--small', { text: 'Straight', onclick: () => setAngle(0, true) }) : null,
          ]),
        );

        inspector.append(
          el('p.hint', { text: 'Drag it to move it, or drag the corner handle to resize it.' }),
          el('button.btn.btn--small.btn--danger', {
            svg: icon('trash', 14),
            onclick: () => {
              p.objects = p.objects.filter((x) => x !== o);
              selected = null;
              ctx.save(); draw();
            },
          }, ' Remove this'),
        );
      }

      /**
       * Saved rooms. A template is the furniture and nothing else — no pupil
       * is ever in one — which is what lets the same room be reused for every
       * class a teacher has, and kept indefinitely without holding anything
       * about a child.
       */
      async function drawRooms() {
        const host = el('div.saved');
        inspector.append(el('h3.section-title', { text: 'Saved rooms' }), host);

        const p = plan();
        if (p && (p.desks.length || p.objects.length)) {
          host.append(el('button.btn.btn--small.btn--block', { svg: icon('save', 14), onclick: saveRoom }, ' Save this room'));
        }

        let saved = [];
        try { saved = (await Desk.api.templates()).templates || []; }
        catch { host.append(el('p.hint', { text: 'Could not load your saved rooms.' })); return; }

        if (!saved.length) {
          host.append(el('p.hint', { text: 'Save a room here and you can set it up once and use it for every class.' }));
          return;
        }
        const canUpdate = !!(p && (p.desks.length || p.objects.length));
        for (const room_ of saved) {
          host.append(el('div.saved-row', {}, [
            el('span.saved-name', { text: room_.name }),
            el('span.hint', { text: `${room_.desks.length} desks` }),
            el('button.btn.btn--small', { text: 'Use', onclick: () => useRoom(room_) }),
            canUpdate ? el('button.btn.btn--small', {
              text: 'Update', title: `Save this room over “${room_.name}”`, onclick: () => updateRoom(room_),
            }) : null,
            el('button.icon-btn.icon-btn--danger', {
              svg: icon('trash', 14), 'aria-label': `Delete ${room_.name}`,
              onclick: async () => { await Desk.api.deleteTemplate(room_.id); drawInspector(); },
            }),
          ]));
        }
      }

      /**
       * Saves the room on screen over a saved one, keeping its name: the
       * bookcase moved, so "Room 12" should move too. Classes already using
       * it keep their own copy, so nobody's seat moves under them.
       */
      async function updateRoom(template) {
        const p = plan();
        if (!p || (!p.desks.length && !p.objects.length)) return;
        if (!await Desk.ask({
          title: `Update “${template.name}”?`,
          body: `The furniture saved in “${template.name}” is replaced with this room as it is now: ${p.desks.length} desk${p.desks.length === 1 ? '' : 's'} and ${p.objects.length} other thing${p.objects.length === 1 ? '' : 's'}. Classes that already use it keep their own layout until you choose Use again. Who sits where is never saved.`,
          confirmLabel: 'Update',
        })) return;
        try {
          await Desk.api.updateTemplate(template.id, { front: p.front, desks: p.desks, objects: p.objects });
          toast(`“${template.name}” updated.`);
          drawInspector();
        } catch (e) { toast(e.message, 'warn'); }
      }

      async function saveRoom() {
        const p = plan();
        const input = el('input.input', { type: 'text', maxlength: 60, placeholder: 'e.g. Room 12, exam layout' });
        if (!await Desk.ask({
          title: 'Save this room',
          body: el('div', {}, [
            input,
            el('p.dialog-note', { text: 'The furniture is saved — where the desks are, which way they face, and which wall the front is. Who sits where is not, so you can use it for any class.' }),
          ]),
          confirmLabel: 'Save',
        })) return;
        try {
          await Desk.api.saveTemplate({ name: input.value, front: p.front, desks: p.desks, objects: p.objects });
          toast('Saved. You can use it for any class.');
          drawInspector();
        } catch (e) { toast(e.message, 'warn'); }
      }

      /**
       * Previous arrangements for this class, newest first.
       *
       * Kept because a seating plan is a piece of work — twenty minutes of
       * knowing who cannot sit next to whom — and until now the only copy of
       * it was the live one. Anything that overwrites it now leaves a way
       * back, and restoring is itself undoable.
       */
      function drawHistory() {
        const list = (s.history && s.history[s.classKey]) || [];
        if (!list.length) return;

        inspector.append(el('h3.section-title', { text: 'Previous arrangements' }));
        const host = el('div.saved');

        list.forEach((snap, i) => {
          const seated = Object.keys(snap.plan.seats || {}).length;
          const desks = (snap.plan.desks || []).length;
          host.append(el('div.saved-row', {}, [
            el('div.saved-what', {}, [
              el('span.saved-name', { text: Desk.when(snap.at) }),
              el('span.hint', {
                text: `${seated} seated \u00b7 ${desks} desk${desks === 1 ? '' : 's'}${snap.why ? ` \u00b7 ${snap.why}` : ''}`,
              }),
            ]),
            el('button.btn.btn--small', { text: 'Put back', onclick: () => restore(i) }),
            el('button.icon-btn.icon-btn--danger', {
              svg: icon('trash', 14), 'aria-label': 'Forget this one',
              onclick: () => { list.splice(i, 1); ctx.save(); draw(); },
            }),
          ]));
        });
        inspector.append(host);
        inspector.append(el('p.hint', { text: `The last ${KEEP_HISTORY} with pupils seated are kept, and putting one back keeps the current one too.` }));
      }

      async function restore(i) {
        const list = (s.history && s.history[s.classKey]) || [];
        const snap = list[i];
        if (!snap) return;
        const seated = Object.keys(snap.plan.seats || {}).length;
        if (!await Desk.ask({
          title: `Put back the arrangement from ${Desk.when(snap.at)}?`,
          body: `${seated} pupil${seated === 1 ? '' : 's'} seated.${hasSeated(plan()) ? ' Who is seated now is kept, so you can change your mind.' : ''}`,
          confirmLabel: 'Put it back',
        })) return;

        keep('before putting an older one back');
        s.plans[s.classKey] = JSON.parse(JSON.stringify(snap.plan));
        selected = null;
        selectedStudent = null;
        ctx.save();
        // Pupils who have since left are dropped on the next load, which is
        // now safe to let happen — it only prunes against a roster it has.
        load();
        toast('Put back.');
      }

      async function useRoom(template) {
        const p = plan();
        const seated = Object.keys(p.seats).length;
        if ((p.desks.length || p.objects.length) && !await Desk.ask({
          title: `Use “${template.name}” for this class?`,
          body: seated
            ? `The furniture in this room is replaced, and the ${seated} pupil${seated === 1 ? '' : 's'} already seated go back to the list.`
            : 'The furniture in this room is replaced.',
          confirmLabel: 'Use it', danger: true,
        })) return;

        keep(`before using \u201c${template.name}\u201d`);

        // Fresh ids, so two classes using the same template do not end up
        // sharing seat ids — and seating is per class, never in a template.
        const remap = new Map();
        p.desks = template.desks.map((d) => {
          const id = newId();
          remap.set(d.id, id);
          return { ...d, id };
        });
        p.objects = template.objects.map((o) => ({ ...o, id: newId() }));
        p.front = template.front;
        p.seats = {};
        selected = null;
        ctx.save(); draw();
      }

      // ---------------- editing ----------------

      function addDesk(shapeKey) {
        const p = plan();
        if (!p) { toast('Choose a class list first.', 'warn'); return; }
        if (p.desks.length >= 40) { toast('That is as much furniture as one room can hold.', 'warn'); return; }
        const shape = SHAPES[shapeKey];
        const seats = shapeKey === 'round' ? 4 : shapeKey === 'table' ? 4 : 2;
        const draft = { id: newId(), shape: shapeKey, seats: clamp(seats, shape.min, shape.max), facing: 'up' };
        Object.assign(draft, findSpace(p.desks, layout(draft)));
        p.desks.push(draft);
        selected = { kind: 'desk', id: draft.id };
        ctx.save(); draw();
      }

      function resize(desk, by) {
        const shape = SHAPES[desk.shape];
        const next = clamp(desk.seats + by, shape.min, shape.max);
        if (next === desk.seats) return;
        // Losing a seat must free whoever was in it rather than stranding
        // them in a seat that is no longer drawn.
        if (next < desk.seats) {
          for (let i = next; i < desk.seats; i += 1) delete plan().seats[seatId(desk.id, i)];
        }
        desk.seats = next;
        keepInRoom(desk);
        ctx.save(); draw();
      }

      /**
       * Moves the board to another wall.
       *
       * The desks are deliberately left where they are: a teacher who has
       * arranged a room should not have it rearranged underneath them. But a
       * room whose front is on the left and whose class all face upwards is
       * plainly wrong, so the offer to turn them is made — and ignored by
       * doing nothing, which is the right default for a destructive tidy-up.
       */
      function setFront(front) {
        const p = plan();
        if (!p || p.front === front) return;
        p.front = front;
        ctx.save();
        draw();

        const facing = FACE_FRONT[front];
        const wrong = p.desks.filter((d) => d.shape !== 'round' && d.facing !== facing);
        if (!wrong.length) return;

        toast(`Front moved. ${wrong.length} desk${wrong.length === 1 ? ' is' : 's are'} still facing the old way.`, 'info', {
          actionLabel: 'Turn them',
          onAction: () => {
            for (const d of wrong) { d.facing = facing; keepInRoom(d); }
            ctx.save(); draw();
          },
        });
      }

      function keepInRoom(desk) {
        const l = layout(desk);
        desk.x = clamp(desk.x, 0, COLS - l.w);
        desk.y = clamp(desk.y, 0, ROWS - l.h);
      }

      /**
       * Sits `studentId` in `seat`. If somebody is already there, the two
       * swap when the newcomer came from another seat, and the one displaced
       * goes back to the list when they did not.
       */
      function place(seat, studentId) {
        const p = plan();
        if (!studentId) { delete p.seats[seat]; ctx.save(); draw(); return; }

        const cameFrom = Object.keys(p.seats).find((k) => p.seats[k] === studentId) || null;
        if (cameFrom === seat) return;
        const displaced = p.seats[seat] || null;

        if (cameFrom) delete p.seats[cameFrom];
        p.seats[seat] = studentId;
        // Only a seat-to-seat move has anywhere to put the displaced pupil.
        // Otherwise they simply stop being seated, which puts them back on
        // the list where they can be seen and re-seated.
        if (displaced && cameFrom) p.seats[cameFrom] = displaced;

        ctx.save(); draw();
      }

      function unseat(studentId) {
        const p = plan();
        const seat = Object.keys(p.seats).find((k) => p.seats[k] === studentId);
        if (!seat) return;
        delete p.seats[seat];
        ctx.save(); draw();
      }

      /**
       * Tapping is the whiteboard-friendly half of every drag: tap a name to
       * pick it up, tap a seat to put it down.
       *
       * A tap on a seated pupil picks them UP rather than removing them — a
       * mis-tap during a lesson should not quietly empty a chair, and moving
       * somebody is far commoner than un-seating them.
       */
      function onSeatClick(id, who) {
        if (pickDeskFor) { pickDesk(deskOfSeat(id)); return; }
        if (selectedStudent) {
          if (who && who.id === selectedStudent) { selectedStudent = null; draw(); return; }
          place(id, selectedStudent);
          selectedStudent = null;
          return;
        }
        if (who) { selectedStudent = who.id; draw(); return; }
        // An empty seat with nobody in hand selects the desk it belongs to
        // (unless the room is folded away: then the furniture is left alone).
        if (roomLocked()) return;
        selected = { kind: 'desk', id: deskOfSeat(id) };
        draw();
      }

      function fillAtRandom() {
        const p = plan();
        const waiting = unseated();
        if (!waiting.length) { toast('Everyone already has a seat.', 'warn'); return; }
        if (!allSeats().some((id) => !p.seats[id])) {
          toast('There are no empty seats. Add a desk first.', 'warn');
          return;
        }

        // Read last time BEFORE keep(), or the newest snapshot is this room.
        const last = lastArrangement(s.history[s.classKey], students.length);
        const avoid = neighbourPairs(last && last.plan);
        keep('before seating at random');

        const rules = rulesNow();
        const { seats, placed, standing, repeats, broken } = seatAvoiding(p, waiting.map((x) => x.id), avoid, { rules });
        p.seats = seats;

        // The pupils just seated arrive one after another, in the order they
        // were dealt out, so a class watching sees names land rather than a
        // full room appear.
        arriving = new Map(placed.map((id, i) => [seats[id], i]));
        ctx.save(); draw();
        arriving = null;
        // A broken rule is named only in the rules panel, never in the toast:
        // the toast is on the projector, and "Ava and Ben are together" is
        // not for the class to read.
        if (standing) {
          toast(`${standing} pupil${standing === 1 ? ' has' : 's have'} nowhere to sit.`, 'warn');
        } else if (broken && broken.length) {
          toast(`${broken.length} seating rule${broken.length === 1 ? '' : 's'} could not be kept in this room.`, 'warn', {
            actionLabel: 'Which?',
            onAction: () => { rulesOpen = true; drawRules(); },
          });
        } else if (repeats) {
          toast(`${repeats} pair${repeats === 1 ? ' is' : 's are'} together again from last time. There was no way to split them all.`, 'warn');
        } else if (avoid.size) {
          toast('Nobody is next to anyone they sat beside last time.');
        }
      }

      async function clearSeats() {
        if (!Object.keys(plan().seats).length) return;
        if (!await Desk.ask({
          title: 'Empty the seats?',
          body: 'The furniture stays where it is; everybody goes back to the list. This arrangement is kept, so you can put it back.',
          confirmLabel: 'Empty',
        })) return;
        keep('before emptying the seats');
        plan().seats = {};
        ctx.save(); draw();
      }

      async function clearRoom() {
        if (!await Desk.ask({
          title: 'Clear the room?',
          body: hasSeated(plan())
            ? 'Every desk and where everyone sits goes, for this class only. Your other classes keep their plans, and this arrangement is kept so you can put it back.'
            : 'Every desk goes, for this class only. Your other classes keep their plans. Nobody is seated, so this room is not kept: save it first if you want it again.',
          confirmLabel: 'Clear', danger: true,
        })) return;
        keep('before clearing the room');
        plan().desks = [];
        plan().objects = [];
        plan().seats = {};
        selected = null;
        ctx.save(); draw();
      }

      // ---------------- dragging ----------------
      // Pointer events rather than HTML5 drag-and-drop, which does not work on
      // a touchscreen — and an interactive whiteboard is a touchscreen.

      function cellSize() {
        const r = room.getBoundingClientRect();
        return { cw: r.width / view.cols, ch: r.height / view.rows, rect: r };
      }

      function onChipDown(e, studentId) { startStudentDrag(e, studentId, null); }
      function onSeatDown(e, id, who) { if (who && !pickDeskFor) startStudentDrag(e, who.id, id); }

      function startStudentDrag(e, studentId, fromSeat) {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        const student = studentById(studentId);
        if (!student) return;

        dragging = { kind: 'student', studentId, fromSeat, moved: false, startX: e.clientX, startY: e.clientY };
        ghost = el('div.drag-ghost', { text: student.name });
        moveGhost(e.clientX, e.clientY);
        document.body.append(ghost);
        document.body.classList.add('is-seating-drag');
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp, { once: true });
        window.addEventListener('pointercancel', onUp, { once: true });
      }

      function onDeskDown(e, desk) {
        if (pickDeskFor) { e.preventDefault(); pickDesk(desk.id); return; }
        if (roomLocked()) return;
        startPieceDrag(e, 'desk', desk);
      }
      function onObjectDown(e, o) { startPieceDrag(e, 'object', o); }

      /** Moving a desk or an object — the same gesture either way. */
      function startPieceDrag(e, kind, piece) {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();
        selected = { kind, id: piece.id };
        drawInspector();
        for (const n of room.querySelectorAll('.desk, .room-object')) {
          n.classList.toggle('is-selected', n.dataset.id === piece.id);
        }

        const { cw, ch } = cellSize();
        dragging = { kind: 'piece', piece, cw, ch, startX: e.clientX, startY: e.clientY, ox: piece.x, oy: piece.y, moved: false };
        armDrag();
      }

      function onObjectResize(e, o) {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        e.preventDefault();
        selected = { kind: 'object', id: o.id };
        const { cw, ch } = cellSize();
        dragging = { kind: 'resize', piece: o, cw, ch, startX: e.clientX, startY: e.clientY, ow: o.w, oh: o.h, screen: screenPos(o, o), moved: false };
        armDrag();
      }

      function armDrag() {
        document.body.classList.add('is-seating-drag');
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp, { once: true });
        window.addEventListener('pointercancel', onUp, { once: true });
      }

      /** Where a piece sits on screen, once the class's view has had its say. */
      function screenPos(piece, size) {
        const axis = mirrorAxis();
        return {
          x: s.flipped && axis === 'x' ? COLS - piece.x - size.w : piece.x,
          y: s.flipped && axis === 'y' ? ROWS - piece.y - size.h : piece.y,
        };
      }

      function nodeFor(piece) {
        return room.querySelector(`.desk[data-id="${CSS.escape(piece.id)}"], .room-object[data-id="${CSS.escape(piece.id)}"]`);
      }

      function moveGhost(x, y) {
        if (!ghost) return;
        ghost.style.left = `${x}px`;
        ghost.style.top = `${y}px`;
      }

      function onMove(e) {
        if (!dragging) return;
        const far = Math.abs(e.clientX - dragging.startX) + Math.abs(e.clientY - dragging.startY) > 4;
        if (far) dragging.moved = true;

        if (dragging.kind === 'student') {
          moveGhost(e.clientX, e.clientY);
          const over = document.elementFromPoint(e.clientX, e.clientY);
          const seat = over && over.closest('.seat');
          for (const n of room.querySelectorAll('.seat.is-drop')) n.classList.remove('is-drop');
          if (seat) seat.classList.add('is-drop');
          return;
        }

        const piece = dragging.piece;
        const isObject = piece.shape in OBJECTS;
        const size = isObject ? { w: piece.w, h: piece.h } : pick(layout(piece));
        const dx = Math.round((e.clientX - dragging.startX) / dragging.cw);
        const dy = Math.round((e.clientY - dragging.startY) / dragging.ch);
        const axis = mirrorAxis();

        if (dragging.kind === 'resize') {
          // Worked on SCREEN, where the hand is: the handle is the drawn
          // bottom-right corner of the turned (and perhaps mirrored) object,
          // and the opposite corner stays where it is. Then back to the plan.
          const phi = (drawnAngle(piece) * Math.PI) / 180;
          const cos = Math.cos(phi);
          const sin = Math.sin(phi);
          const mx = (e.clientX - dragging.startX) / dragging.cw;
          const my = (e.clientY - dragging.startY) / dragging.ch;
          const ow = dragging.ow;
          const oh = dragging.oh;
          const w = clamp(Math.round(ow + mx * cos + my * sin), 1, COLS);
          const h = clamp(Math.round(oh - mx * sin + my * cos), 1, ROWS);
          const at = dragging.screen;                           // the screen rect when the drag began
          const rot = (x, y) => ({ x: x * cos - y * sin, y: x * sin + y * cos });
          const corner = rot(-ow / 2, -oh / 2);
          const anchor = { x: at.x + ow / 2 + corner.x, y: at.y + oh / 2 + corner.y };
          const back = rot(-w / 2, -h / 2);
          const sx = anchor.x - back.x - w / 2;
          const sy = anchor.y - back.y - h / 2;
          piece.w = w;
          piece.h = h;
          piece.x = s.flipped && axis === 'x' ? COLS - sx - w : sx;
          piece.y = s.flipped && axis === 'y' ? ROWS - sy - h : sy;
          fitObject(piece);
        } else if (isObject) {
          // In the pupils' view the room is mirrored, so dragging left must
          // still move the piece the way the teacher's hand went.
          piece.x = dragging.ox + (s.flipped && axis === 'x' ? -dx : dx);
          piece.y = dragging.oy + (s.flipped && axis === 'y' ? -dy : dy);
          fitObject(piece);
        } else {
          piece.x = clamp(dragging.ox + (s.flipped && axis === 'x' ? -dx : dx), 0, COLS - size.w);
          piece.y = clamp(dragging.oy + (s.flipped && axis === 'y' ? -dy : dy), 0, ROWS - size.h);
        }

        const now = piece.shape in OBJECTS ? { w: piece.w, h: piece.h } : pick(layout(piece));
        const at = screenPos(piece, now);
        const node = nodeFor(piece);
        if (node) {
          node.style.setProperty('--x', at.x - view.ox);
          node.style.setProperty('--y', at.y - view.oy);
          node.style.setProperty('--w', now.w);
          node.style.setProperty('--h', now.h);
        }
      }

      function onUp(e) {
        window.removeEventListener('pointermove', onMove);
        document.body.classList.remove('is-seating-drag');
        const d = dragging;
        dragging = null;
        if (ghost) { ghost.remove(); ghost = null; }
        for (const n of room.querySelectorAll('.seat.is-drop')) n.classList.remove('is-drop');
        if (!d) return;

        if (d.kind === 'piece' || d.kind === 'resize') { if (d.moved) { ctx.save(); draw(); } return; }

        // A drag that never went anywhere is a tap, and the click handler
        // deals with those.
        if (!d.moved) return;

        const over = document.elementFromPoint(e.clientX, e.clientY);
        const seat = over && over.closest('.seat');
        if (seat) { place(seat.dataset.seat, d.studentId); return; }
        if (over && over.closest('.plan-side') && d.fromSeat) {
          delete plan().seats[d.fromSeat];
          ctx.save(); draw();
        }
      }

      // ---------------- fitting the room to its box ----------------

      /**
       * Sizes the room in pixels rather than leaving it to CSS.
       *
       * `aspect-ratio` loses to a flex parent that has already decided the
       * height, and a room whose cells are not square draws round tables as
       * ellipses and rectangles at the wrong proportions. One multiplication
       * here is worth more than any amount of arguing with the layout engine.
       *
       * It also decides what a seat can say: full names when there is room,
       * initials when there is not. The same plan is a thumbnail on the card
       * and wall-sized on the projector.
       */
      const sizeRoom = (width, height) => {
        if (width < 4 || height < 4) return;
        const cw = Math.max(1.5, Math.min(width / view.cols, height / view.rows));
        roomBox.style.width = `${cw * view.cols}px`;
        room.style.height = `${cw * view.rows}px`;
        room.style.setProperty('--cell', `${cw}px`);
        room.classList.toggle('is-tiny', cw * SEAT_W < 44);
      };

      // Sizing the room for paper changes the layout, which trips the observer
      // below, which re-fits the room to the screen — mid-print. That is how
      // the first version of this printed a page of initials at thumbnail
      // size. While a print is in flight the room's size is not up for
      // negotiation.
      let printing = false;

      const fit = () => {
        if (printing) return;
        // Layout size, not getBoundingClientRect: a card opening into the big
        // view is scaled by a transform while it animates, the rect reports
        // that scaled size, and the observer does not fire again when the
        // animation ends — so the room stayed at thumbnail scale until
        // something redrew it.
        // The front bar sits inside the room now — it can be on any wall —
        // so the whole box is the room and nothing has to be subtracted.
        sizeRoom(roomWrap.clientWidth, roomWrap.clientHeight);
      };
      const observer = new ResizeObserver(fit);
      observer.observe(roomWrap);

      const offRoster = Desk.roster.onChange(() => load());
      load();

      return {
        destroy() {
          observer.disconnect();
          offRoster();
          picker.destroy && picker.destroy();
          if (ghost) ghost.remove();
          window.removeEventListener('pointermove', onMove);
          document.body.classList.remove('is-seating-drag');
        },
      };
    },
  });
}(window.Desk));
