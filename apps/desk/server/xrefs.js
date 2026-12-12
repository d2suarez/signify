// ===================================================================
// Teacher's Desk — cross references for the Bible widget
//
// From OpenBible.info's cross references (CC BY), cut by
// tools/build-xrefs.js to the strongest few per verse and kept in
// server/bible-xrefs.txt. Only references: no translation's text is in it,
// so the same list serves every translation, and nothing licensed is kept.
// Never taken from the ESV's or API.Bible's own answers.
// ===================================================================

'use strict';

const fs = require('fs');
const path = require('path');
const B = require('../public/js/bible-books');

const CREDIT = {
  text: 'Cross references: OpenBible.info, CC BY',
  url: 'https://www.openbible.info/labs/cross-references/',
};

let table = null;

function load() {
  if (table) return table;
  table = new Map();
  const text = fs.readFileSync(path.join(__dirname, 'bible-xrefs.txt'), 'utf8');
  for (const line of text.split('\n')) {
    if (!line || line[0] === '#') continue;
    const [key, list] = line.split('\t');
    if (key && list) table.set(key, list.split(' ').filter((id) => B.fromId(id)));
  }
  return table;
}

/**
 * The cross references for the verses of one passage (a canonical id, as the
 * passage route takes): { verses: { 'c.v': [id, ...] }, credit }, or null when
 * the id is not one the widget could have sent.
 */
function forPassage(refId) {
  const ref = B.fromId(refId);
  if (!ref) return null;
  const t = load();
  const verses = {};
  for (let c = ref.c1; c <= ref.c2; c++) {
    const first = c === ref.c1 && ref.v1 != null ? ref.v1 : 1;
    const last = c === ref.c2 && ref.v2 != null ? ref.v2 : 200;
    for (let v = first; v <= last; v++) {
      const list = t.get(`${ref.code}.${c}.${v}`);
      if (list && list.length) verses[`${c}.${v}`] = list;
    }
  }
  return { verses, credit: CREDIT };
}

module.exports = { forPassage, CREDIT };
