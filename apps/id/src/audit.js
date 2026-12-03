// ===================================================================
// Signify ID — audit trail
// Two jobs in one table. Ordinary rows record administrative actions so a
// school can see who changed what. Rows flagged `is_disclosure` are the record
// of disclosures of education records that FERPA 34 CFR 99.32 requires a
// school to keep; they are never deleted (see RETENTION below for the rest).
// ===================================================================

const db = require('./db');

// Never let an audit failure break the operation being audited — but do make
// the failure loud, because a silently broken audit log is worse than none.
async function record(entry) {
  const {
    actorUserId = null, actorEmail = null, tenantId = null, appId = null,
    action, targetType = null, targetId = null, detail = {},
    ip = null, userAgent = null, disclosure = false,
  } = entry;

  try {
    await db.query(
      `INSERT INTO audit_log
         (actor_user_id, actor_email, tenant_id, app_id, action,
          target_type, target_id, detail, ip, user_agent, is_disclosure)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [actorUserId, actorEmail, tenantId, appId, action,
       targetType, targetId, JSON.stringify(detail), ip, String(userAgent || '').slice(0, 400), disclosure]
    );
  } catch (e) {
    // Field names only. An audit detail can carry an email address, and the
    // application log is not a place education records belong.
    const fields = Object.keys(detail || {}).join(',');
    console.error(`AUDIT WRITE FAILED [${action}] fields=[${fields}]:`, e.message);
    // Same words on the console's Problems page. Required here, not at the
    // top, because problems.js must never be able to call back into audit.
    await require('./problems').record('audit', `Audit write failed [${action}] fields=[${fields}]: ${e.message}`);
  }
}

// Pulls actor and request metadata off an express request so call sites stay
// to a single line.
function from(req, entry) {
  const actor = req.actor || null;
  return record({
    actorUserId: actor ? actor.userId : null,
    actorEmail: actor ? actor.email : null,
    tenantId: entry.tenantId !== undefined ? entry.tenantId : (actor ? actor.tenantId : null),
    ip: req.ip || null,
    userAgent: req.get('user-agent') || null,
    ...entry,
  });
}

async function list({ tenantId = null, limit = 200, before = null, disclosuresOnly = false, targetId = null }) {
  const where = [];
  const params = [];
  if (tenantId) { params.push(tenantId); where.push(`tenant_id = $${params.length}`); }
  if (before) { params.push(before); where.push(`ts < $${params.length}`); }
  if (disclosuresOnly) where.push('is_disclosure');
  if (targetId) { params.push(targetId); where.push(`target_id = $${params.length}`); }
  params.push(Math.min(Number(limit) || 200, 1000));

  return db.many(
    `SELECT id, ts, actor_email, tenant_id, action, target_type, target_id,
            detail, host(ip) AS ip, is_disclosure
       FROM audit_log
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY ts DESC
      LIMIT $${params.length}`,
    params
  );
}

// ---------- retention ----------
// How long ordinary rows are kept. The privacy page, data-inventory.js and
// docs/COMPLIANCE.md all state these windows; change them together.
//   - the IP address and browser on every row, disclosures included: 1 year
//   - sign-in noise (signin.*, signout, access.denied, and oidc.authorize when
//     it is not a disclosure): 1 year
//   - every other ordinary row: 3 years
//   - disclosure rows: never deleted (FERPA 34 CFR 99.32 wants them for as long
//     as the record itself)
const RETENTION = {
  ipDays: 365,
  signinDays: 365,
  actionDays: 3 * 365,
};

// Rows that only say somebody signed in, out, or was turned away.
const SIGNIN_NOISE_SQL =
  `(action LIKE 'signin.%' OR action IN ('signout', 'access.denied', 'oidc.authorize'))`;

async function trim({ ipDays = RETENTION.ipDays, signinDays = RETENTION.signinDays, actionDays = RETENTION.actionDays } = {}) {
  const ip = await db.query(
    `UPDATE audit_log SET ip = NULL, user_agent = NULL
      WHERE ts < now() - make_interval(days => $1)
        AND (ip IS NOT NULL OR COALESCE(user_agent, '') <> '')`, [ipDays]);
  const signins = await db.query(
    `DELETE FROM audit_log
      WHERE NOT is_disclosure AND ${SIGNIN_NOISE_SQL}
        AND ts < now() - make_interval(days => $1)`, [signinDays]);
  const actions = await db.query(
    `DELETE FROM audit_log
      WHERE NOT is_disclosure
        AND ts < now() - make_interval(days => $1)`, [actionDays]);
  return { ipCleared: ip.rowCount, signinsDeleted: signins.rowCount, actionsDeleted: actions.rowCount };
}

// ---------- erasure ----------
// Detail keys that never hold a name, an email address or anything typed in
// about a person: codes, counts, ids, roles, settings. Everything else is
// dropped from a row about an erased person. Numbers and true/false values
// are kept whatever their key.
const SAFE_DETAIL_KEYS = [
  'code', 'provider', 'created', 'linked', 'destination', 'scope', 'role', 'preCreated',
  'purge_in_days', 'key', 'permissions', 'isAdmin', 'affiliations', 'self_display', 'reset',
  'linkId', 'guardianId', 'relationship', 'verified', 'overrides', 'coverageId', 'classes',
  'startsOn', 'endsOn', 'signedOut', 'kind', 'what', 'mock', 'declared', 'retired', 'app',
  'source', 'note', 'via', 'status', 'policyVersion', 'backupId', 'counts', 'checksum', 'ref',
  'from', 'to', 'existingUserId', 'tenantId', 'userId', 'clientId', 'namespace', 'permission',
  'needed', 'method', 'path', 'count', 'added', 'removed', 'changed', 'skipped',
];

// Run inside the erasure's own transaction, BEFORE the users row is deleted
// (actor_user_id is ON DELETE SET NULL, so afterwards the actor rows can no
// longer be found). Keeps ts, action, ids and is_disclosure; clears the email
// address, IP address and browser, and strips `detail` down to the safe keys
// on every row the person did, every row about them, and any row whose detail
// still spells out their email address. Disclosure rows stay, stripped too.
async function scrubPerson(client, userId, email) {
  const mail = String(email || '').toLowerCase();
  const { rowCount } = await client.query(
    `UPDATE audit_log a
        SET actor_email = CASE WHEN a.actor_user_id = $1
                                 OR (a.actor_user_id IS NULL AND $2 <> '' AND lower(a.actor_email) = $2)
                               THEN NULL ELSE a.actor_email END,
            ip = NULL,
            user_agent = NULL,
            detail = COALESCE((
                SELECT jsonb_object_agg(e.k, e.v) FROM jsonb_each(a.detail) AS e(k, v)
                 WHERE (jsonb_typeof(e.v) IN ('number', 'boolean') OR e.k = ANY($3::text[]))
                   AND ($2 = '' OR position($2 in lower(e.v::text)) = 0)
              ), '{}'::jsonb)
              || jsonb_build_object('erased', true)
              -- The FK empties actor_user_id when the users row goes, so the
              -- id is kept here: a school can still see which account acted.
              || CASE WHEN a.actor_user_id = $1 THEN jsonb_build_object('actor_user_id', $1::text) ELSE '{}'::jsonb END
      WHERE a.actor_user_id = $1
         OR (a.target_type = 'user' AND a.target_id = $1::text)
         OR ($2 <> '' AND a.actor_user_id IS NULL AND lower(a.actor_email) = $2)
         OR ($2 <> '' AND position($2 in lower(a.detail::text)) > 0)`,
    [userId, mail, SAFE_DETAIL_KEYS]);
  return rowCount;
}

module.exports = { record, from, list, trim, scrubPerson, RETENTION, SAFE_DETAIL_KEYS };
