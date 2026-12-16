// Learning's exam page sends a challenge it got from Google; the Chromebook
// signs it; the answer goes back to the page. Nothing is stored or read.
const PAGE = "https://learn.signify.one";

chrome.runtime.onMessageExternal.addListener((message, sender, reply) => {
  if (sender.origin !== PAGE || typeof message?.challenge !== "string" || message.challenge.length > 20000) {
    reply({ error: "refused" });
    return;
  }
  (async () => {
    const challenge = Uint8Array.from(atob(message.challenge), (c) => c.charCodeAt(0)).buffer;
    const signed = await chrome.enterprise.platformKeys.challengeKey({ scope: "USER", challenge });
    let text = "";
    for (const b of new Uint8Array(signed)) text += String.fromCharCode(b);
    reply({ response: btoa(text) });
  })().catch((e) => reply({ error: String(e?.message || e) }));
  return true; // the reply comes later
});
