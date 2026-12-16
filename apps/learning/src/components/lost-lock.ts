/**
 * A save refused because the locked browser's pass is gone (lockdown-pass.js):
 * the server says "lockdown", or, with neither pass nor sign-in left there,
 * the request isn't this student's any more. Only inside the locked browser
 * does the second one mean that; its top bar marks the page (TopBar.tsx).
 */
export function lostLock(res: Response, out?: { error?: string }): boolean {
  if (out?.error === "lockdown") return true;
  return [401, 403, 404].includes(res.status) && !!document.querySelector("[data-lockdown]");
}
