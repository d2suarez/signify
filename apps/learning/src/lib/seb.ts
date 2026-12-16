import crypto from "node:crypto";

/**
 * Safe Exam Browser (Windows, macOS, iPadOS): the settings file Learning
 * makes for one launch, and the Config Key that shows SEB is running with
 * exactly those settings. Pure. The rules are SEB's own
 * (safeexambrowser.org/developer/seb-config-key.html): the settings as
 * sorted JSON without spaces or escapes, SHA-256; the page then shows
 * SHA-256(page address + that key). The arithmetic gave the published keys
 * for both reference files of Moodle's SEB plugin (2026-12-16).
 *
 * The key is no secret from someone who can read the settings file: it
 * keeps honest browsers honest, and the room still needs a teacher.
 */

type Value = string | number | boolean | Value[] | { [k: string]: Value };
export type SebSettings = { [k: string]: Value };

const sha = (s: string) => crypto.createHash("sha256").update(s, "utf8").digest("hex");
const order = new Intl.Collator("en");

/** Only settings SEB or Moodle's plugin documents: an unknown one could be left out of SEB's own sum, and the keys would never match. */
export function sebSettings(input: { startUrl: string; quitUrl: string; quitCode: string; files: boolean }): SebSettings {
  const host = new URL(input.startUrl).host;
  const allow = (expression: string) => ({ active: true, regex: false, expression, action: 1 });
  return {
    sebConfigPurpose: 0, // start an exam, don't change the app's own settings
    startURL: input.startUrl,
    sendBrowserExamKey: true,
    browserWindowWebView: 3, // the modern engine, which has the JavaScript API
    // Leaving: the "finished" link, or staff type the code. An iPad locks itself only when there is a code.
    quitURL: input.quitUrl,
    quitURLConfirm: false,
    allowQuit: true,
    hashedQuitPassword: sha(input.quitCode),
    // Only Learning's own address opens.
    URLFilterEnable: true,
    URLFilterEnableContentFilter: false,
    URLFilterRules: [allow(host), allow(`${host}/*`)],
    newBrowserWindowByLinkBlockForeign: true,
    newBrowserWindowByScriptBlockForeign: true,
    allowSwitchToApplications: false,
    allowPreferencesWindow: false,
    allowVirtualMachine: false,
    allowScreenSharing: false,
    allowAirPlay: false,
    allowSiri: false,
    allowDictionaryLookup: false,
    enablePrintScreen: false,
    enablePrivateClipboard: true,
    allowDownUploads: input.files,
    examSessionClearCookiesOnStart: true,
    browserWindowAllowReload: true,
    showTaskBar: true,
    showReloadButton: true,
    showTime: true,
  };
}

/** SEB's own JSON: keys sorted at every level, nothing escaped, empty dictionaries left out. */
export function sebJson(v: Value): string {
  if (Array.isArray(v)) return `[${v.map(sebJson).join(",")}]`;
  if (v && typeof v === "object") {
    const empty = (x: Value) => typeof x === "object" && !Array.isArray(x) && !Object.keys(x).length;
    const keys = Object.keys(v).filter((k) => !empty(v[k])).sort(order.compare);
    return `{${keys.map((k) => `"${k}":${sebJson(v[k])}`).join(",")}}`;
  }
  return typeof v === "string" ? `"${v}"` : String(v);
}

export function configKey(settings: SebSettings): string {
  const { originatorVersion: _o, ...rest } = settings;
  return sha(sebJson(rest));
}

/** What SEB shows the page at `url` (without any #part) when it runs these settings. */
export function keyForUrl(url: string, key: string): string {
  return sha(url.split("#")[0] + key);
}

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function plist(v: Value): string {
  if (Array.isArray(v)) return `<array>${v.map(plist).join("")}</array>`;
  if (typeof v === "boolean") return v ? "<true/>" : "<false/>";
  if (typeof v === "number") return `<integer>${v}</integer>`;
  if (typeof v === "string") return `<string>${xml(v)}</string>`;
  return `<dict>${Object.entries(v).map(([k, x]) => `<key>${xml(k)}</key>${plist(x)}`).join("")}</dict>`;
}

/** The .seb file: an unencrypted settings list. */
export function sebFile(settings: SebSettings): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">${plist(settings)}</plist>\n`;
}
