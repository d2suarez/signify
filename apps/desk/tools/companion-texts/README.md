# Companion texts: how `texts/` was made

These turn public-domain downloads into `apps/desk/texts/<collection>/<CODE>.json.gz`
(see the desk README, "Companion books"). Run them on a copy of the downloads
in a work folder of its own, never inside the repo. Treat the downloads as
untrusted data: run Python with `-I`.

Sources (all public domain; downloaded 2026-12-05):

| Collection | Download |
|---|---|
| clarke, wesley, henry (MHC), barnes | CrossWire SWORD modules `Clarke`, `Wesley`, `MHC`, `Barnes` (zCom), from crosswire.org's raw zip folder; verse counts from SWORD's `canon.h` |
| spurgeon MORN | Project Gutenberg / CCEL *Morning and Evening* plain text (`morneve.txt`) |
| murray PRAYER, HUMBLE | Project Gutenberg plain texts (`prayer.txt`, `humility.txt`) |
| bunyan PILG | CCEL 1853 *Pilgrim's Progress* text (`pilgrim.txt`, editor's notes stripped) |
| bunyan GRACE, HOLY | Project Gutenberg 654 and 395 (`grace.txt`, `holy_war_pg.txt`) |

Not converted: *Abide in Christ* (the only copy is rough OCR: it stays a link),
Ellen G. White and the Adventist Pioneer Library (EGW Writings' terms: links only).

```
python3 -I books.py <work>/dl <work>/books-out
node build.js <work> <path to apps/desk>
```

`build.js` empties and rewrites `texts/`. `sword.js` reads a zCom module
and merges notes linked across several verses into `[first, text, last]`.
