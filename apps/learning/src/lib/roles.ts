/**
 * Signify ID roles (the `role` claim) that run a school in Learning: grading
 * periods, scales, LTI, moderating whole-school updates, answering share
 * requests. ID's built-in school admin is `local_admin` (Desmond, 2026-11-17:
 * count it); `admin` is kept for the dev person and older tokens;
 * `super_admin` is a platform admin.
 */
export const SCHOOL_ADMIN_ROLES = new Set(["local_admin", "admin", "super_admin"]);

/**
 * "Manage grading policy", the permission Learning declares to Signify ID
 * (server.js PERMISSIONS): a registrar or vice principal may set the school's
 * grading policy and its standards (`/school/standards`, Desmond 2026-12-18)
 * without being a school admin. Only those: nothing else in Learning may ask for it (closing periods, finals, every other
 * school setting stay with `isSchoolAdminRole`).
 */
export const GRADING_POLICY_PERMISSION = "learning:manage_grading_policy";
/** Never a student or parent, whatever a school puts in their role. */
const NEVER_POLICY = new Set(["student", "guardian"]);

/** School admins always; anyone else only with the permission for the whole school (ID's scopes: own, class, tenant, global). */
export function managesGradingPolicy(who: { role: string | null | undefined; perms?: Record<string, string> }): boolean {
  if (isSchoolAdminRole(who.role)) return true;
  if (!who.role || NEVER_POLICY.has(who.role)) return false;
  const scope = who.perms?.[GRADING_POLICY_PERMISSION];
  return scope === "tenant" || scope === "global";
}

export function isSchoolAdminRole(role: string | null | undefined): boolean {
  return !!role && SCHOOL_ADMIN_ROLES.has(role);
}
