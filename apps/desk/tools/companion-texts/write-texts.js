// Writes texts/<collection>/<CODE>.json.gz from the splitter's output, with each chapter's Bible passages.
const C = require(process.cwd() + '/public/js/companion-books'); const zlib = require('zlib'), fs = require('fs'), path = require('path');
const src = process.argv[2];
for (const f of fs.readdirSync(src).filter((f) => f.endsWith('.json'))) {
  const code = f.replace('.json', ''); const b = C.books.find((x) => x.code === code && x.local);
  if (!b) { console.log('skip', code); continue; }
  const ch = JSON.parse(fs.readFileSync(path.join(src, f), 'utf8'));
  if (b.chapters && b.chapters.length !== ch.length) throw new Error(`${code}: ${ch.length} chapters, list has ${b.chapters.length}`);
  const out = ch.map((c, i) => { const m = b.chapters && b.chapters[i]; const based = m && m.ranges && m.ranges.length ? C.basedLabel(m) : '';
    return based ? { title: c.title, text: c.text, based } : { title: c.title, text: c.text }; });
  const p = path.join('texts', b.collection.id, code + '.json.gz');
  const old = fs.existsSync(p) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(p))) : [];
  fs.writeFileSync(p, zlib.gzipSync(JSON.stringify(out), { level: 9 }));
  const changed = out.filter((c, i) => !old[i] || old[i].text !== c.text || old[i].title !== c.title || (old[i].based||'') !== (c.based||'')).length;
  console.log(code, out.length, 'chapters,', changed, 'changed; based on', out.filter((c) => c.based).length);
}
