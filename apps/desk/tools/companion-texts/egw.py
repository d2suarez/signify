# Split the downloaded Ellen G. White and pioneer books into chapters.
# Usage: python3 -I egw.py <dl dir> <titles.json> <out dir> [CODE ...]
import re, json, sys, os, unicodedata, difflib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dropcaps import FIX, WORDS
D, TITLES, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
only = set(sys.argv[4:])
os.makedirs(OUT, exist_ok=True)
titles = json.load(open(TITLES))
FILES = {'PP': 'pg79498.txt', 'GC': 'pg25833.txt', 'Ed': 'pg62102.txt', 'HSFD': 'pg68714.txt',
         'DA': 'desireofages013385mbp.txt', 'AA': 'actsofapostlesin00whitrich.txt', 'SC': 'stepstochrist00whit_1.txt',
         'COL': 'christsobjectles00whit_0.txt', 'MH': 'ministryofhealin01whit.txt', 'CHR': 'waggoner1893.txt',
         'DAR': 'danielrevelation00smit_3.txt'}
# Headings as this printing has them, where they differ from the chapter list (index from 1).
ALIAS = {
  'PP': {46: 'The Blessing and the Curses'},
  'DA': {3: 'The Fulness of the Time', 21: 'Bethesda and the Sanhedrim', 61: 'Zaccheus'},
  'AA': {8: 'Before the Sanhedrim', 37: 'Journey to Jerusalem'},
  'COL': {18: 'Go into the Highw ay s', 27: 'Who Is My Neighbor?'},
  'MH': {19: 'In Contact with N attune', 38: 'Importance of Seeking True Knowledge'},
  'CHR': {9: 'The Lord Our Fighteousness'},
}
PRINTED = set()
# "CHAPTER THiRTY-FlUE," and the like, too garbled to read: their line in the scan (0-based).
# The line before a chapter's first line, where the scan's own heading could not be found
# (or a running head a page in was found instead).
START = {
  'DA': {34: 14074, 36: 14797, 54: 21198, 74: 28715},
  'COL': {0: 484, 1: 926, 2: 2257, 3: 2535, 4: 2750, 5: 2905, 6: 3327, 7: 3713, 8: 4241, 9: 4496,
          10: 4566, 11: 5050, 12: 5549, 13: 6151, 14: 6884, 15: 7422, 16: 8062, 17: 8381, 18: 9273,
          19: 9668, 20: 9953, 21: 10452, 22: 10969, 23: 11974, 24: 12510, 25: 14298, 26: 14736,
          27: 15319, 28: 15990},
  'MH': {0: 683, 7: 5063, 10: 6992, 17: 9832, 24: 13082, 26: 13892, 28: 14590, 33: 16158, 34: 16733, 42: 20911},
}
END = {'COL': 16639}   # before the hymn and the indexes
NUMS = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split()
TENS = {'twenty': 20, 'thirty': 30, 'forty': 40, 'fifty': 50, 'sixty': 60, 'seventy': 70, 'eighty': 80, 'ninety': 90}
def numword(w):
    w = w.lower().strip('.,•\' ')
    if re.fullmatch(r'\d+', w): return int(w)
    r = w.upper().replace('Y', 'V').replace('L', 'L')
    if re.fullmatch(r'[IVXL]+', r):
        v = {'I': 1, 'V': 5, 'X': 10, 'L': 50}; n = 0
        for a, b in zip(r, r[1:] + ' '): n += -v[a] if b != ' ' and v[a] < v[b] else v[a]
        return n
    parts = [p for p in re.sub(r'[^a-z-]', '', w).split('-') if p]; n = 0
    for p in parts:
        if p not in TENS and p not in NUMS:                  # OCR: "ELEWEN"
            close = difflib.get_close_matches(p, list(TENS) + NUMS, n=1, cutoff=0.6)
            if not close: return None
            p = close[0]
        if p in TENS: n += TENS[p]
        else: n += NUMS.index(p) + 1
    return n or None
BOOK = {'DA': 'The Desire of Ages', 'AA': 'The Acts of the Apostles', 'SC': 'Steps to Christ', 'COL': "Christ's Object Lessons",
        'MH': 'The Ministry of Healing', 'CHR': 'Christ and His Righteousness', 'DAR': 'Daniel and the Revelation'}
SCAN = {'DA', 'AA', 'SC', 'COL', 'MH', 'CHR', 'DAR'}

def norm(s):
    s = unicodedata.normalize('NFKD', s).lower().replace('’', "'")
    s = re.sub(r'^\s*(chapter\s+)?[0-9ivxlc]+[.)\s]+(?=[a-z“"‘\'])', '', s)   # "I. ", "Chapter 3 "
    s = re.sub(r'[^a-z]+', '', s)
    return s

def body(lines, gutenberg):
    t = '\n'.join(lines)
    if gutenberg:
        s = t.find('*** START'); e = t.find('*** END')
    return t

