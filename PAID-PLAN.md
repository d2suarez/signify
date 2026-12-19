# If Signify ever charges: what would have to change

A running list, started 2026-12-04. Every Signify tool is free today. This file lists what would have to change if any of them were ever sold: by subscription, per school, freemium, or with ads. **Add to it whenever an app gains an outside API, data set, font, sound, model or library** (see `CLAUDE.md`).

This is not legal advice. Re-read the clause before acting on an item, because terms change.

**How to read an item**
- **What:** the kind of thing (API, data, font, sound, model, library) and where it is used.
- **Terms:** a short quote (under 15 words) and a link.
- **Change:** what a paid version would need. The options are *pay* (buy a plan), *ask* (get written permission), *keep free* (leave the feature in a free tier), *switch off* (off in paid versions), *replace*, or *nothing*.
- **Sure?:** **read** = terms page read on the date given; **inferred** = from the licence name, the repo's own notes, or general knowledge; **not checked**.

"Commercial" in most of these terms includes subscriptions, paid upgrades, freemium and ads, and not only selling the content itself. A paid school subscription counts.

---

## Blockers and costs at a glance

| Item | Apps | Problem for a paid version | Change |
|---|---|---|---|
| Bible Brain / FCBH | Desk (planned) | Content must reach users free; films not for commercial use | keep free, or ask |
| ESV API (Crossway) | Desk, Lectern, Atlas | Non-commercial only; a licence goes to organisations, not individuals | ask (formal licence) or keep free |
| API.Bible (NIV etc.) | Desk, Lectern | Starter bans paid subscriptions; Pro is paid per Bible | pay |
| bible-api.com (KJV, WEB) | Desk, Lectern, Atlas | No commercial grant, hobby service | replace (self-host public-domain KJV/WEB text) |
| Open-Meteo | Desk, Atlas, PC Build Lab | Free API is non-commercial only | pay (subscription) |
| CARTO basemaps | Atlas | Commercial = offered for a fee; key needed; Commercial plan US$500/month | pay or replace |
| RainViewer | Atlas | Personal and educational use only | ask, switch off, or replace |
| Esri World Imagery / Boundaries | Atlas | Not resolved; Esri usually wants an ArcGIS account for commercial use | not checked, likely pay or replace |
| OpenStreetMap tiles | Atlas | Best effort; access may be withdrawn for commercial services | replace (commercial tile host) |
| Georgia standards (CC BY-NC-SA) | Learning | NonCommercial licence | switch off, or ask |
| NGSS, CPALMS, Virginia, NAD and no-licence state sets | Learning | Free for schools; commercial use needs permission | ask (each publisher) |
| BibleProject video, Jesus Film | Desk (planned) | No fee or "indirect monetary benefit" | keep free, or ask |
| Ellen G. White (EGW Writings) | Desk | All rights reserved; links only | keep as links; ask before any more |
| Railway Hobby plan | ID, Desk, Boards, Help Desk, Learning, Atlas, Lectern, Times Tables, Oust, PC Build Lab | Hobby is for "personal projects" | pay (Pro, US$20/month per workspace + usage) |
| Resend | ID | Free tier is 100 emails/day | pay (US$20/month) once volume grows |
| Pixel Football 26 real player names | apps.signify.one | Right of publicity in a sold game | replace with made-up names |

---

## Bible and faith content

### Bible Brain / Faith Comes By Hearing (Bible.is audio, Gospel Films)
- [ ] **What:** API (audio Bibles + films). Desk Bible widget, planned. Key applied for, not received (2026-12-04).
- **Terms:** "You enable your End Users to access DBP Content completely free of charge" and "The API is provided without charge" (no fees either way). Films: "ministry and religious and charitable purposes, and not for commercial use"; no appeals for money; US online use limited to clips of 10 minutes or less. Commercial use: contact support@digitalbibleplatform.com. <https://www.faithcomesbyhearing.com/bible-brain/license> (last modified 2021-04-15). Content terms page (<https://www.faithcomesbyhearing.com/bible-brain/terms-conditions>) not read.
- **Change:** keep the Bible tool and its audio/films in a free tier, or get written permission from FCBH.
- **Sure?:** read 2026-12-04.

