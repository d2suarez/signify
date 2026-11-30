import "server-only";
import { cache } from "react";
import { readMe, token, type Me } from "./auth";
import { isSchoolAdmin } from "./access";
import { contactsFor, NO_CONTACTS, type MessageContacts } from "./roster";
import { unreadCount, type Viewer } from "./messages";

/** The office team without asking Signify ID (the top bar's count): school admins and Support staff, as ID decides it. */
export function officeTeamRole(me: Me): boolean {
  return isSchoolAdmin(me) || me.role === "staff";
}

export type MessagesMe = { me: Me; v: Viewer; contacts: MessageContacts; ok: boolean; admin: boolean; officeTeam: boolean };

/** The signed-in person, as Messages needs them: live contacts from Signify ID (a minute's cache) once per request. */
export const messagesMe = cache(async (): Promise<MessagesMe | null> => {
  const me = await readMe();
  if (!me) return null;
  const { ok, contacts } = await contactsFor({ id: me.id, role: me.role, dev: me.dev }, await token());
  const admin = isSchoolAdmin(me) || (ok && contacts.admin);
  return {
    me, v: { tenantId: me.tenantId, userId: me.id, name: me.name },
    contacts: ok ? contacts : NO_CONTACTS, ok, admin,
    officeTeam: ok ? contacts.office_team || isSchoolAdmin(me) : officeTeamRole(me),
  };
});

/** The Messages tab's count. A database hiccup shows no count rather than breaking every page. */
export const myUnread = cache(async (): Promise<number> => {
  const me = await readMe();
  if (!me) return 0;
  try { return await unreadCount({ tenantId: me.tenantId, userId: me.id, name: me.name }, officeTeamRole(me)); } catch { return 0; }
});