def clean_scan(lines, running, book):
    out = []
    bk = norm(book)
    for l in lines:
        s = l.strip()
        if re.fullmatch(r'[\[\(]?\d{1,4}[\]\)]?', s): continue          # page numbers
        n = re.sub(r'\d', '', norm(s))
        if s and len(s) < 60 and (n in running or difflib.SequenceMatcher(None, n, bk).ratio() > 0.8): continue   # running heads
        # a running head run into the first line of a page: "20 CHRIST AND HIS RIGHTEOUSNESS, through…"
        l = re.sub(r'^\s*\S{1,4}\s+' + r'\s+'.join(map(re.escape, book.upper().split())) + r'[.,]?\s+', '', l)
        out.append(re.sub(r'\s{2,}', ' ', l.replace('^', '').replace('*', '')).strip())
    return out

VOCAB = set()
for _f in ('pg79498.txt', 'pg25833.txt', 'pg62102.txt', 'pg68714.txt'):
    VOCAB |= set(re.findall(r'[a-z]+', open(os.path.join(D, _f), encoding='utf-8', errors='replace').read().lower()))

BACK = re.compile(r'(?i)^\W*(appendix|indexes|footnotes|scriptural\s+index|general\s+index|index\s+of\s+scripture\s+references|index\s+to\s+scripture\s+references|references\s+to\s+texts)\W*$')

def paras(lines, scan=False):
    ps, cur = [], []
    for l in lines + ['']:
        if l.strip(): cur.append(l.strip())
        elif cur: ps.append(cur); cur = []
    res = []
    for p in ps:
        txt = ''
        for l in p:
            if re.search(r'[a-z][-¬]$', txt) and re.match(r'[a-z]', l): txt = txt[:-1] + l
            else: txt = (txt + ' ' + l) if txt else l
        txt = re.sub(r'\s+([,.;:!?])', r'\1', txt)
        txt = re.sub(r'\s{2,}', ' ', txt).strip()
        res.append(txt)
    if scan:
        def junk(p):
            letters = sum(c.isalpha() for c in p)
            if letters < 0.6 * len(p): return True                       # page numbers, OCR noise
            if len(p) < 45 and not re.search(r'[.!?:;”"’\'),]$', p): return True   # captions, running heads
            if len(p) < 90 and p.upper() == p: return True                  # picture captions in capitals
            ws = re.findall(r"[A-Za-z]{3,}", p)
            if len(p) < 120 and ws and sum(w.lower() in VOCAB for w in ws) < 0.6 * len(ws): return True   # OCR noise
            return False
        res = [p for p in res if not junk(p)]
    # join a paragraph broken by a page turn (no end punctuation, next starts lowercase)
    out = []
    for p in res:
        if out and not re.search(r'[.!?:”"’\')\]—]$', out[-1]) and re.match(r'[a-z]', p): out[-1] += ' ' + p
        else: out.append(p)
    return out

def split(code):
    raw = open(os.path.join(D, FILES[code]), encoding='utf-8', errors='replace').read().replace('\r', '')
    if code not in SCAN:
        a = raw.find('*** START'); b = raw.find('*** END')
        raw = raw[raw.find('\n', a) + 1:b]
    lines = raw.split('\n')
    want = titles[code]
    alias = ALIAS.get(code, {})
    keys = [norm(alias.get(j + 1, t)) for j, t in enumerate(want)]
    nexts = []
    for i, l in enumerate(lines):
        k = i + 1
        while k < len(lines) and k < i + 4 and not lines[k].strip(): k += 1
        nexts.append(lines[k] if k < len(lines) else '')
    def n_of(l):
        n = norm(re.sub(r'[—-]\s*\d+\s*$', '', l.strip()))
        return re.sub(r'\d', '', n)
    def is_head(i, k):
        s = lines[i].strip()
        if not s or len(s) > 90: return False
        n = n_of(s)
        if not n: return False
        if n == k or (len(k) > 12 and n.startswith(k) and len(n) - len(k) < 4): return True
        if len(n) >= 6 and k.startswith(n):
            m = n + n_of(nexts[i])
            return m == k or (m.startswith(k) and len(m) - len(k) < 4)
        return False
    mark = {}
    for i, l in enumerate(lines):
        m = re.match(r'^\W{0,8}[CG]H?APTER\s+([A-Za-z0-9./-]+?)[.,]?\W{0,6}$', l.strip())
        if m:
            v = numword(m.group(1))
            if v: mark.setdefault(v, []).append(i)
    if code in SCAN: print(f'  {code}: CHAPTER lines for {sum(1 for j in range(len(keys)) if mark.get(j + 1))} of {len(keys)} chapters')
    for j, i in START.get(code, {}).items(): mark[j + 1] = [i]
    # A "CHAPTER TEN" line is the surest start (picture plates repeat chapter titles in their captions).
    cand = [sorted(mark[j + 1]) if mark.get(j + 1) else [i for i in range(len(lines)) if is_head(i, k)] for j, k in enumerate(keys)]
    starts, prev = [], -1
    for j, cs in enumerate(cand):
        pick = None
        for c in cs:
            if c <= prev: continue
            nxt = [x for x in cand[j + 1] if x > c] if j + 1 < len(cand) else []
            if j + 1 < len(cand) and nxt and nxt[0] - c < 25: continue       # a table of contents
            pick = c; break
        if pick is None: print(f'  ! {code} chapter {j+1} not found: {want[j]}'); starts.append(None); continue
        starts.append(pick); prev = pick
    running = set(keys) | {norm(want[0].split(':')[0])}
    chapters = []
    for j, s in enumerate(starts):
        if s is None: chapters.append({'title': want[j], 'text': ''}); continue
        e = next((x for x in starts[j + 1:] if x is not None), END.get(code, len(lines)))
        seg = lines[s + 1:e]
        cut = next((i for i, l in enumerate(seg) if BACK.match(l.strip())), None)
        if cut is not None and j == len(starts) - 1: seg = seg[:cut]
        if code in SCAN: seg = clean_scan(seg, running | {norm(code)}, BOOK[code])
        title = alias[j + 1] if code in PRINTED and (j + 1) in alias else want[j]
        txt = '\n\n'.join(paras(seg, code in SCAN))
        # the heading's own second line, and "CHAPTER EIGHT" lines, are not text
        chapters.append({'title': title, 'text': txt})
    return chapters

