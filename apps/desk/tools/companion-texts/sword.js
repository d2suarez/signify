// Read a SWORD zCom/zCom4 commentary into { [bookCode]: { [chapter]: [[verse, text]] } }.
// Usage: node sword.js <canon.h> <moduleDir> <ver4:0|1> <bible-books.js> [codes...]
'use strict';
const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const [canonPath, dir, four, booksPath] = process.argv.slice(2);
const B = require(path.resolve(booksPath));
const canon = fs.readFileSync(canonPath, 'utf8');
const vm = canon.slice(canon.indexOf('int vm[]')).match(/\{([\s\S]*?)\}/)[1].replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').match(/\d+/g).map(Number);
if (vm.length !== 1189) throw new Error(`vm has ${vm.length}`);
const chapters = B.BOOKS.map((b) => b.chapters);
// verses per chapter, per book
let k = 0; const verses = chapters.map((n) => { const a = vm.slice(k, k + n); k += n; return a; });
const ext = fs.readdirSync(dir).find((f) => /\.[bcv]zs$/.test(f)).slice(-3, -2);   // b, c or v
function testament(t) {
  const idx = (s) => path.join(dir, `${t}.${ext}z${s}`);
  if (!fs.existsSync(idx('s'))) return null;
  const bzs = fs.readFileSync(idx('s')); const bzv = fs.readFileSync(idx('v')); const bzz = fs.readFileSync(idx('z'));
  const vsize = four === '1' ? 12 : 10;
  const cache = new Map();
  const block = (n) => {
    if (!cache.has(n)) {
      const off = bzs.readUInt32LE(n * 12), size = bzs.readUInt32LE(n * 12 + 4);
      cache.set(n, zlib.inflateSync(bzz.subarray(off, off + size)));
    }
    return cache.get(n);
  };
  return (i) => {
    if ((i + 1) * vsize > bzv.length) return '';
    const b = bzv.readUInt32LE(i * vsize), o = bzv.readUInt32LE(i * vsize + 4);
    const n = four === '1' ? bzv.readUInt32LE(i * vsize + 8) : bzv.readUInt16LE(i * vsize + 8);
    if (!n) return '';
    return { key: `${b}.${o}.${n}`, text: block(b).subarray(o, o + n).toString('utf8') };
  };
}
const ot = testament('ot'), nt = testament('nt');
const want = new Set(process.argv.slice(6));
const out = {};
for (const [t, first, last, read] of [['ot', 0, 38, ot], ['nt', 39, 65, nt]]) {
  if (!read) continue;
  let i = 2;   // 0 module heading, 1 testament heading
  for (let bi = first; bi <= last; bi++) {
    const code = B.BOOKS[bi].code;
    i += 1;    // book heading
    for (let c = 1; c <= chapters[bi]; c++) {
      const intro = read(i); i += 1;   // chapter heading (verse 0)
      const rows = [];
      if (intro && intro.text.trim()) rows.push([0, intro.text, 0]);
      // A note written on several verses is one entry the verses all point
      // to (a SWORD "link"): kept once, as [first verse, text, last verse].
      let last = null;
      for (let v = 1; v <= verses[bi][c - 1]; v++, i++) {
        const e = read(i);
        if (!e || !e.text.trim()) { last = null; continue; }
        if (last && last.key === e.key) { last.row[2] = v; continue; }
        const row = [v, e.text, v]; rows.push(row); last = { key: e.key, row };
      }
      if ((!want.size || want.has(code)) && rows.length) (out[code] = out[code] || {})[c] = rows;
    }
  }
}
process.stdout.write(JSON.stringify(out));
