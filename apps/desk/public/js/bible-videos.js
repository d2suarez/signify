// ===================================================================
// Teacher's Desk — BibleProject's book overview videos, by book
//
// Hand-built. Every id was checked on 2026-12-04 against YouTube's own oEmbed
// answer: author "BibleProject" (youtube.com/@bibleproject) and a title naming
// the book. Their terms (bibleproject.com/terms) allow embedding the YouTube
// stream, with credit naming BibleProject and a link to bibleproject.com, no
// editing or re-hosting, and nothing paid.
//
// `at` is the last chapter the first of two parts covers; it only decides
// which part is offered first.
// ===================================================================

(function (root) {
  'use strict';

  const TABLE = {
    'GEN': { ids: ['GQI72THyO5I', 'F4isSyennFo'], at: 11 },
    'EXO': { ids: ['jH_aojNJM3E', 'oNpTha80yyE'], at: 18 },
    'LEV': { ids: ['IJ-FekWUZzE'] },
    'NUM': { ids: ['tp5MIrMZFqo'] },
    'DEU': { ids: ['q5QEH9bH8AU'] },
    'JOS': { ids: ['JqOqJlFF_eU'] },
    'JDG': { ids: ['kOYy8iCfIJ4'] },
    'RUT': { ids: ['0h1eoBeR4Jk'] },
    '1SA': { ids: ['QJOju5Dw0V0'] },
    '2SA': { ids: ['YvoWDXNDJgs'] },
    '1KI': { ids: ['bVFW3wbi9pk'], name: '1–2 Kings' },
    '1CH': { ids: ['HR7xaHv3Ias'], name: '1–2 Chronicles' },
    'EZR': { ids: ['MkETkRv9tG8'], name: 'Ezra–Nehemiah' },
    'EST': { ids: ['JydNSlufRIs'] },
    'JOB': { ids: ['xQwnH8th_fs'] },
    'PSA': { ids: ['j9phNEaPrv8'] },
    'PRO': { ids: ['AzmYV8GNAIM'] },
    'ECC': { ids: ['lrsQ1tc-2wk'] },
    'SNG': { ids: ['4KC7xE4fgOw'] },
    'ISA': { ids: ['d0A6Uchb1F8', '_TzdEPuqgQg'], at: 39 },
    'JER': { ids: ['RSK36cHbrk0'] },
    'LAM': { ids: ['p8GDFPdaQZQ'] },
    'EZK': { ids: ['R-CIPu1nko8', 'SDeCWW_Bnyw'], at: 33 },
    'DAN': { ids: ['9cSC9uobtPM'] },
    'HOS': { ids: ['kE6SZ1ogOVU'] },
    'JOL': { ids: ['zQLazbgz90c'] },
    'AMO': { ids: ['mGgWaPGpGz4'] },
    'OBA': { ids: ['i4ogCrEoG5s'] },
    'JON': { ids: ['dLIabZc0O4c'] },
    'MIC': { ids: ['MFEUEcylwLc'] },
    'NAM': { ids: ['Y30DanA5EhU'] },
    'HAB': { ids: ['OPMaRqGJPUU'] },
    'ZEP': { ids: ['oFZknKPNvz8'] },
    'HAG': { ids: ['juPvv_xcX-U'] },
    'ZEC': { ids: ['_106IfO6Kc0'] },
    'MAL': { ids: ['HPGShWZ4Jvk'] },
    'MAT': { ids: ['3Dv4-n6OYGI', 'GGCF3OPWN14'], at: 13 },
    'MRK': { ids: ['HGHqu9-DtXk'] },
    'LUK': { ids: ['XIb_dCIxzr0', '26z_KhwNdD8'], at: 9 },
    'JHN': { ids: ['G-2e9mMf7E8', 'RUfh_wOsauk'], at: 12 },
    'ACT': { ids: ['CGbNw855ksw', 'Z-17KxpjL0Q'], at: 12 },
    'ROM': { ids: ['ej_6dVdJSIU', '0SVTl4Xa5fY'], at: 4 },
    '1CO': { ids: ['yiHf8klCCc4'] },
    '2CO': { ids: ['3lfPK2vfC54'] },
    'GAL': { ids: ['vmx4UjRFp0M'] },
    'EPH': { ids: ['Y71r-T98E2Q'] },
    'PHP': { ids: ['oE9qqW1-BkU'] },
    'COL': { ids: ['pXTXlDxQsvc'] },
    '1TH': { ids: ['No7Nq6IX23c'] },
    '2TH': { ids: ['kbPBDKOn1cc'] },
    '1TI': { ids: ['7RoqnGcEjcs'] },
    '2TI': { ids: ['urlvnxCaL00'] },
    'TIT': { ids: ['PUEYCVXJM3k'] },
    'PHM': { ids: ['aW9Q3Jt6Yvk'] },
    'HEB': { ids: ['1fNWTZZwgbs'] },
    'JAS': { ids: ['qn-hLHWwRYY'] },
    '1PE': { ids: ['WhP7AZQlzCg'] },
    '2PE': { ids: ['wWLv_ITyKYc'] },
    '1JN': { ids: ['l3QkE6nKylM'], name: '1–3 John' },
    'JUD': { ids: ['6UoCmakZmys'] },
    'REV': { ids: ['5nvVVcYD-0w', 'QpnIrbq2bKo'], at: 11 },
  };
  // Books BibleProject covers together with a neighbour.
  const SHARED = { '2KI': '1KI', '2CH': '1CH', 'NEH': 'EZR', '2JN': '1JN', '3JN': '1JN' };

  /** The overviews for a book, the part with this chapter first: [{ id, label, short }]. */
  function forBook(code, chapter, bookName) {
    const entry = TABLE[SHARED[code] || code];
    if (!entry) return [];
    const name = entry.name || bookName;
    // `short` is what fits on a toolbar button.
    const two = entry.ids.length > 1;
    const list = entry.ids.map((id, i) => ({
      id,
      label: two ? `${name} overview, part ${i + 1}` : `${name} overview`,
      short: two ? `${name} video ${i + 1}` : `${name} video`,
    }));
    // In a shared video the second book's chapters are not the first's.
    if (entry.at && chapter > entry.at) list.reverse();
    return list;
  }

  /** The player's address: YouTube's no-cookie one, put on the page only on Play. */
  const embedUrl = (id) => `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`;

  const api = { TABLE, SHARED, forBook, embedUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DeskBibleVideos = api;
}(typeof window !== 'undefined' ? window : this));
