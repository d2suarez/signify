# Split the downloaded public-domain books into chapters of plain text.
# Usage: python3 -I books.py <dl dir> <out dir>
import re, json, sys, os
D, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)

def paras(block):
    """Blank-line paragraphs; wrapped prose joined, short verse lines kept."""
    out = []
    for p in re.split(r'\n\s*\n', block):
        lines = [l.rstrip() for l in p.split('\n') if l.strip()]
        if not lines: continue
        short = sum(1 for l in lines if len(l.strip()) < 52) / len(lines)
        if len(lines) > 1 and short > 0.6:
            t = '\n'.join(l.strip() for l in lines)
        else:
            t = ' '.join(l.strip() for l in lines)
        t = re.sub(r'\[\d+\]', '', t)                    # footnote / link markers
        t = re.sub(r'(?<![A-Za-z])_([^_]+)_(?![A-Za-z])', r'\1', t)   # Gutenberg _italics_
        t = t.replace('_', '')
        t = re.sub(r'[ \t]+', ' ', t).strip()
        if t: out.append(t)
    return '\n\n'.join(out)

def ccel_sections(name):
    s = open(f'{D}/{name}', encoding='utf-8').read()
    s = s[:s.find('Index of Scripture References')] if 'Index of Scripture References' in s else s
    out = []
    for part in re.split(r'\n\s*_{20,}\s*\n', s):
        lines = part.strip('\n').split('\n')
        while lines and not lines[0].strip(): lines.pop(0)
        if not lines: continue
        title = lines[0].strip()
        if re.match(r'\[\d+\]', title) or set(title) <= {'_'}: continue   # a footnote, or a rule
        out.append((title, '\n'.join(lines[1:])))
    return out

def tidy_text(t):
    t = re.sub(r'^\[(?:Picture|Illustration)[^\]]*\]\s*', '', t, flags=re.M)   # picture captions
    t = re.sub(r'^\s*-+0-+\s*', '', t)                                           # a "----0----" divider before the text
    return re.sub(r'^(["“‘]?)([a-z])', lambda m: m.group(1) + m.group(2).upper(), t)   # a lowercased first letter

def save(code, title, chapters):
    for c in chapters: c['text'] = tidy_text(c['text'])
    for c in chapters: assert c['text'].strip(), (code, c['title'])
    json.dump({'code': code, 'title': title, 'chapters': chapters}, open(f'{OUT}/{code}.json', 'w'), ensure_ascii=False)
    print(code, len(chapters), sum(len(c['text']) for c in chapters))

# --- Spurgeon, Morning and Evening: one reading per morning and evening, each on one verse.
chs = []
for title, body in ccel_sections('morneve.txt'):
    m = re.match(r'(Morning|Evening), (\w+ \d+)$', title)
    if not m: continue
    body = re.sub(r'(\[\d+\])?\s*Go To (Morning|Evening) Reading', '', body, flags=re.I)
    lines = body.strip('\n').split('\n')
    # the verse, then its reference on a line of its own
    text = paras(body)
    ps = text.split('\n\n')
    ref = ps[1] if len(ps) > 1 and re.match(r'^[1-3]?\s?[A-Z][a-z]+(?: [a-z]+)*(?: of [A-Z][a-z]+)? \d+(:\d+)?', ps[1]) else ''
    # one-chapter books are cited by verse alone: "Jude 20" is Jude 1:20
    ref = re.sub(r'^((?:[23] John|Jude|Philemon|Obadiah) )(\d+)(?!:)', r'\g<1>1:\2', ref)
    chs.append({'title': title, 'text': text, 'based': ref})
save('MORN', 'Morning and Evening', chs)

# --- Murray, With Christ in the School of Prayer (not the George Müller appendix: extracts from Müller).
chs = []
for title, body in ccel_sections('prayer.txt'):
    if re.match(r'(PREFACE|[A-Z-]+ LESSON)\.?$', title):
        chs.append({'title': title.rstrip('.').title().replace('Ninteenth', 'Nineteenth'), 'text': paras(body)})
save('PRAYER', 'With Christ in the School of Prayer', chs)

# --- Bunyan, The Pilgrim's Progress (CCEL, 1853 Derby and Miller): Apology, Part 1 and Part 2 by stage; no editor's notes.
chs = []; part = 0
for title, body in ccel_sections('pilgrim.txt'):
    if title in ("THE AUTHOR'S APOLOGY", "THE AUTHOR'S WAY"): pass
    elif title == 'PART I' or title.startswith('THE AUTHOR\'S WAY'): pass
    if title == "THE AUTHOR'S APOLOGY": chs.append({'title': "The Author's Apology for His Book", 'text': paras(body)}); continue
    if title == "THE AUTHOR'S WAY": part = 2; chs.append({'title': "Part 2: The Author's Way of Sending Forth His Second Part", 'text': paras(body)}); continue
    if title == 'PART I': part = 1; continue
    if title == 'courteous companions,':   # Part 2 opens mid-sentence after its preface heading
        chs.append({'title': 'Part 2: The Opening', 'text': paras('Courteous Companions,\n' + body)}); continue   # printed in small capitals; the copy lowercased it
    m = re.match(r'THE (\w+) STAGE$', title)
    if m and part: chs.append({'title': f'Part {part}: The {m.group(1).title()} Stage', 'text': paras(body)}); continue
    if title == 'CONCLUSION': chs.append({'title': 'Part 1: Conclusion', 'text': paras(body)})