### ESV API (Crossway)
- [ ] **What:** API (ESV text; ESV audio planned). Desk Bible widget (default translation), Lectern, Atlas (only with Atlas's own key, not set).
- **Terms:** "You must use the text for non-commercial purposes", and the website must be non-commercial; access must not be charged for. Beyond the guidelines needs a formal licence, and Crossway licenses "to organizations, not to individuals or solo developers". Also: the ESV may not be processed by AI systems. <https://api.esv.org/>, <https://www.crossway.org/permissions/>; licence form <https://crosswaygnp.formstack.com/forms/esv_digital_licensing_proposal>.
- **Change:** keep ESV in a free tier, or apply for a formal licence (as an organisation, e.g. the school or a Signify company). Never feed ESV text to an AI feature.
- **Sure?:** read 2026-12-04.

### API.Bible (American Bible Society): NIV and other licensed Bibles; BSB audio
- [ ] **What:** API. Desk Bible widget (NIV etc.), Lectern. Atlas deliberately does not use it (one free application per person).
- **Terms:** Starter is free and "Noncommercial use"; its agreement says "I will have no ads, revenue, paid-subscriptions, or in-app purchases". Commercial is "as part of a product or service that is monetized" and needs a Pro Commercial plan, licensed per Bible; prices shown were $25/month and $50/month, unclear which applies; prepaid, non-refundable. Starter also requires a visible link to api.bible and FUMS usage reporting. <https://api.bible/terms-and-conditions>, <https://api.bible/>
- **Change:** pay for the commercial plan, one licence per copyrighted Bible (NIV is Biblica's). Ask support@api.bible for a real quote.
- **Free version:** the api.bible citation and FUMS reporting were missing from the Desk; added in 159a3c4 (2026-12-04).
- **Sure?:** read 2026-12-04 (price table unclear).

### bible-api.com (KJV, WEB)
- [ ] **What:** API, keyless. Desk Bible widget, Lectern, Atlas (WEB default, KJV).
- **Terms:** "This service is free for anyone to use"; rate limited to 15 requests per 30 seconds per IP; no availability guarantee; nothing on commercial use. <https://bible-api.com/>
- **Change:** replace. KJV and WEB are public domain, so serve them from our own copy (e.g. eBible.org files). Nothing to pay.
- **Sure?:** read 2026-12-04.

### Bible audio and video (ESV and WEB audio and BibleProject videos built in 159a3c4 and on for students in c787d5a; the rest researched only)
- [ ] **ESV audio** (`api.esv.org/v3/passage/audio`): same ESV conditions as above. Sure?: inferred from the ESV terms (the audio page has none of its own).
- [ ] **BSB audio**: public domain per Berean (<https://berean.bible/terms.htm>). Through API.Bible it carries API.Bible's terms; self-hosted it costs nothing. Sure?: read by bible-av-research 2026-12-04.
- [ ] **WEB audio (eBible.org)**: public domain, "free to download, copy, mirror". <https://ebible.org/webaudio/>. Change: nothing. Sure?: read by bible-av-research.
- [ ] **BibleProject videos** (YouTube embed): embedding allowed with credit, but no fee or indirect monetary benefit. <https://bibleproject.com/terms/>. Change: keep free, or ask. Sure?: read by bible-av-research 2026-12-04 (through a summarising fetch).
- [ ] **Jesus Film Project**: non-commercial "informational, educational or ministry purposes"; no fee. <https://www.jesusfilm.org/terms/>. Change: keep free, or ask. Sure?: read by bible-av-research.
- [ ] **YouVersion Platform** (videos, NIV text): terms not read. Sure?: not checked.
- [ ] **LUMO**: no published licence. Change: ask. Sure?: read by bible-av-research.

Full notes: `side-session-notes/.../bible-audio-video.md` (bible-av-research, 2026-12-04).

### Ellen G. White books (Desk "Companion books" tool, 6d983d5, teacher-only for now)
- [ ] **What:** links (chapter lists and the books' own "based on" references, no text) to egwwritings.org, where the White Estate's audio plays. A per-school on/off switch (its own tool, off for students).
- **Terms:** all rights reserved; no republishing or derivative works; brief quotation is fair use. Nothing grants embedding or streaming the audio. <https://whiteestate.org/legal-notice/>, <https://whiteestate.org/eula/>. The books are public domain, but the EGW Writings digital edition is not.
- **Change:** links only are fine either way. Showing text or audio in the card would need the EGW Writings API (school-registered OAuth app, terms not read) or written permission from the White Estate. Ask before charging even for the links-only version, since the chapter tables were read from their site.
- **Sure?:** read by bible-av-research and egw-books 2026-12-04; EGW Writings API terms not checked (403 to fetches).

### Bunyan, Clarke, Chambers (being added as companion collections)
- [ ] **What:** public-domain authors (Bunyan d. 1688, Adam Clarke d. 1832, Oswald Chambers d. 1917). The books are public domain; check the **edition** used (a modern edit or a site's digital edition can be copyrighted, like EGW Writings).
- **Change:** nothing, if the text comes from a public-domain edition. Note the source here when added.
- **Sure?:** inferred.

### Blue Letter Bible links
- [ ] Desk and Atlas link out to blueletterbible.org. Links only. Change: nothing. Sure?: inferred.

### Berean Standard Bible translation tables (Desk word study + word search, added 2026-12-12)
- [ ] **What:** data. `bereanbible.com/bsb_tables.tsv` (original words, Strong's numbers, BSB English), cut by `apps/desk/tools/build-words.js` into `apps/desk/server/bible-words/`.
- **Terms:** "officially dedicated to the public domain as of April 30, 2023"; the 2026-12-01 clarification covers every download, translation tables included. Attribution appreciated, not required. <https://berean.bible/terms.htm>
- **Change:** nothing.
- **Sure?:** read 2026-12-12.

### STEPBible brief lexicons TBESH/TBESG (Desk word study + word search, added 2026-12-12)
- [ ] **What:** data. Tyndale House / STEPBible.org Hebrew and Greek brief lexicons, shortened into `apps/desk/server/bible-words/lexicon.txt`.
- **Terms:** CC BY 4.0: "Attribute the data to Tyndale House and STEPBible.org", with a link to STEPBible.github.io/STEPBible-Data; changes should be noted. <https://github.com/STEPBible/STEPBible-Data>
- **Change:** nothing (commercial use allowed); keep the credit and link shown under word study and search.
- **Sure?:** read 2026-12-12. (OpenScriptures' Strong's JSON was not used: it is CC BY-SA.)

### OpenBible.info cross references (Desk Bible card, added 2026-12-12)
- [ ] **What:** the verse cross references behind the small dots in the Desk's Bible card: OpenBible.info's list (`a.openbible.info/data/cross-references.zip`), cut to the 4 strongest per verse by `apps/desk/tools/build-xrefs.js` into `apps/desk/server/bible-xrefs.txt`. References only, no Bible text.
- **Terms:** Creative Commons Attribution ("all content is licensed under a Creative Commons Attribution License", openbible.info footer, read 2026-12-12). Commercial use is allowed; the credit must stay. The card shows "Cross references: OpenBible.info, CC BY" with a link in the open list and under the passage.
- **Change:** nothing, as long as the credit stays.
- **Sure?:** read the site's licence line 2026-12-12; the version of CC BY is not named.
- The **parallel passages** at section headings (`apps/desk/public/js/bible-parallels.js`) are a table made for the desk from common knowledge of which passages run side by side; no outside data. Change: nothing.

### Easton's Bible Dictionary (Desk Bible card, added 2026-12-12)
- [x] **What:** the dictionary entries behind the marked names in the Desk's Bible card and its Dictionary search: M. G. Easton, *Illustrated Bible Dictionary*, 3rd ed. (Thomas Nelson, 1897), from CrossWire's SWORD module "Easton" 2.0.1 (`crosswire.org/ftpmirror/pub/sword/packages/rawzip/Easton.zip`, text from CCEL), built by `apps/desk/tools/build-dictionary.js` into `apps/desk/server/bible-dict.json`.
- **Terms:** public domain: published 1897, author died 1894. The module's own licence line is `DistributionLicense=Public Domain` with "Public Domain -- Copy Freely" (read 2026-12-12); the build tool refuses to run if that line changes. CCEL's own XML edition was not used (its file carries a CCEL copyright notice on the markup).
- **Change:** nothing. The card notes the entries are from 1897 and partly dated.
- **Sure?:** yes for the text. Smith's Bible Dictionary (CrossWire "Smith", also public domain) was looked at and not used.

---

## Classroom Atlas (maps.signify.one; own repo `classroom-atlas`)

### Map tiles
- [ ] **CARTO basemaps** (`basemaps.cartocdn.com/light_nolabels`, `js/globe.js`). **Terms:** commercial means offered for a fee; "An API key is required to use CARTO basemaps"; keyless requests get a watermark; free commercial use capped at 1M tiles/month; Commercial plan US$500/month; no server proxying or caching; credit OSM and CARTO. <https://carto.com/legal/basemap-terms/>. **Change:** pay or replace (e.g. self-hosted Protomaps/OpenFreeMap tiles). **Free version, checked 2026-12-04:** a keyless request now gets an "API KEY REQUIRED" tile. Live Atlas has `CARTO_KEY` set (served by `/js/config.js`), and its flat Streets and Minimal maps draw properly with it. The globe view's Minimal style (`js/globe.js`) left the key off and showed the watermark; fixed in Atlas 4b44c8a (v83, live 2026-12-04). **Sure?:** read 2026-12-04; tiles tested.
- [ ] **Esri World Imagery and World Boundaries and Places** (`server.arcgisonline.com`). **Terms:** not resolved (Esri's terms are PDFs that could not be read). Esri normally requires an ArcGIS account for commercial use of its basemaps. <https://www.esri.com/en-us/legal/terms/product-specific-scope-of-use>. **Change:** probably pay (ArcGIS Location Platform) or replace (NASA GIBS imagery is public domain). **Sure?:** not checked.
- [ ] **OpenStreetMap standard tiles** (`tile.openstreetmap.org`). **Terms:** for commercial services "access may be withdrawn at any point"; no SLA; no offline use; attribution. <https://operations.osmfoundation.org/policies/tiles/>. **Change:** replace with a commercial or self-hosted tile host. OSM *data* (ODbL) is fine commercially with attribution. **Sure?:** read 2026-12-04.
- [ ] **NASA GIBS** (Blue Marble relief, MODIS land cover and NDVI). US government, public domain. Change: nothing (credit). Sure?: inferred.

### Live data
- [ ] **Open-Meteo** (temperature layer). See Desk weather below.
- [ ] **RainViewer** radar (`api.rainviewer.com`). **Terms:** "This API is available for personal and educational use only"; commercial terms "arranged case-by-case"; no paid tier. <https://www.rainviewer.com/api.html>. **Change:** ask, switch off in paid versions, or replace. **Sure?:** read 2026-12-04.
- [ ] **USGS earthquakes**, **NASA EONET**: US government, public domain. Change: nothing. Sure?: inferred.

### Data sets (snapshots in `layers/`, built by `tools/build-layers.js`)
- [ ] **World Bank WDI**: CC BY 4.0, commercial use allowed with credit. Change: nothing. Sure?: inferred.
- [ ] **Natural Earth** outlines: public domain. Change: nothing. Sure?: inferred.
- [ ] **Our World in Data** (happiness): CC BY 4.0 for OWID's own charts; the underlying World Happiness Report/Gallup data may have its own terms. Change: check Gallup/WHR terms. Sure?: not checked.
- [ ] **Pew Research Center** (religion layers). **Terms:** commercial use allowed with attribution and no implied endorsement, but not "reproduced in principal part"; survey datasets only as excerpts. <https://www.pewresearch.org/about/terms-and-conditions/>. **Change:** nothing, as long as only a few figures are shown with credit. **Sure?:** read 2026-12-04.
- [ ] **USDA ERS county data**, **NOAA volcanoes**, **US Census (us-atlas)**: US government, public domain. Change: nothing. Sure?: inferred.
- [ ] **Election results** (tonmcg/US_County_Level_Election_Results_08-24): MIT, compiled from news outlets' counts. Change: nothing likely. Sure?: inferred (the outlets' own terms not checked).
- [ ] **All The Places** store locations: CC0 per the project. Brand names are only facts here. Change: nothing. Sure?: inferred.
- [ ] **Wikidata** (sports teams): CC0. Change: nothing. Sure?: inferred.
- [ ] **Wikipedia** text and lists (tours, stadiums, place descriptions) and **Wikimedia Commons** images: CC BY-SA (images vary per file). Commercial use allowed with attribution and share-alike. Change: keep the credits; check each image's licence. Sure?: inferred.
- [ ] **CIESIN GPW v4** (population grid): CC BY 4.0. Sure?: inferred.
- [ ] **Köppen–Geiger** (Rubel & Kottek 2010): licence not checked.
- [ ] **OurAirports**: public domain. Sure?: inferred.
- [ ] **McBroken**, county election results (waiting): McBroken has no licence; ask before adding.

### Libraries
- [ ] Leaflet (BSD-2), MapLibre GL (BSD-3), via unpkg/jsDelivr: commercial fine. Change: nothing (consider vendoring, not a licence issue). Sure?: inferred.

---

## Teacher's Desk (desk.signify.one; `apps/desk`)
- [ ] **Open-Meteo** weather (`server/weather.js`; also Atlas and PC Build Lab). **Terms:** "You may only use the free API services for non-commercial purposes"; subscriptions or ads count as commercial; "A subscription grants a commercial use licence and an API key". <https://open-meteo.com/en/terms>, <https://open-meteo.com/en/pricing> (price not shown in the text read). **Change:** pay (API Standard) or replace with a US-government source (NWS api.weather.gov is public domain, US only). **Sure?:** read 2026-12-04.
- [ ] **Zippopotam.us** postcode lookup. Terms page empty to fetches. Change: check, or replace with Census/GeoNames data. Sure?: not checked.
- [ ] **YouTube** (no-cookie embed, oEmbed title proxy), **Google Calendar/Slides/Docs embeds**, **Spotify, Apple Music, SoundCloud** embeds: platform embed terms; commercial embedding normally allowed, no fee. For a child-directed paid product, check YouTube's "made for kids" rules. Change: nothing likely. Sure?: not checked.
- [ ] **Bible widget**: see Bible section (ESV, API.Bible, bible-api.com, planned audio/video).
- [ ] **HEIC picture conversion** (`vendor/heic/heic-to`, built on libheif/libde265, LGPL). LGPL is fine commercially if kept as a separate replaceable file. HEVC decoding is patent-encumbered; selling software that decodes HEVC can owe patent royalties. Change: check, or let the browser/OS decode. Sure?: inferred.
- [ ] pdf.js (Apache-2.0), pdf-lib (MIT), qrcode (MIT; "QR Code" is a Denso Wave trademark, credit kept): fine. Sure?: inferred.

## Signify Learning (learn.signify.one; `apps/learning`)
- [ ] **pdf.js** (`pdfjs-dist` 4.10.38, Mozilla; draws handed-in PDFs so teachers can comment on a page; brings `@napi-rs/canvas`, MIT, unused in the browser): Apache-2.0, "worldwide, non-exclusive, no-charge, royalty-free" <https://www.apache.org/licenses/LICENSE-2.0>. Change: nothing; keep the licence notice. Sure?: read 2026-12-18 (the LICENSE file in the package).
- [ ] **Standards library** (`scripts/standards-seeds.mjs`; every source and licence is also in `signify-learning/PLAN.md`, "Standards"). Sets marked `distribution: "school"` already need a school to accept the publisher's terms.
  - **Common Core (CCSS)**: public licence, royalty-free with attribution. <https://www.thecorestandards.org/public-license/>. Change: nothing. Sure?: inferred from the stored licence text.
  - **NGSS**: free for "states, districts, schools, teachers and non-profit education entities"; commercial use needs permission. <https://www.nextgenscience.org/trademark-and-copyright-guidelines>. Change: ask (Achieve / National Academies Press). Sure?: inferred from the stored licence text.
  - **Georgia** (CASE): CC BY-NC-SA. Change: switch off in paid versions, or ask GaDOE. Sure?: inferred from the stored licence text.
  - **Florida CPALMS**: © Florida State University. Change: ask. Sure?: inferred.
  - **Virginia**: reproduction for Virginia public school classrooms only. Change: ask. Sure?: inferred.
  - **NAD Office of Education** (18 sets): "may not be used without permission". Change: ask the NAD (written permission even for the free version is worth having). Sure?: inferred.
  - **Other state sets with no licence stated**: change: ask each agency. Sure?: inferred.
  - **Common Standards Project API**: licence not checked.
- [ ] **YouTube, Vimeo, Google Drive/Docs embeds** in materials: as Desk. Sure?: not checked.
- [ ] **Schoology LTI 1.3** (platform and tool modes): free to integrate as a school's own tool. Selling to many schools may mean joining Schoology's partner programme. Sure?: not checked.
- [ ] **Safe Exam Browser** (locked browser on Windows, Mac and iPad, 2026-12-16): free, open-source app by ETH Zurich that students install themselves; Learning only makes its settings files and ships none of its code. Change: check the licence and name/logo rules before advertising it. Sure?: terms not checked.
- [ ] **Google Chrome Verified Access API** (locked browser on Chromebooks, 2026-12-16; off until set up). Needs the school's managed Chromebooks and a Google Cloud service account. Change: check its terms, quota and any price. Sure?: not checked.

## Signify ID (id.signify.one; `apps/id`)
- [ ] **Google OAuth sign-in**: no fee. User data may not be sold ("All other transfers, uses, or sales of user data are prohibited"). Restricted scopes need a yearly paid security assessment (not used now). <https://developers.google.com/terms/api-services-user-data-policy>. Change: keep scopes non-restricted; finish Google's app verification and brand check before selling. Sure?: read 2026-12-04.
- [ ] **Resend** email (notify subdomain). **Terms:** free plan 3,000/month, "limited to 100 emails per day"; Pro US$20/month for 50,000. <https://resend.com/pricing>. No commercial ban found on the pricing page (ToS not read). Change: pay once volume grows. Sure?: read 2026-12-04 (pricing only).

## Signify Boards (draw.signify.one; `apps/boards`)
- [ ] **Google Classroom API** (sharing to Classroom): sensitive scopes, no fee; same Google user-data policy. Change: nothing beyond verification. Sure?: inferred.
- [ ] fabric.js (MIT), pdf.js (Apache-2.0), MathJax (Apache-2.0): fine. Sure?: inferred.

## Signify Help Desk (help.signify.one; `apps/helpdesk`)
- [ ] **Twilio SMS** (`src/lib/sms.ts`): pay per message already; commercial fine. US A2P 10DLC registration needed for business texting. Change: pay; register. Sure?: inferred.
- [ ] web-push (MPL-2.0), imapflow/mailsplit (MIT or EUPL), nodemailer (MIT): fine. Sure?: inferred.

## Lectern Bible app (bible.signify.one; `bible-app`)
- [ ] ESV, API.Bible, bible-api.com: see Bible section. Note API.Bible allows one free application per person, and that is the Desk; Lectern on the same key is worth checking. Sure?: inferred from Atlas's notes.
- [ ] Google Fonts (CDN): OFL, fine commercially. Loading them from Google sends pupils' IPs to Google; self-host for a paid product's privacy promises. Sure?: inferred.

## apps.signify.one activities and games
- [ ] **PC Build Lab**: Wikimedia Commons photos (CC BY, CC BY-SA 2.5–4.0) and Freesound sounds (CC0, CC BY 3.0/4.0), all credited in `CREDITS` in `public/app.js`; no NC licences. Weather Sky uses **Open-Meteo** (see Desk). Tunes are original. Change: keep credits; pay or replace Open-Meteo. Sure?: inferred from the credits list.
- [ ] **Motor Run**: Poly Haven textures/models (CC0) and Sketchfab cars by Daniel Zhabotinsky and Comrade1280 (CC BY 4.0, made-up car names), credits in `public/assets/CREDITS.md`. CC BY allows commercial use with credit. Change: keep credits visible in the game. Online races use the `arrowfall-rooms` Worker and a D1 leaderboard (Cloudflare usage). Sure?: inferred.
- [ ] **Oust!**: Kenney Casino Audio, CC0. Change: nothing. Sure?: inferred.
- [ ] **Darkroom**: practice raws from raw.pixls.us (CC0, `public/samples/CREDITS.md`), LibRaw WebAssembly (LGPL-2.1 or CDDL). Change: nothing. Sure?: inferred.
- [ ] **Pixel Football 26**: real legends' names (clubs and branding made up). Fine as a free class game; in a sold game, real names raise right-of-publicity claims. Change: replace with made-up names in any paid version. Sure?: inferred.
- [ ] **Student-designed games** (Arrowfall, Retro Gridiron, Pixel Football, Wheelie Hustle, Motor Run): built from students' prompts and ideas. Before selling one, get the student's (and parent's) permission and settle credit. Sure?: inferred.
- [ ] **Times Tables, Cell Build Lab, Red Panda Run, Photo Composition, Mock Ballot**: Google Fonts only (OFL). Change: nothing (self-host fonts for privacy). Sure?: inferred.

## Fonts (every app)
- [ ] Bricolage Grotesque, IBM Plex Sans and Mono, OpenDyslexic, Liberation Sans (pdf.js): SIL OFL 1.1, commercial use allowed. Change: nothing. Sure?: inferred.

## npm dependencies
- [ ] Scanned 2026-12-04 (`node_modules` of every `apps/*`): all MIT/ISC/BSD/Apache except sharp's libvips (LGPL, dynamic: fine), lightningcss and web-push (MPL-2.0: fine), caniuse-lite (CC BY 4.0, build-time). No copyleft that would force publishing Signify's source. Sure?: read (package.json licence fields).

---

## Hosting and running costs
- [ ] **Railway** (every server app). **Terms:** "Hobby is for indie hackers and developers to build and deploy personal projects"; Pro "for professional developers and their teams shipping to production". No explicit ban found. Hobby US$5/month, Pro US$20/month per workspace (plus usage). <https://docs.railway.com/reference/pricing/plans>. **Change:** move to Pro for anything sold; turn app sleeping off for paying schools; budget usage. **Sure?:** read 2026-12-04.
- [ ] **Cloudflare** (Pages for apps.signify.one, Workers for arrowfall-rooms, D1, R2 backups). R2: 10 GB-month free, then US$0.015/GB-month, egress free. <https://developers.cloudflare.com/r2/pricing/>. No commercial ban seen on the free plans; Workers Paid price not read. **Change:** pay by usage. **Sure?:** read (R2) 2026-12-04; Workers not checked.
- [ ] **Domains and DNS** (signify.one at InMotion/Cloudflare): no change.

---

## Product-level changes a paid version needs
- [ ] **A business to sell from**: who sells (a company, not a person: Crossway licenses organisations only), tax and sales tax, insurance.
- [ ] **Employer and IP**: check the teaching contract for who owns software made while employed (and any conflict of interest selling to one's own school).
- [ ] **Payments and billing**: Stripe or invoices/purchase orders (schools mostly pay by PO), per-school or per-seat plans, receipts, refunds.
- [ ] **Per-school accounts**: Signify ID already has tenants; add billing per tenant, seat counts, plan limits, and turning features on or off per plan (Bible/ESV, Georgia/NGSS standards, RainViewer, EGW).
- [ ] **A free tier**: Bible Brain, BibleProject, Jesus Film and the ESV API all require free access. The simplest path: keep Bible and faith content in a free tier forever and charge only for the rest.
- [ ] **Terms of service and privacy policy**: ID has a privacy policy; each paid product needs terms, an SLA and data-processing terms.
- [ ] **Student privacy**: FERPA (act as a "school official" under a contract), COPPA (school consent for under-13s, no ads or profiling), state laws (e.g. California SOPIPA: no selling data, no targeted ads), and signed Data Privacy Agreements (Student Data Privacy Consortium templates). Data retention and deletion already exist (audit logs, 2-year ticket expiry).
- [ ] **Accessibility**: WCAG 2.1 AA and a VPAT, often asked for by districts.
- [ ] **Security**: backups (R2, live), restore tests, incident response; a security questionnaire answer pack.
- [ ] **Support**: a support address and response times.
