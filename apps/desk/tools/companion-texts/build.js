// Turn the read modules and books into texts/<collection>/<CODE>.json.gz for the desk.
// Usage: node build.js <work dir> <desk dir>
//   <work dir>/dl/x/<Module>/  the unzipped SWORD modules (Clarke, Wesley, MHC, Barnes) and dl/canon.h
//   <work dir>/books-out/     what books.py wrote
'use strict';
const fs = require('fs'); const path = require('path'); const zlib = require('zlib'); const { execFileSync } = require('child_process');
const [S, DESK] = process.argv.slice(2);
const B = require(path.join(DESK, 'public/js/bible-books.js'));
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…' };
function clean(html) {
  let s = String(html)
    .replace(/<title[^>]*>([\s\S]*?)<\/title>/gi, '\n$1\n')
    .replace(/<(lb|br)\b[^>]*\/?>/gi, '\n')
    .replace(/<\/?(p|div|l|lg|item|list|h\d)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m));
  return s.split('\n').map((l) => l.replace(/[ \t ]+/g, ' ').trim()).filter(Boolean).join('\n\n');
}
const gz = (file, obj) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(obj), { level: 9 })); };
const OUT = path.join(DESK, 'texts');
fs.rmSync(OUT, { recursive: true, force: true });
const NT = B.BOOKS.filter((b) => b.testament === 'new').map((b) => b.code);
const GEN_ACTS = B.BOOKS.filter((b) => b.index <= B.BOOKS.find((x) => x.code === 'ACT').index).map((b) => b.code);
const MODULES = [
  ['clarke', 'Clarke/modules/comments/zcom/clarke', 0, []],
  ['wesley', 'Wesley/modules/comments/zcom4/wesley', 1, NT],
  ['henry', 'MHC/modules/comments/zcom4/mhc', 1, GEN_ACTS],
  ['barnes', 'Barnes/modules/comments/zcom/barnes', 0, NT],
];
for (const [id, dir, four, codes] of MODULES) {
  const raw = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, 'sword.js'), path.join(S, 'dl/canon.h'), path.join(S, 'dl/x', dir), String(four), path.join(DESK, 'public/js/bible-books.js'), ...codes], { maxBuffer: 1 << 30 }));
  let n = 0, chars = 0;
  for (const [code, chs] of Object.entries(raw)) {
    const out = {};
    for (const [c, rows] of Object.entries(chs)) {
      // [verse, text] or, for a note on several verses, [first, text, last]
      const kept = rows.map(([v, t, to]) => (to > v ? [v, clean(t), to] : [v, clean(t)])).filter((r) => r[1]);
      if (kept.length) { out[c] = kept; n += kept.length; chars += kept.reduce((a, [, t]) => a + t.length, 0); }
    }
    gz(path.join(OUT, id, `${code}.json.gz`), out);
  }
  console.log(id, Object.keys(raw).length, 'books', n, 'notes', (chars / 1e6).toFixed(1), 'M chars');
}
const BOOKS = { MORN: 'spurgeon', PRAYER: 'murray', HUMBLE: 'murray', PILG: 'bunyan', GRACE: 'bunyan', HOLY: 'bunyan' };
for (const [code, id] of Object.entries(BOOKS)) {
  const d = JSON.parse(fs.readFileSync(path.join(S, 'books-out', `${code}.json`), 'utf8'));
  gz(path.join(OUT, id, `${code}.json.gz`), d.chapters);
}
