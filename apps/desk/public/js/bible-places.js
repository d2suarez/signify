// GENERATED — do not edit. Made by classroom-atlas/tools/emit-desk-places.js
// from the Classroom Atlas gazetteer (built 2026-08-27); rerun that tool instead.
//
// The 346 biblical places Classroom Atlas can put on a map, by name, and
// the atlas's own rules for deciding when a word in a passage is that place.
// The Bible widget links those words to the atlas, so the two always agree.
// Places nobody can locate are not here: they are never linked.
const BIBLE_PLACES_BUILT = '2026-08-27';
const BIBLE_PLACES_RAW = [{"n":"Abel-beth-maachah"},{"n":"Abel-Shittim","a":["Abila","Tall el-Hammam"]},{"n":"Absalom's Monument","a":["Tomb of Absalom"],"k":"feature"},{"n":"Achaia","a":["Achaea"],"k":"nation"},{"n":"Adramyttium"},{"n":"Adullam"},{"n":"Aenon"},{"n":"Aijalon","a":["Ajalon","Yalo"]},{"n":"Alexandria"},{"n":"Alqosh"},{"n":"Ammon","a":["Ammonite","Ammonites","Ancient Aleppo"],"k":"nation"},{"n":"Amphipolis","a":["Amfipoli"]},{"n":"Anathoth"},{"n":"Antioch","a":["Antakya","Syrian"]},{"n":"Antipatris"},{"n":"Antonia Fortress"},{"n":"Aphek","a":["Afek"]},{"n":"Apollonia"},{"n":"Arabia","a":["Arabian Peninsula"],"k":"nation"},{"n":"Arad"},{"n":"Aram","a":["Syrians","Arameans","Aram-Damascus"],"k":"nation"},{"n":"Arbela","a":["Erbil"]},{"n":"Arimathea"},{"n":"Armenia","k":"region"},{"n":"Arnon","a":["Wadi Mujib"],"k":"feature"},{"n":"Ashdod","a":["Azotus"]},{"n":"Ashkelon","a":["Askelon","Ascalon"]},{"n":"Asia","k":"nation"},{"n":"Asshur","a":["Assur"]},{"n":"Assos","a":["Behramkale"]},{"n":"Assyria","a":["Assyrian","Assyrians"],"k":"nation"},{"n":"Athens"},{"n":"Attalia","a":["Antalya"]},{"n":"Azekah"},{"n":"Babylon","a":["near Hillah"]},{"n":"Beeroth"},{"n":"Beersheba","a":["Beer-Sheba"]},{"n":"Beirut"},{"n":"Berea","a":["Beroea","Veria"]},{"n":"Beth-horon","a":["Beth Horon","Bethhoron","Beit Ur al-Fauqa"]},{"n":"Beth-shean","a":["Betshean","Beit She'an"]},{"n":"Beth-shemesh","a":["Beth Shemesh","Tel Beit Shemesh"]},{"n":"Bethabara","a":["Al-Maghtas"]},{"n":"Bethany","a":["al-Eizariya"]},{"n":"Bethany beyond the Jordan","a":["Al-Maghtas"]},{"n":"Bethel","a":["Beitin"]},{"n":"Bether","a":["Betar"]},{"n":"Bethlehem"},{"n":"Bethphage"},{"n":"Bethsaida"},{"n":"Bithynia","k":"nation"},{"n":"Bozrah","a":["Busaira"]},{"n":"Brook Cherith","a":["Wadi al-Yabis"],"k":"feature"},{"n":"Byblos"},{"n":"Cabul"},{"n":"Caesarea","a":["Caesarea Maritima"]},{"n":"Caesarea Maritima","a":["Caesarea"]},{"n":"Caesarea Philippi","a":["Banias"]},{"n":"Calah","a":["Nimrud"]},{"n":"Cana","a":["Kafr Kanna"]},{"n":"Canaan","a":["Canaanite","Canaanites"],"k":"nation"},{"n":"Capernaum"},{"n":"Cappadocia","k":"nation"},{"n":"Carchemish"},{"n":"Carem"},{"n":"Caria","k":"region"},{"n":"Cenchrea","a":["Kechries"]},{"n":"Cenchreae","a":["Kechries"]},{"n":"Chaldea","a":["Chaldees","Chaldeans"],"k":"nation"},{"n":"Chephirah","a":["Tel Be'er Sheva"]},{"n":"Chezib","a":["Achziv"]},{"n":"Chezib of Judah","a":["Lebaoth","Beth Pelet","En Eglaim","Hammath","Hosah","Irpeel","Mahaneh Dan","Rogelim"]},{"n":"Chios","k":"feature"},{"n":"Chorazin"},{"n":"Cilicia","k":"nation"},{"n":"Clauda","a":["Gavdos"],"k":"feature"},{"n":"Cnidus","a":["Knidos","Tekir"]},{"n":"Colossae"},{"n":"Corduene","a":["Gordyene"],"k":"feature"},{"n":"Corinth","a":["Ancient Corinth"]},{"n":"Cos","a":["Coos","Kos"],"k":"feature"},{"n":"Country of the Gerasenes","a":["Kursi"]},{"n":"Crete","k":"feature"},{"n":"Crossing of the Sea","a":["near the Bitter Lakes"]},{"n":"Cush","a":["Nubia","Ethiopia","Kush","Kingdom of Kush"],"k":"nation"},{"n":"Cyprus","k":"feature"},{"n":"Cyrene"},{"n":"Damascus"},{"n":"Dan","a":["Dan (formerly Laish)","Laish","Tel Dan"]},{"n":"Dead Sea","a":["Dead Sea Works"],"k":"feature"},{"n":"Decapolis","k":"region"},{"n":"Derbe","a":["Kerti Hüyük"]},{"n":"Dibon","a":["Dhiban"]},{"n":"Dor","a":["Tel Dor"]},{"n":"Dothan","a":["Tel Dothan"]},{"n":"Ebla","k":"nation"},{"n":"Ecbatana"},{"n":"Edom","a":["Edomite","Edomites"],"k":"nation"},{"n":"Egypt","a":["Egyptian","Egyptians"],"k":"nation"},{"n":"Ekron"},{"n":"Elam","k":"nation"},{"n":"Elath","a":["Eilat"]},{"n":"Elim","a":["Wadi Gharandal"]},{"n":"Emmaus","a":["Emmaus Nicopolis"]},{"n":"En Gedi","a":["Ein Gedi Nature Reserve"],"k":"feature"},{"n":"En-gedi","a":["En Gedi","Engedi","Ein Gedi Nature Reserve","Ein Gedi"],"k":"feature"},{"n":"Endor"},{"n":"Ephesus","a":["Selçuk","Ephesia"]},{"n":"Eridu"},{"n":"Eritrea","k":"region"},{"n":"Eshnunna"},{"n":"Eshtaol"},{"n":"Ethiopia","k":"nation"},{"n":"Euphrates","k":"feature"},{"n":"Ezion-Geber"},{"n":"Fair Havens","a":["Kaloi Limenes"]},{"n":"Gadara","a":["Umm Qais"]},{"n":"Galatia","k":"nation"},{"n":"Galilee","k":"region"},{"n":"Gath","a":["Tell es-Safi"]},{"n":"Gath-hepher","a":["Mashhad"]},{"n":"Gaza","a":["Gaza City"]},{"n":"Geba","a":["Jaba'"]},{"n":"Gehenna","a":["Hinnom"]},{"n":"Gerasa","a":["Jerash"]},{"n":"Gethsemane","a":["Garden of Gethsemane"],"k":"feature"},{"n":"Gezer"},{"n":"Gibeah"},{"n":"Gibeon","a":["Al-Jib"]},{"n":"Gihon","a":["Gihon Spring"],"k":"feature"},{"n":"Gilboa","a":["Mount Gilboa"],"k":"feature"},{"n":"Gilead","k":"region"},{"n":"Gilgal","a":["near Jericho"]},{"n":"Golan","k":"region"},{"n":"Golgotha","a":["the place of the skull","Church of the Holy Sepulchre","Calvary"]},{"n":"Goshen","a":["Land of Goshen"],"k":"region"},{"n":"Great Sea","a":["Mediterranean Sea"],"k":"feature"},{"n":"Greece","a":["Grecians","Greeks","Ancient Greece"],"k":"nation"},{"n":"Hamath","a":["Hama"]},{"n":"Haran","a":["Harran"]},{"n":"Hattusa","a":["Hatti"]},{"n":"Hazor","a":["Tel Hazor"]},{"n":"Hebron"},{"n":"Helam"},{"n":"Herodium","k":"feature"},{"n":"Heshbon"},{"n":"Holon"},{"n":"Hormah","a":["Tel Masos"]},{"n":"Iconium","a":["Konya"]},{"n":"Idumea","a":["Edom"],"k":"region"},{"n":"Imgur-Enlil","a":["Balawat"]},{"n":"India"},{"n":"Israel","a":["Israelite","Israelites","Kingdom of Israel"],"k":"nation"},{"n":"Italy","k":"nation"},{"n":"Jabbok","a":["Zarqa River"],"k":"feature"},{"n":"Jabesh-Gilead"},{"n":"Jabneh","a":["Yibna"]},{"n":"Jarmuth"},{"n":"Jericho"},{"n":"Jerusalem","a":["Ariel","City of David","Jebus","Salem","Zion"]},{"n":"Jezreel"},{"n":"Jokneam","a":["Tel Yokneam"]},{"n":"Joppa","a":["Jaffa"]},{"n":"Jordan River","k":"feature"},{"n":"Judah","a":["Kingdom of Judah"],"k":"nation"},{"n":"Judea","a":["Judaea"],"k":"region"},{"n":"Kabzeel"},{"n":"Kadesh-barnea","a":["Kadesh","Ein el-Qudeirat"]},{"n":"Kedesh"},{"n":"Keilah"},{"n":"Kidron"},{"n":"Kidron Valley","k":"feature"},{"n":"Kir-hareseth","a":["Kir-heres","Kir of Moab","Al-Karak"]},{"n":"Kirjathjearim","a":["Tel Aviv University"]},{"n":"Kish"},{"n":"Kishon","a":["Kishon River"]},{"n":"Lachish","a":["Tel Lachish"]},{"n":"Land of Goshen","a":["Eastern Nile Delta"],"k":"region"},{"n":"Laodicea","a":["Laodicea on the Lycus","near Denizli"]},{"n":"Larsa"},{"n":"Lebanon","k":"region"},{"n":"Libya","k":"nation"},{"n":"Lycaonia","k":"region"},{"n":"Lycia","k":"nation"},{"n":"Lydda","a":["Lod"]},{"n":"Lydia","k":"nation"},{"n":"Lystra","a":["Hatunsaray area"]},{"n":"Macedonia","k":"nation"},{"n":"Machaerus"},{"n":"Machpela","a":["Cave of the Patriarchs"]},{"n":"Magdala","a":["Migdal"]},{"n":"Mahanaim"},{"n":"Malta","a":["St Paul’s Bay","Melita"],"k":"feature"},{"n":"Maon","a":["Horvat Maon"]},{"n":"Marah","a":["‘Ain Hawarah"]},{"n":"Mareshah","a":["Maresha"]},{"n":"Mari"},{"n":"Masada"},{"n":"Medeba","a":["Madaba"]},{"n":"Media","a":["Median Empire"],"k":"nation"},{"n":"Megiddo","a":["Tel Megiddo"]},{"n":"Memphis","a":["Noph","Mit Rahina"]},{"n":"Michmash","a":["Michmas"]},{"n":"Midian","a":["Midianite","Midianites"],"k":"nation"},{"n":"Miletus","a":["Balat"]},{"n":"Mitylene","a":["Mytilene"]},{"n":"Mizpah","a":["Mizpah in Benjamin"]},{"n":"Moab","a":["Moabite","Moabites"],"k":"nation"},{"n":"Mount Ararat","a":["Ağrı Dağı"],"k":"feature"},{"n":"Mount Carmel","a":["Muhraqa"],"k":"feature"},{"n":"Mount Ebal","k":"feature"},{"n":"Mount Gerizim","k":"feature"},{"n":"Mount Hermon","a":["Senir","Sirion"],"k":"feature"},{"n":"Mount Nebo","k":"feature"},{"n":"Mount of Beatitudes","a":["Korazim plateau"],"k":"feature"},{"n":"Mount of Olives","a":["Jerusalem"],"k":"feature"},{"n":"Mount Sinai","a":["Mount Horeb","Jebel Musa","Horeb"],"k":"feature"},{"n":"Mount Tabor","k":"feature"},{"n":"Mount Zion","k":"feature"},{"n":"Myra","a":["Demre"]},{"n":"Mysia","k":"nation"},{"n":"Nabatea","a":["Nabataean Kingdom"],"k":"nation"},{"n":"Nain","a":["Nein"]},{"n":"Nazareth"},{"n":"Neapolis","a":["Kavala"]},{"n":"Negev","a":["Negeb","the South"],"k":"region"},{"n":"Nicopolis"},{"n":"Nile","k":"feature"},{"n":"Nineveh","a":["Mosul"]},{"n":"Nob"},{"n":"Ono"},{"n":"Ophel"},{"n":"Ophrah"},{"n":"Osroene","k":"nation"},{"n":"Palmyra"},{"n":"Pamphylia","k":"nation"},{"n":"Paphos"},{"n":"Parthia","k":"nation"},{"n":"Patara","a":["Gelemiş"]},{"n":"Patmos","k":"feature"},{"n":"Penuel"},{"n":"Perea","k":"region"},{"n":"Perga","a":["Aksu"]},{"n":"Pergamum","a":["Pergamos","Pergamon","Bergama"]},{"n":"Persepolis"},{"n":"Persia","a":["Persians","Iran","Achaemenid Empire"],"k":"nation"},{"n":"Petra"},{"n":"Philadelphia","a":["Alaşehir"]},{"n":"Philippi","a":["Filippoi"]},{"n":"Philistia","a":["Philistine","Philistines"],"k":"nation"},{"n":"Phoenicia","a":["Sidonians","Phoenicians"],"k":"nation"},{"n":"Phrygia","k":"nation"},{"n":"Pisidia","k":"region"},{"n":"Pisidian Antioch","a":["Antioch of Pisidia","Yalvaç"]},{"n":"Plains of Moab","a":["Jordan Valley","Shittim"],"k":"feature"},{"n":"Pontus","k":"nation"},{"n":"Pool of Bethesda","k":"feature"},{"n":"Pool of Siloam","a":["Siloam"],"k":"feature"},{"n":"Ptolemais","a":["Akko","Acco","Acre"]},{"n":"Puteoli","a":["Pozzuoli"]},{"n":"Qumran"},{"n":"Ramah","a":["Ramah in Benjamin"]},{"n":"Rameses","a":["Raamses","Pi-Ramesses","Qantir"]},{"n":"Ramoth-Gilead"},{"n":"Red Sea","k":"feature"},{"n":"Rephidim","a":["Wadi Feiran"],"k":"feature"},{"n":"Rhegium","a":["Reggio Calabria"]},{"n":"Rhodes"},{"n":"Riblah","a":["Ribleh"]},{"n":"Roman Empire","a":["Classical Athens","Ancient Athens"]},{"n":"Rome","a":["Romans"],"k":"nation"},{"n":"Salamis","a":["near Famagusta"]},{"n":"Salim","a":["Aenon near Salim"]},{"n":"Salmone","a":["Cape Sideros","Cape Sidero"],"k":"feature"},{"n":"Samaria","a":["Sebastia"],"k":"region"},{"n":"Samos","k":"feature"},{"n":"Samothrace","a":["Samothraki"],"k":"feature"},{"n":"Sardis","a":["Sart"]},{"n":"Sea of Galilee","a":["Sea of Chinnereth","Sea of Tiberias","Lake of Gennesaret"],"k":"feature"},{"n":"Sela","a":["Petra"]},{"n":"Seleucia Pieria","a":["Samandağ","Seleucia"]},{"n":"Sepphoris"},{"n":"Sharon","a":["Sharon plain"],"k":"region"},{"n":"Sheba","k":"nation"},{"n":"Shechem"},{"n":"Shephelah","a":["the lowland"],"k":"region"},{"n":"Shiloh"},{"n":"Shomron","a":["Samaria"],"k":"region"},{"n":"Shubat-Enlil","a":["Tell Leilan"]},{"n":"Shunem"},{"n":"Sicily","k":"feature"},{"n":"Sidon","a":["Saida"]},{"n":"Sinai","a":["Sinai Peninsula"],"k":"feature"},{"n":"Smyrna","a":["İzmir"]},{"n":"Socoh","a":["Sokho"]},{"n":"Spain","k":"nation"},{"n":"Succoth","a":["Pithom"]},{"n":"Sumer","k":"region"},{"n":"Susa","a":["Shush"]},{"n":"Sychar","a":["Nablus","Bir Ya’qub","Jacob’s Well"]},{"n":"Syracuse","a":["Siracusa"]},{"n":"Syria","k":"nation"},{"n":"Syrtis","a":["Gulf of Sidra"],"k":"feature"},{"n":"Taanach","a":["Ti'inik"]},{"n":"Tarshish","a":["Tartessus","possibly southern Spain"]},{"n":"Tarsus"},{"n":"Tekoa"},{"n":"Teman","k":"region"},{"n":"Temple Mount","k":"feature"},{"n":"Teqoa","a":["Tuqu'"]},{"n":"The Temple","a":["Temple Mount"]},{"n":"The Upper Room","a":["Cenacle"]},{"n":"Thebes","a":["No-amon"]},{"n":"Thessalonica","a":["Thessaloniki"]},{"n":"Three Taverns","a":["Tre Taverne"]},{"n":"Thyatira","a":["Akhisar"]},{"n":"Tiberias"},{"n":"Tigris","k":"feature"},{"n":"Timnah","a":["Timnath"]},{"n":"Timnath-serah","a":["Timnath-heres"]},{"n":"Tirzah"},{"n":"Tishbe","a":["Gilead","Listib"]},{"n":"Trachonitis","a":["Lajat"]},{"n":"Troas","a":["Dalyan"]},{"n":"Trogyllium","a":["Dilek Peninsula-Büyük Menderes Delta National Park","Dilek Peninsula"]},{"n":"Tushhan"},{"n":"Tyre"},{"n":"Ugarit","a":["Ancient Aleppo"]},{"n":"Umma"},{"n":"Ur of the Chaldeans","a":["Ur"]},{"n":"Urartu","k":"nation"},{"n":"Urkish","a":["Urkesh"]},{"n":"Uruk"},{"n":"Valley of Elah","a":["Ella Valley"],"k":"feature"},{"n":"Valley of Jezreel","a":["Jezreel Valley"],"k":"feature"},{"n":"Via Dolorosa"},{"n":"Yemen"},{"n":"Zanoah"},{"n":"Zarephath","a":["Sarafand"]},{"n":"Zarethan","a":["Zaretan"]},{"n":"Zeredathah","a":["Zaretan"]},{"n":"Ziklag"},{"n":"Zion"},{"n":"Ziph"},{"n":"Zoara"},{"n":"Zorah"}];
const BIBLE_PLACES_UNLOCATED = [];

