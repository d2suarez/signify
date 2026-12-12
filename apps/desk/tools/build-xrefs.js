#!/usr/bin/env node
// ===================================================================
// Teacher's Desk — build server/bible-xrefs.txt from OpenBible.info
//
// OpenBible.info's cross references (CC BY, https://www.openbible.info/labs/
// cross-references/) are about 345,000 pairs, each with readers' votes. The
// Bible widget wants only the strongest few: at most MAX per verse, each with
// at least MIN_VOTES, in the order of their votes.
//
//   curl -sSLo xr.zip https://a.openbible.info/data/cross-references.zip
//   unzip xr.zip
//   node tools/build-xrefs.js cross_references.txt
//
// Writes one line per verse: `MAT.4.4<TAB>DEU.8.3 LUK.4.4 JHN.6.63 ...`, every
// reference a canonical id that DeskBible.fromId() accepts. A target that is
// not (a range across books, or past the chapter limit) is cut to its first
// verse. Nothing of any translation's text is in it: it is only references.
// ===================================================================

'use strict';

const fs = require('fs');
const path = require('path');
const B = require('../public/js/bible-books');

const MAX = 4;
const MIN_VOTES = 10;

const input = process.argv[2];
if (!input) { console.error('usage: node tools/build-xrefs.js cross_references.txt'); process.exit(1); }

const verse = (s) => {
  const m = /^(\d?[A-Za-z]+)\.(\d+)\.(\d+)$/.exec(s);
  const book = m && B.findBook(m[1]);
  if (!book || +m[2] < 1 || +m[2] > book.chapters) return null;
  return { code: book.code, c: +m[2], v: +m[3] };
};

function target(s) {
  const [a, b] = s.split('-');
  const x = verse(a);
  if (!x) return null;
  const y = b ? verse(b) : x;
  const one = B.toId({ code: x.code, c1: x.c, v1: x.v, c2: x.c, v2: x.v });
  if (!y || y.code !== x.code) return one;
  const id = B.toId({ code: x.code, c1: x.c, v1: x.v, c2: y.c, v2: y.v });
  return B.fromId(id) ? id : one;
}

const lines = fs.readFileSync(input, 'utf8').split('\n');
const by = new Map();
let unread = 0;
for (const line of lines.slice(1)) {
  const [from, to, votes] = line.trim().split('\t');
  if (!from || !to || !(+votes >= MIN_VOTES)) continue;
  const f = verse(from);
  const t = target(to);
  if (!f || !t) { unread += 1; continue; }
  const key = `${f.code}.${f.c}.${f.v}`;
  if (t === key) continue;
  if (!by.has(key)) by.set(key, []);
  by.get(key).push([t, +votes]);
}

const order = (k) => { const [code, c, v] = k.split('.'); return B.BY_CODE.get(code).index * 1e6 + +c * 1e3 + +v; };
const out = [];
let n = 0;
for (const key of [...by.keys()].sort((a, b) => order(a) - order(b))) {
  const seen = new Set();
  const best = by.get(key).sort((a, b) => b[1] - a[1]).filter(([t]) => !seen.has(t) && seen.add(t)).slice(0, MAX).map(([t]) => t);
  n += best.length;
  out.push(`${key}\t${best.join(' ')}`);
}

const file = path.join(__dirname, '..', 'server', 'bible-xrefs.txt');
fs.writeFileSync(file, `# Cross references: OpenBible.info (https://www.openbible.info/labs/cross-references/), CC BY. Strongest ${MAX} per verse with ${MIN_VOTES}+ votes; built by tools/build-xrefs.js.\n${out.join('\n')}\n`);
console.log(`${out.length} verses, ${n} references, ${unread} lines not read -> ${path.relative(process.cwd(), file)}`);