save('PILG', "The Pilgrim's Progress", chs)

def gutenberg(name):
    s = open(f'{D}/{name}', encoding='utf-8-sig').read().replace('\r\n', '\n')
    a = s.find('*** START OF'); a = s.find('\n', a) + 1
    b = s.find('*** END OF')
    return s[a:b]

# --- Bunyan, Grace Abounding (Gutenberg 654, 1905 RTS edition): his preface, the account in parts, imprisonment, conclusion.
s = gutenberg('grace.txt'); L = s.split('\n')
def between(a, b):
    head = lambda l, h: l.strip().startswith(h) and not re.search(r'\s\d+$', l.strip())   # not the contents line
    i = next(k for k, l in enumerate(L) if head(l, a)); j = next(k for k, l in enumerate(L) if k > i and head(l, b))
    return '\n'.join(L[i + 1:j])
pre = between('A PREFACE', 'GRACE ABOUNDING TO THE CHIEF OF SINNERS')
main = between('GRACE ABOUNDING TO THE CHIEF OF SINNERS', 'A BRIEF ACCOUNT OF THE AUTHOR')
prison = between('A BRIEF ACCOUNT OF THE AUTHOR', 'THE CONCLUSION')
concl = between('THE CONCLUSION', 'FOOTNOTES')
chs = [{'title': 'A Preface', 'text': paras(pre)}]
ps = paras(main).split('\n\n'); size = 45
for k in range(0, len(ps), size):
    chs.append({'title': f'Grace Abounding, part {k // size + 1}', 'text': '\n\n'.join(ps[k:k + size])})
chs.append({'title': "A Brief Account of the Author's Imprisonment", 'text': paras(prison)})
chs.append({'title': 'The Conclusion', 'text': paras(concl)})
save('GRACE', 'Grace Abounding to the Chief of Sinners', chs)

# --- Bunyan, The Holy War (Gutenberg 395, 1907 RTS edition): his verses to the reader, his advertisement, the story in parts. Not the editor's preface.
s = gutenberg('holy_war_pg.txt'); L = s.split('\n')
reader = between('TO THE READER.', 'AN ADVERTISEMENT TO THE READER.')
advert = between('AN ADVERTISEMENT TO THE READER.', 'A RELATION OF THE HOLY WAR.')
story = between('A RELATION OF THE HOLY WAR.', 'FOOTNOTES')
chs = [{'title': 'To the Reader', 'text': paras(reader)}, {'title': 'An Advertisement to the Reader', 'text': paras(advert)}]
ps = paras(story).split('\n\n'); size = 40
for k in range(0, len(ps), size):
    chs.append({'title': f'The Holy War, part {k // size + 1}', 'text': '\n\n'.join(ps[k:k + size])})
save('HOLY', 'The Holy War', chs)

# --- Murray, Humility (Gutenberg 57121, Revell): preface and twelve chapters.
s = gutenberg('humility.txt'); L = s.split('\n')
toc = [k for k, l in enumerate(L) if re.match(r"^\s*[IVX]+\.\s*''", l)]
names = [re.sub(r"^\s*[IVX]+\.\s*''\s*", '', L[k]).strip() for k in toc]
pre_i = next(k for k, l in enumerate(L) if l.strip().startswith('PREFACE'))
pre_end = next(k for k in range(toc[0], pre_i - 1, -1) if L[k].strip() and not re.match(r"^\s*[IVX]+\.\s*''", L[k]) and k < toc[0]) if False else toc[0]
starts = [k for k, l in enumerate(L) if k > toc[-1] and re.match(r'^\s*[IVX]+\.\s*$', l)]
assert len(starts) == len(names) == 12, (len(starts), len(names))
pre = '\n'.join(L[pre_i + 1: toc[0]])
pre = re.split(r'\n\s*CONTENTS', pre)[0]
chs = [{'title': 'Preface', 'text': paras(pre)}]
for n, st in enumerate(starts):
    end = starts[n + 1] if n + 1 < len(starts) else len(L)
    chs.append({'title': f'Humility {names[n]}' if names[n].startswith(('And', 'In')) else f'Humility: {names[n]}', 'text': paras('\n'.join(L[st + 1:end]))})
for c in chs: c['title'] = re.sub(r'^Humility (And|In) ', lambda m: f'Humility {m.group(1).lower()} ', c['title'])
save('HUMBLE', 'Humility: The Beauty of Holiness', chs)