const BiblePlaces = (function () {
  const all = BIBLE_PLACES_RAW.map(r => ({
    name: r.n, lat: r.y, lon: r.x,
    alias: r.a || [], img: r.i || null, desc: r.d || '', note: r.t || '',
    wiki: r.w || null, verses: r.v || [],
    exact: !!r.e, approx: !!r.q, sited: r.s || '', region: !!r.r,
    kind: r.k || 'city', ancient: !!r.h,
  }));

  // Named in scripture, but nobody knows where. Listed, never plotted.
  const unlocated = (typeof BIBLE_PLACES_UNLOCATED !== 'undefined' ? BIBLE_PLACES_UNLOCATED : [])
    .map(u => ({ name: u.n, desc: u.d || '', verses: u.v || [], why: u.w }));
  const unlocatedByName = new Map(unlocated.map(u => [u.name.toLowerCase(), u]));

  // every name the text might use -> the place
  const byName = new Map();
  all.forEach(p => [p.name].concat(p.alias).forEach(n => {
    const k = n.toLowerCase();
    if (!byName.has(k)) byName.set(k, p);
  }));

  // Names that are people or tribes at least as often as they are places.
  // These only count when the sentence is clearly talking about a location.
  const AMBIGUOUS = new Set(['ai', 'ammon', 'aram', 'asher', 'benjamin', 'canaan', 'cush', 'dan',
    'edom', 'egypt', 'elam', 'ephraim', 'gad', 'gilead', 'israel', 'jebus', 'joseph', 'judah',
    'levi', 'manasseh', 'midian', 'moab', 'naphtali', 'no', 'on', 'ophir', 'reuben', 'salem',
    'seir', 'sheba', 'simeon', 'tarshish', 'timnah', 'uz', 'zebulun', 'zion', 'lud', 'put',
    'magog', 'gomer', 'javan', 'heth', 'amalek', 'shem', 'ham']);

  // A location is being described when one of these comes just before the name…
  const CUE = /\b(in|at|to|from|into|unto|toward|towards|through|throughout|near|beyond|against|by|upon|over|around|beside|between|past|via|of)\s+(the\s+)?$|\b(land|city|cities|town|wilderness|desert|valley|plain|plains|mount|mountain|hill|river|brook|sea|lake|coast|border|borders|region|district|way|road|gate|king|kings|queen|province|country|territory|house|road)\s+of\s+(the\s+)?$/i;
  // …and is not, when the name is being used for a person or a family line.
  const NOT_A_PLACE_CUE = /\b(son|sons|daughter|daughters|children|child|descendants|tribe|tribes|house|God|LORD|Lord|men|people|seed|offspring|father|mother|brother|sister)\s+of\s+(the\s+)?$/i;

  // Build one matcher over every name, longest first so "Caesarea Philippi"
  // wins over "Caesarea". Hyphens and spaces are interchangeable because
  // translations disagree (Beth-shean / Beth Shean).
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  const pattern = names.map(n => esc(n).replace(/[-\s]+/g, '[-\\s]+').replace(/[’']/g, '[’\']?')).join('|');
  const RE = new RegExp('\\b(' + pattern + ')\\b', 'gi');

  // Find the places a passage actually names.
  // Every real hit of a place name in a piece of text, with its position.
  // scan() and annotate() both read from this, so the highlighted words in the
  // passage are exactly the places pinned on the map — never more, never fewer.
  function matches(text) {
    const out = [];
    if (!text) return out;
    let m;
    RE.lastIndex = 0;
    while ((m = RE.exec(text))) {
      const raw = m[1];
      const key = raw.toLowerCase().replace(/[-\s]+/g, ' ');
      let place = byName.get(key) || byName.get(key.replace(/\s+/g, '-')) || byName.get(key.replace(/[-\s]+/g, ''));
      if (!place) {
        // the pattern is built from the same keys, so fall back to a scan
        for (const [k, v] of byName) {
          if (k.replace(/[-\s]+/g, ' ') === key) { place = v; break; }
        }
      }
      if (!place) continue;

      // A place name in scripture is capitalised; a lowercase hit is the
      // ordinary English word ("on the mountain", "no one").
      if (raw[0] !== raw[0].toUpperCase()) continue;

      const before = text.slice(Math.max(0, m.index - 40), m.index);
      if (NOT_A_PLACE_CUE.test(before)) continue;
      if (AMBIGUOUS.has(key) && !CUE.test(before)) continue;

      out.push({ place, raw, index: m.index, end: m.index + raw.length });
    }
    return out;
  }

  // Split text into plain and place segments, for highlighting in the reading
  // pane. Returns [{ text, place|null }] covering the whole string.
  function annotate(text) {
    const segs = [];
    let at = 0;
    matches(text).forEach(h => {
      if (h.index < at) return;                 // overlapping match, keep the first
      if (h.index > at) segs.push({ text: text.slice(at, h.index), place: null });
      segs.push({ text: text.slice(h.index, h.end), place: h.place });
      at = h.end;
    });
    if (at < text.length) segs.push({ text: text.slice(at), place: null });
    return segs;
  }

  function scan(text) {
    if (!text) return [];
    const found = new Map();
    matches(text).forEach(h => {
      const place = h.place;
      const m = { index: h.index };
      const rec = found.get(place.name);
      const sentence = sentenceAround(text, m.index);
      if (rec) { rec.count++; if (rec.quotes.length < 2 && !rec.quotes.includes(sentence)) rec.quotes.push(sentence); }
      else found.set(place.name, { place, count: 1, quotes: [sentence], first: m.index });
    });
    return [...found.values()].sort((a, b) => a.first - b.first);
  }

  // The places a passage names that we cannot honestly put on the map.
  const UNL_RE = unlocated.length
    ? new RegExp('\\b(' + unlocated.map(u => esc(u.name)
        .replace(/[-\s]+/g, '[-\\s]+')).sort((a, b) => b.length - a.length).join('|') + ')\\b', 'gi')
    : null;

  function scanUnlocated(text) {
    if (!text || !UNL_RE) return [];
    const out = new Map();
    let m;
    UNL_RE.lastIndex = 0;
    while ((m = UNL_RE.exec(text))) {
      const raw = m[1];
      if (raw[0] !== raw[0].toUpperCase()) continue;
      const key = raw.toLowerCase().replace(/[-\s]+/g, ' ');
      let u = unlocatedByName.get(key);
      if (!u) for (const [k, v] of unlocatedByName) { if (k.replace(/[-\s]+/g, ' ') === key) { u = v; break; } }
      if (!u) continue;
      const before = text.slice(Math.max(0, m.index - 40), m.index);
      if (NOT_A_PLACE_CUE.test(before)) continue;
      if (AMBIGUOUS.has(key) && !CUE.test(before)) continue;
      if (!out.has(u.name)) out.set(u.name, { place: u, quote: sentenceAround(text, m.index) });
    }
    return [...out.values()];
  }

  function sentenceAround(text, i) {
    let s = text.lastIndexOf('.', i);
    let e = text.indexOf('.', i);
    s = s < 0 ? 0 : s + 1;
    e = e < 0 ? text.length : e + 1;
    let out = text.slice(s, e).replace(/\s+/g, ' ').trim();
    if (out.length > 220) {
      const rel = i - s;
      out = (rel > 100 ? '…' : '') + out.slice(Math.max(0, rel - 100), rel + 120).trim() + '…';
    }
    return out;
  }

  const find = n => byName.get(String(n || '').toLowerCase()) || null;

  return { all, find, scan, annotate, matches, scanUnlocated, unlocated,
           built: BIBLE_PLACES_BUILT, count: all.length };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = BiblePlaces;
