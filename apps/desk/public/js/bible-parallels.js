// ===================================================================
// Teacher's Desk — parallel passages
//
// Sections of the Bible told twice or more: the same story in Matthew, Mark,
// Luke and John; Samuel and Kings beside Chronicles; Psalm 18 and 2 Samuel 22;
// Isaiah 36–39 and 2 Kings 18–20. The Bible widget shows the others at the
// heading of each section (or, in a translation without headings, at the
// verse where it begins), each a link that looks that passage up.
//
// A table made for the desk from the usual harmonies of the Gospels and the
// Old Testament's own repeats: which passages run side by side is common
// knowledge, not anybody's text, and no translation's words are in it. Every
// reference is in the form DeskBible.parse() reads and within its chapter
// limit, so each link opens like a typed lookup (test/run.js checks them all).
//
// Loaded as a plain script after bible-books.js (window.DeskBibleParallels)
// and with require() in tests.
// ===================================================================

(function (root) {
  'use strict';

  const DeskBible = typeof module !== 'undefined' && module.exports ? require('./bible-books') : root.DeskBible;

  // Each line: the passages that tell the same section, separated by "|".
  const TABLE = `
Matt 1:1-17 | Luke 3:23-38
Matt 3:1-12 | Mark 1:1-8 | Luke 3:1-18 | John 1:19-28
Matt 3:13-17 | Mark 1:9-11 | Luke 3:21-22 | John 1:29-34
Matt 4:1-11 | Mark 1:12-13 | Luke 4:1-13
Matt 4:12-17 | Mark 1:14-15 | Luke 4:14-15
Matt 13:53-58 | Mark 6:1-6 | Luke 4:16-30
Matt 4:18-22 | Mark 1:16-20 | Luke 5:1-11
Mark 1:21-28 | Luke 4:31-37
Matt 8:14-17 | Mark 1:29-34 | Luke 4:38-41
Mark 1:35-39 | Luke 4:42-44
Matt 8:1-4 | Mark 1:40-45 | Luke 5:12-16
Matt 9:1-8 | Mark 2:1-12 | Luke 5:17-26
Matt 9:9-13 | Mark 2:13-17 | Luke 5:27-32
Matt 9:14-17 | Mark 2:18-22 | Luke 5:33-39
Matt 12:1-8 | Mark 2:23-28 | Luke 6:1-5
Matt 12:9-14 | Mark 3:1-6 | Luke 6:6-11
Matt 12:15-21 | Mark 3:7-12 | Luke 6:17-19
Matt 10:1-4 | Mark 3:13-19 | Luke 6:12-16
Matt 5:1-12 | Luke 6:20-26
Matt 5:38-48 | Luke 6:27-36
Matt 6:9-13 | Luke 11:1-4
Matt 6:25-34 | Luke 12:22-31
Matt 7:1-5 | Luke 6:37-42
Matt 7:7-11 | Luke 11:9-13
Matt 7:15-20 | Luke 6:43-45
Matt 7:24-27 | Luke 6:46-49
Matt 8:5-13 | Luke 7:1-10
Matt 8:18-22 | Luke 9:57-62
Matt 8:23-27 | Mark 4:35-41 | Luke 8:22-25
Matt 8:28-34 | Mark 5:1-20 | Luke 8:26-39
Matt 9:18-26 | Mark 5:21-43 | Luke 8:40-56
Matt 10:5-15 | Mark 6:7-13 | Luke 9:1-6
Matt 10:26-33 | Luke 12:2-9
Matt 10:34-36 | Luke 12:49-53
Matt 11:2-19 | Luke 7:18-35
Matt 11:20-24 | Luke 10:13-15
Matt 11:25-27 | Luke 10:21-22
Matt 12:22-30 | Mark 3:20-27 | Luke 11:14-23
Matt 12:31-37 | Mark 3:28-30 | Luke 12:10
Matt 12:38-42 | Luke 11:29-32
Matt 12:46-50 | Mark 3:31-35 | Luke 8:19-21
Matt 13:1-9 | Mark 4:1-9 | Luke 8:4-8
Matt 13:10-17 | Mark 4:10-12 | Luke 8:9-10
Matt 13:18-23 | Mark 4:13-20 | Luke 8:11-15
Mark 4:21-25 | Luke 8:16-18
Matt 13:31-32 | Mark 4:30-32 | Luke 13:18-19
Matt 13:33 | Luke 13:20-21
Matt 14:1-12 | Mark 6:14-29 | Luke 9:7-9
Matt 14:13-21 | Mark 6:30-44 | Luke 9:10-17 | John 6:1-15
Matt 14:22-33 | Mark 6:45-52 | John 6:16-21
Matt 14:34-36 | Mark 6:53-56
Matt 15:1-20 | Mark 7:1-23
Matt 15:21-28 | Mark 7:24-30
Matt 15:32-39 | Mark 8:1-10
Matt 16:1-4 | Mark 8:11-13
Matt 16:5-12 | Mark 8:14-21
Matt 16:13-20 | Mark 8:27-30 | Luke 9:18-21
Matt 16:21-23 | Mark 8:31-33 | Luke 9:22
Matt 16:24-28 | Mark 8:34-9:1 | Luke 9:23-27
Matt 17:1-8 | Mark 9:2-8 | Luke 9:28-36
Matt 17:9-13 | Mark 9:9-13
Matt 17:14-20 | Mark 9:14-29 | Luke 9:37-43
Matt 17:22-23 | Mark 9:30-32 | Luke 9:43-45
Matt 18:1-5 | Mark 9:33-37 | Luke 9:46-48
Mark 9:38-41 | Luke 9:49-50
Matt 18:6-9 | Mark 9:42-50 | Luke 17:1-2
Matt 18:12-14 | Luke 15:3-7
Matt 19:1-12 | Mark 10:1-12
Matt 19:13-15 | Mark 10:13-16 | Luke 18:15-17
Matt 19:16-30 | Mark 10:17-31 | Luke 18:18-30
Matt 20:17-19 | Mark 10:32-34 | Luke 18:31-34
Matt 20:20-28 | Mark 10:35-45
Matt 20:29-34 | Mark 10:46-52 | Luke 18:35-43
Matt 21:1-11 | Mark 11:1-11 | Luke 19:28-40 | John 12:12-19
Matt 21:12-17 | Mark 11:15-19 | Luke 19:45-48 | John 2:13-22
Matt 21:18-22 | Mark 11:12-14
Matt 21:23-27 | Mark 11:27-33 | Luke 20:1-8
Matt 21:33-46 | Mark 12:1-12 | Luke 20:9-19
Matt 22:1-14 | Luke 14:15-24
Matt 22:15-22 | Mark 12:13-17 | Luke 20:20-26
Matt 22:23-33 | Mark 12:18-27 | Luke 20:27-40
Matt 22:34-40 | Mark 12:28-34 | Luke 10:25-28
Matt 22:41-46 | Mark 12:35-37 | Luke 20:41-44
Matt 23:1-36 | Mark 12:38-40 | Luke 20:45-47
Matt 23:37-39 | Luke 13:34-35
Mark 12:41-44 | Luke 21:1-4
Matt 24:1-2 | Mark 13:1-2 | Luke 21:5-6
Matt 24:3-14 | Mark 13:3-13 | Luke 21:7-19
Matt 24:15-28 | Mark 13:14-23 | Luke 21:20-24
Matt 24:29-31 | Mark 13:24-27 | Luke 21:25-28
Matt 24:32-35 | Mark 13:28-31 | Luke 21:29-33
Matt 24:36-44 | Mark 13:32-37 | Luke 17:26-35
Matt 24:45-51 | Luke 12:41-48
Matt 25:14-30 | Luke 19:11-27
Matt 26:1-5 | Mark 14:1-2 | Luke 22:1-2
Matt 26:6-13 | Mark 14:3-9 | John 12:1-8
Matt 26:14-16 | Mark 14:10-11 | Luke 22:3-6
Matt 26:17-19 | Mark 14:12-16 | Luke 22:7-13
Matt 26:20-25 | Mark 14:17-21 | Luke 22:21-23 | John 13:21-30
Matt 26:26-29 | Mark 14:22-25 | Luke 22:14-20 | 1 Cor 11:23-26
Matt 26:30-35 | Mark 14:26-31 | Luke 22:31-34 | John 13:36-38
Matt 26:36-46 | Mark 14:32-42 | Luke 22:39-46
Matt 26:47-56 | Mark 14:43-52 | Luke 22:47-53 | John 18:1-11
Matt 26:57-68 | Mark 14:53-65 | Luke 22:63-71
Matt 26:69-75 | Mark 14:66-72 | Luke 22:54-62 | John 18:15-27
Matt 27:3-10 | Acts 1:18-19
Matt 27:11-14 | Mark 15:1-5 | Luke 23:1-5 | John 18:28-38
Matt 27:15-26 | Mark 15:6-15 | Luke 23:13-25 | John 18:39-19:16
Matt 27:27-31 | Mark 15:16-20 | John 19:2-3
Matt 27:32-44 | Mark 15:21-32 | Luke 23:26-43 | John 19:17-27
Matt 27:45-56 | Mark 15:33-41 | Luke 23:44-49 | John 19:28-30
Matt 27:57-61 | Mark 15:42-47 | Luke 23:50-56 | John 19:38-42
Matt 28:1-10 | Mark 16:1-8 | Luke 24:1-12 | John 20:1-10
Luke 24:36-43 | John 20:19-23
Luke 24:50-53 | Acts 1:9-11
Acts 9:1-19 | Acts 22:3-16 | Acts 26:9-18
Acts 10:1-48 | Acts 11:1-18
Exod 20:1-17 | Deut 5:6-21
Num 13:1-14:45 | Deut 1:19-46
Gen 36:1-43 | 1 Chr 1:35-54
1 Sam 31:1-13 | 1 Chr 10:1-12
2 Sam 5:1-3 | 1 Chr 11:1-3
2 Sam 5:6-10 | 1 Chr 11:4-9
2 Sam 5:11-16 | 1 Chr 14:1-7
2 Sam 5:17-25 | 1 Chr 14:8-17
2 Sam 6:1-11 | 1 Chr 13:1-14
2 Sam 6:12-23 | 1 Chr 15:25-16:3
2 Sam 7:1-17 | 1 Chr 17:1-15
2 Sam 7:18-29 | 1 Chr 17:16-27
2 Sam 8:1-18 | 1 Chr 18:1-17
2 Sam 10:1-19 | 1 Chr 19:1-19
2 Sam 12:26-31 | 1 Chr 20:1-3
2 Sam 21:18-22 | 1 Chr 20:4-8
2 Sam 22:1-51 | Ps 18:1-50
2 Sam 23:8-39 | 1 Chr 11:10-47
2 Sam 24:1-25 | 1 Chr 21:1-27
1 Kgs 2:10-12 | 1 Chr 29:26-30
1 Kgs 3:4-15 | 2 Chr 1:2-13
1 Kgs 5:1-18 | 2 Chr 2:1-18
1 Kgs 6:1-38 | 2 Chr 3:1-14
1 Kgs 7:13-51 | 2 Chr 3:15-5:1
1 Kgs 8:1-11 | 2 Chr 5:2-14
1 Kgs 8:12-21 | 2 Chr 6:1-11
1 Kgs 8:22-53 | 2 Chr 6:12-42
1 Kgs 8:62-66 | 2 Chr 7:4-10
1 Kgs 9:1-9 | 2 Chr 7:11-22
1 Kgs 9:10-28 | 2 Chr 8:1-18
1 Kgs 10:1-13 | 2 Chr 9:1-12
1 Kgs 10:14-29 | 2 Chr 9:13-28 | 2 Chr 1:14-17
1 Kgs 11:41-43 | 2 Chr 9:29-31
1 Kgs 12:1-24 | 2 Chr 10:1-11:4
1 Kgs 14:21-31 | 2 Chr 12:1-16
1 Kgs 15:1-8 | 2 Chr 13:1-22
1 Kgs 15:9-24 | 2 Chr 14:1-16:14
1 Kgs 22:1-40 | 2 Chr 18:1-34
1 Kgs 22:41-50 | 2 Chr 20:31-21:1
2 Kgs 8:16-24 | 2 Chr 21:5-20
2 Kgs 8:25-29 | 2 Chr 22:1-6
2 Kgs 11:1-21 | 2 Chr 22:10-23:21
2 Kgs 12:1-21 | 2 Chr 24:1-27
2 Kgs 14:1-22 | 2 Chr 25:1-28
2 Kgs 15:1-7 | 2 Chr 26:1-23
2 Kgs 15:32-38 | 2 Chr 27:1-9
2 Kgs 16:1-20 | 2 Chr 28:1-27
2 Kgs 18:1-8 | 2 Chr 29:1-2
2 Kgs 18:13-37 | 2 Chr 32:1-19 | Isa 36:1-22
2 Kgs 19:1-37 | 2 Chr 32:20-23 | Isa 37:1-38
2 Kgs 20:1-11 | 2 Chr 32:24-26 | Isa 38:1-22
2 Kgs 20:12-21 | 2 Chr 32:27-33 | Isa 39:1-8
2 Kgs 21:1-18 | 2 Chr 33:1-20
2 Kgs 21:19-26 | 2 Chr 33:21-25
2 Kgs 22:1-20 | 2 Chr 34:1-28
2 Kgs 23:1-3 | 2 Chr 34:29-32
2 Kgs 23:21-23 | 2 Chr 35:1-19
2 Kgs 23:28-30 | 2 Chr 35:20-27
2 Kgs 23:31-35 | 2 Chr 36:1-4
2 Kgs 23:36-24:7 | 2 Chr 36:5-8
2 Kgs 24:8-17 | 2 Chr 36:9-10
2 Kgs 24:18-25:7 | 2 Chr 36:11-21 | Jer 52:1-11 | Jer 39:1-10
2 Kgs 25:8-21 | Jer 52:12-27
2 Kgs 25:27-30 | Jer 52:31-34
2 Chr 36:22-23 | Ezra 1:1-3
1 Chr 9:1-34 | Neh 11:1-24
Ezra 2:1-70 | Neh 7:6-73
1 Chr 16:8-22 | Ps 105:1-15
1 Chr 16:23-33 | Ps 96:1-13
1 Chr 16:34-36 | Ps 106:47-48
Ps 14:1-7 | Ps 53:1-6
Ps 40:13-17 | Ps 70:1-5
Ps 57:7-11 | Ps 108:1-5
Ps 60:5-12 | Ps 108:6-13
Isa 2:2-4 | Mic 4:1-3
Jer 49:7-22 | Obad 1-9
2 Pet 2:1-22 | Jude 3-16
`;

  // A verse's place in its book, so ranges compare as numbers.
  const at = (c, v) => c * 1000 + v;
  const startOf = (r) => at(r.c1, r.v1 == null ? 1 : r.v1);
  const endOf = (r) => at(r.c2, r.v2 == null ? 999 : r.v2);

  // [[ref, ref, ...], ...] — every reference read once, at load.
  const GROUPS = TABLE.trim().split('\n').map((line) => line.split('|').map((t) => {
    const { refs } = DeskBible.parse(t.trim());
    return refs[0];
  }).filter(Boolean)).filter((g) => g.length > 1);

  /**
   * The parallels for a passage on screen: [{ at: { c, v }, refs: [...] }],
   * in order. `at` is where a section of the passage begins that is told
   * elsewhere too (or where the passage itself begins, when it opens in the
   * middle of such a section), and `refs` are the other tellings.
   */
  function forPassage(ref) {
    if (!ref || !ref.code) return [];
    const from = startOf(ref);
    const to = endOf(ref);
    const out = new Map();
    for (const group of GROUPS) {
      for (const member of group) {
        if (member.code !== ref.code) continue;
        const a = startOf(member);
        if (endOf(member) < from || a > to) continue;
        const where = Math.max(a, from);
        const others = group.filter((m) => m !== member);
        const k = String(where);
        if (!out.has(k)) out.set(k, { at: { c: Math.floor(where / 1000), v: where % 1000 }, refs: [] });
        const list = out.get(k).refs;
        for (const o of others) if (!list.some((x) => DeskBible.toId(x) === DeskBible.toId(o))) list.push(o);
      }
    }
    return [...out.values()].sort((x, y) => at(x.at.c, x.at.v) - at(y.at.c, y.at.v));
  }

  /**
   * Where each parallel goes on the blocks bible-text.js made: at the heading
   * of the section it begins in, or at its verse when there is no heading
   * for it (a translation without headings, headings turned off, or a passage
   * that opens before its first heading). Returns { heads: Map(blockIndex ->
   * refs), verses: Map('c.v' -> refs) }, each verse key naming the first
   * verse on screen at or after where the section begins.
   */
  function place(blocks, list, useHeadings) {
    const heads = new Map();
    const verses = new Map();
    if (!list || !list.length) return { heads, verses };
    // The verses in order, and the first verse after each heading.
    const order = [];
    const headAt = [];
    let pendingHeads = [];
    (blocks || []).forEach((b, i) => {
      if (b.t === 'h') { pendingHeads.push(i); return; }
      for (const p of b.pieces || []) {
        if (!p.num) continue;
        const pos = at(p.c, p.v);
        order.push({ pos, key: `${p.c}.${p.v}` });
        for (const h of pendingHeads) headAt.push({ i: h, pos });
        pendingHeads = [];
      }
    });
    const add = (map, k, refs) => {
      const list2 = map.get(k) || [];
      for (const r of refs) if (!list2.some((x) => DeskBible.toId(x) === DeskBible.toId(r))) list2.push(r);
      map.set(k, list2);
    };
    // One heading per section: the last of a run (a psalm's title under its
    // number, say) is the one nearest the text.
    const sections = headAt.filter((h, i) => !headAt[i + 1] || headAt[i + 1].pos !== h.pos);
    for (const item of list) {
      const pos = at(item.at.c, item.at.v);
      if (useHeadings) {
        let sec = null;
        for (let i = 0; i < sections.length; i++) {
          const next = sections[i + 1];
          if (sections[i].pos <= pos && (!next || pos < next.pos)) { sec = sections[i]; break; }
        }
        if (sec) { add(heads, sec.i, item.refs); continue; }
      }
      const v = order.find((o) => o.pos >= pos);
      if (v) add(verses, v.key, item.refs);
    }
    return { heads, verses };
  }

  const api = { GROUPS, forPassage, place };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DeskBibleParallels = api;
}(typeof window !== 'undefined' ? window : this));
