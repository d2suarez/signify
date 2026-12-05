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

| egw PP, GC, Ed; andrews HSFD | Project Gutenberg 79498, 25833, 62102, 68714 |
| egw DA, AA, SC, COL, MH; smith DAR; waggoner CHR | Internet Archive `_djvu.txt` of desireofages013385mbp, actsofapostlesin00whitrich, stepstochrist00whit_1, christsobjectles00whit_0, ministryofhealin01whit, danielrevelation00smit_3, christ-and-his-righteousness-1893-echo-publishing |

Not converted: *Abide in Christ* (the only copy is rough OCR: it stays a link)
and *Thoughts From the Mount of Blessing* (no downloadable early printing).
Nothing is taken from EGW Writings.

`egw.py` splits the White and pioneer books on their printed chapter headings
(or "CHAPTER TEN" lines, or Smith's "Verse 1." notes), in the order of the
desk's chapter lists, cleans the scans (page numbers, running heads, captions,
broken hyphens) and stops before appendices and indexes. Where a scan's
heading is too garbled to find, the chapter's first line is pinned in its
`START` table. `dropcaps.py` puts back each scanned chapter's first word (the
large initial letter never scans), read chapter by chapter; the run reports
any fix it no longer finds. `write-texts.js` (run from apps/desk) writes the
output into texts/ with the `based` labels from companion-books.js; the tests
check that every chapter count matches.

```
python3 -I books.py <work>/dl <work>/books-out
python3 -I egw.py <work>/dl2 <titles.json> <work>/egw-out
node tools/companion-texts/write-texts.js <work>/egw-out   # from apps/desk
node build.js <work> <path to apps/desk>
```

`build.js` empties and rewrites `texts/`. `sword.js` reads a zCom module
and merges notes linked across several verses into `[first, text, last]`.