def smith():
    lines = open(os.path.join(D, FILES['DAR']), encoding='utf-8', errors='replace').read().split('\n')
    want = titles['DAR']
    # Each chapter's notes begin "Verse 1." ("Terse 1.", "Yeese 1." in the scan), after a few lines of
    # introduction that follow the chapter's picture plate.
    v1 = [i for i, l in enumerate(lines) if re.match(r'^\W{0,3}[VTY][a-zA-Z]{3,4}\s+1\s*[.,]?\s+[A-Z]', l.strip())
          and not re.match(r'(?i)^\W{0,3}(verses?|terse|yeese)\s+1\s*[.,]\s*$', l.strip())]
    v1 = [i for i in v1 if re.match(r'^\W{0,3}(Verse|Terse|Yeese|VERSE)\b', lines[i].strip())]
    # A chapter starts at its "Verse 1." note, or at the drop-cap opening a few lines above it.
    starts = []
    for i in v1:
        st = i
        for k in range(i - 1, max(0, i - 16), -1):
            m = re.match(r"^(\S+(?:\s\S{1,3})?)\s+(\S+)", lines[k].strip())
            if m and sum(c.isupper() for c in m.group(1)) >= 2 and re.match(r'[a-z]', m.group(2)) and not re.match(r'^(CHAPTER|Matt|Luke|Dan|Rev|Isa)', lines[k].strip()):
                st = k; break
        starts.append(st - 1)
    plate = next((i for i, l in enumerate(lines) if 'JOHN  WRITING  THE  REVELATION' in l or 'JOHN WRITING THE REVELATION' in l), None)
    if plate and len(starts) > 12 and starts[11] < plate < starts[12]: starts[12] = plate + 1   # Smith's opening of the Revelation
    print('  DAR: chapter starts found', len(starts), 'of', len(want))
    chapters = []
    for j, st in enumerate(starts[:len(want)]):
        e = starts[j + 1] if j + 1 < len(starts) else len(lines)
        seg = lines[st:e]
        if j == len(starts) - 1:
            cut = next((i for i, l in enumerate(seg) if BACK.match(l.strip()) or re.match(r'(?i)^\s*index', l.strip()) or 'RESEMBLANCE  BETWEEN' in l or 'RESEMBLANCE BETWEEN' in l), None)
            if cut: seg = seg[:cut]
        seg = [l for l in seg if not re.match(r'^\s*CHAPTER\s+\S+[.,]?\s+VERSES?\b', l.strip())]   # running heads
        seg = clean_scan(seg, {norm(t.split(': ', 1)[1]) for t in want} | {norm('Daniel'), norm('Revelation'), 'prophecyofdaniel', 'prophecyopdaniel', 'therevelation', 'introduction'}, BOOK['DAR'])
        chapters.append({'title': want[j], 'text': '\n\n'.join(paras(seg, True))})
    return chapters

def tidy(code, chapters):
    for j, c in enumerate(chapters):
        t = c['text']
        for bad, good in FIX.get(code, {}).get(j, []):
            if bad not in t[:3000]: print(f'  ! {code} {j}: first-word fix not found: {bad!r}')
            t = t.replace(bad, good, 1)
        t = re.sub(r'^\[Illustration[^\]]*\]\s*', '', t, flags=re.M)   # Gutenberg's picture markers
        if code in SCAN:
            t = re.sub(r'(\w)-\s+-?\s*[■•]\s*(\w)', r'\1\2', t)          # "anx- -• iously" (margin marks)
            t = re.sub(r'\s+(?:J-|-+\s*[■•—]+|-)\s+(?=[a-z])', ' ', t)        # stray marks before a word
            for rx, w in WORDS: t = re.sub(rx, w, t)
        c['text'] = t
    return chapters

for code in FILES:
    if only and code not in only: continue
    ch = tidy(code, smith() if code == 'DAR' else split(code))
    json.dump(ch, open(os.path.join(OUT, code + '.json'), 'w'), ensure_ascii=False)
    sizes = [len(c['text']) for c in ch]
    print(code, len(ch), 'chapters; min', min(sizes), 'max', max(sizes), 'total', sum(sizes))
