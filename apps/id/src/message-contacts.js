// ===================================================================
// Signify ID — who may this person message? (Signify Learning's Messages)
//
// The school's messaging rules, decided here from the live roster so an app
// never keeps its own copy of who teaches whom:
//   - a student: only the teachers (and aides, and a covering substitute) of
//     their own classes. Never another student, a parent or the office.
//   - a parent: the teachers of their verified children's classes, and the
//     school office.
//   - staff (any role but student or parent): the students in the classes
//     they teach, those students' verified parents, the school's staff, and
//     the office.
//   - a school admin: as staff, plus every verified parent at the school (the
//     office answers parents).
// Names only (no email addresses), only at the token's school, only about
// the person signed in. The office team (who answers the shared office
// inbox) = school admins and the built-in Support staff role.
// ===================================================================

const db = require('./db');
const rbac = require('./rbac');

const NOT_STAFF = new Set(['student', 'guardian']);
const TEACHES = ['teacher', 'aide'];

function group(rows, key, make, add) {
  const out = new Map();
  for (const r of rows) {
    const k = r[key];
    if (!out.has(k)) out.set(k, make(r));
    add(out.get(k), r);
  }
  return [...out.values()];
}

const pushClass = (list, r) => {
  if (!list.some((c) => c.id === r.class_id && (c.child_id || null) === (r.child_id || null))) {
    list.push({ id: r.class_id, name: r.class_name, ...(r.child_id ? { child_id: r.child_id } : {}) });
  }
};

/** The caller's role at the school, or null when they have no active membership there. */
async function roleOf(userId, tenantId) {
  if (!tenantId) return null;
  const row = await db.one(
    `SELECT r.key FROM memberships m JOIN roles r ON r.id = m.role_id
      WHERE m.user_id = $1 AND m.tenant_id = $2 AND m.status = 'active'`, [userId, tenantId]);
  return row ? row.key : null;
}

async function teachersOf(studentIds, tenantId) {
  if (!studentIds.length) return [];
  const rows = await db.many(
    `SELECT DISTINCT u.id, u.display_name, c.id AS class_id, c.name AS class_name, s.user_id AS child_id
       FROM class_access s
       JOIN classes c ON c.id = s.class_id AND c.archived = false AND c.tenant_id = $2
       JOIN class_access t ON t.class_id = s.class_id AND t.role = ANY($3::text[])
       JOIN users u ON u.id = t.user_id AND u.deleted_at IS NULL
      WHERE s.user_id = ANY($1::uuid[]) AND s.role = 'student'
      ORDER BY u.display_name, c.name`, [studentIds, tenantId, TEACHES]);
  return group(rows, 'id', (r) => ({ id: r.id, display_name: r.display_name, classes: [] }), (t, r) => pushClass(t.classes, r));
}

/**
 * Everyone the signed-in person may message at their school, grouped.
 * `c` is the API caller: { userId, tenantId, perms, isSuper }.
 */
async function contactsFor(c) {
  const empty = { kind: 'none', admin: false, office_team: false, office: false, teachers: [], students: [], parents: [], staff: [] };
  if (!c.tenantId) return empty;
  const role = await roleOf(c.userId, c.tenantId);
  if (!role) return empty;
  const admin = c.isSuper || role === 'local_admin' || rbac.allows(c.perms, 'core:manage_users', 'tenant');

  if (role === 'student') {
    return { ...empty, kind: 'student', teachers: (await teachersOf([c.userId], c.tenantId)).filter((t) => t.id !== c.userId) };
  }

  if (role === 'guardian') {
    const kids = await db.many(
      `SELECT g.student_id FROM guardian_links g
         JOIN memberships m ON m.user_id = g.student_id AND m.tenant_id = g.tenant_id AND m.status = 'active'
        WHERE g.guardian_id = $1 AND g.tenant_id = $2 AND g.verified_at IS NOT NULL`, [c.userId, c.tenantId]);
    return { ...empty, kind: 'parent', office: true, teachers: await teachersOf(kids.map((k) => k.student_id), c.tenantId) };
  }

  if (NOT_STAFF.has(role)) return empty;

  // Students in the classes this person teaches.
  const studentRows = await db.many(
    `SELECT DISTINCT u.id, u.display_name, c.id AS class_id, c.name AS class_name
       FROM class_access me
       JOIN classes c ON c.id = me.class_id AND c.archived = false AND c.tenant_id = $2
       JOIN class_access s ON s.class_id = me.class_id AND s.role = 'student'
       JOIN users u ON u.id = s.user_id AND u.deleted_at IS NULL
      WHERE me.user_id = $1 AND me.role = ANY($3::text[])
      ORDER BY u.display_name, c.name`, [c.userId, c.tenantId, TEACHES]);
  const students = group(studentRows, 'id', (r) => ({ id: r.id, display_name: r.display_name, classes: [] }), (s, r) => pushClass(s.classes, r));

  // Their verified parents (an admin: every verified parent at the school).
  const parentRows = await db.many(
    `SELECT u.id, u.display_name, k.id AS child_id, k.display_name AS child_name
       FROM guardian_links g
       JOIN users u ON u.id = g.guardian_id AND u.deleted_at IS NULL
       JOIN users k ON k.id = g.student_id AND k.deleted_at IS NULL
       JOIN memberships gm ON gm.user_id = g.guardian_id AND gm.tenant_id = g.tenant_id AND gm.status = 'active'
      WHERE g.tenant_id = $1 AND g.verified_at IS NOT NULL
        AND ($2 OR g.student_id = ANY($3::uuid[]))
      ORDER BY u.display_name, k.display_name`, [c.tenantId, admin, students.map((s) => s.id)]);
  const parents = group(parentRows, 'id', (r) => ({ id: r.id, display_name: r.display_name, children: [] }),
    (p, r) => { if (!p.children.some((k) => k.id === r.child_id)) p.children.push({ id: r.child_id, display_name: r.child_name }); });

  const staff = (await db.many(
    `SELECT u.id, u.display_name, r.key AS role_key, r.label AS role_label
       FROM memberships m
       JOIN roles r ON r.id = m.role_id
       JOIN users u ON u.id = m.user_id AND u.deleted_at IS NULL AND NOT u.is_mock
      WHERE m.tenant_id = $1 AND m.status = 'active' AND NOT (r.key = ANY($2::text[])) AND u.id <> $3
      ORDER BY u.display_name`, [c.tenantId, [...NOT_STAFF], c.userId]))
    .map((s) => ({ id: s.id, display_name: s.display_name, role: s.role_key, role_label: s.role_label,
      office_team: s.role_key === 'staff' || s.role_key === 'local_admin' }));

  return {
    kind: 'staff', admin, office_team: admin || role === 'staff', office: true,
    teachers: [], students, parents, staff,
  };
}

module.exports = { contactsFor };
