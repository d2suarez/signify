# Exam check extension, and setting up Chromebooks

Windows, Mac and iPad need none of this: students install Safe Exam Browser
(free, safeexambrowser.org) and open the assignment from Learning.

A Chromebook has no Safe Exam Browser. It runs Learning as a **kiosk app**
from the sign-in screen, and this extension lets Google confirm that it
really is a kiosk. Until every step below is done, Chromebooks are kept out of
locked-browser assignments (a teacher can let one student in without it).
Only Chromebooks enrolled in the school's Google Admin can do this; personal
ones can't.

Not yet tried on a real Chromebook. Google's admin screens change: where a
name below doesn't match, go by Google's own page
(support.google.com/chrome/a/answer/7156268 and
developers.google.com/chrome/verified-access).

1. **Extension.** Zip `manifest.json` and `background.js`, and upload it to the
   Chrome Web Store as a private item for the school's domain. Note its id (32
   letters).
2. **Google Cloud.** In a project, turn on the *Chrome Verified Access API*,
   make a service account, and make a JSON key for it.
3. **Google Admin, Devices → Chrome → Apps & extensions → Kiosks.** Add
   `https://learn.signify.one/lockdown` by URL. In that app's settings add this
   extension by its id, and under its certificate management turn on *Allow
   enterprise challenge*.
4. **Google Admin, device settings, Verified Access.** Give the service
   account's email access.
5. **Railway, Learning's variables.** `LOCKDOWN_EXTENSION_ID` = the id,
   `LOCKDOWN_GOOGLE_KEY` = the whole JSON key. The teacher's card stops saying
   Chromebooks aren't set up.

The extension answers only `https://learn.signify.one`, stores nothing, and
does one thing: it has the Chromebook sign a challenge that Learning got from
Google a moment before (`src/lib/verified-access.ts`).
