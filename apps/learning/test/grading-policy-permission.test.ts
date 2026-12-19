import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { GRADING_POLICY_PERMISSION as KEY, isSchoolAdminRole, managesGradingPolicy } from "../src/lib/roles";
import { navFor, schoolSettingsFor, SCHOOL_SETTINGS } from "../src/lib/nav";
import { idLinks } from "../src/lib/id-links";

/** "Manage grading policy" (gradebook plan step 3): grading policy, the school's standards (Desmond, 2026-12-18) and nothing else. */

const src = path.join(__dirname, "..", "src");
const read = (f: string) => fs.readFileSync(path.join(src, f), "utf8");

test("manage grading policy: school admins keep it; others need it for the whole school; never a student or parent", () => {
  for (const role of ["local_admin", "admin", "super_admin"]) assert.equal(managesGradingPolicy({ role }), true);
  for (const scope of ["tenant", "global"]) assert.equal(managesGradingPolicy({ role: "registrar", perms: { [KEY]: scope } }), true);
  for (const scope of ["class", "own", ""]) assert.equal(managesGradingPolicy({ role: "teacher", perms: { [KEY]: scope } }), false, scope);
  assert.equal(managesGradingPolicy({ role: "teacher", perms: {} }), false);
  assert.equal(managesGradingPolicy({ role: "teacher", perms: { "core:manage_users": "tenant" } }), false);
  for (const role of ["student", "guardian", null]) assert.equal(managesGradingPolicy({ role, perms: { [KEY]: "tenant" } }), false);
  assert.equal(isSchoolAdminRole("registrar"), false, "holding it makes nobody a school admin");
});

test("manage grading policy: declared to Signify ID by the name Learning checks, in ID's shape", () => {
  const server = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const declared = /const PERMISSIONS = \[([\s\S]*?)\n\];/.exec(server)![1];
  assert.deepEqual([...declared.matchAll(/key: '([^']+)'/g)].map((m) => m[1]), [KEY]);
  assert.match(KEY, /^learning:[a-z0-9_]+$/);
  assert.match(declared, /label: 'Manage grading policy'/);
});

test("manage grading policy: only the grading and standards pages and saves ask for it", () => {
  const files = (dir: string): string[] => fs.readdirSync(path.join(src, dir), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
  const asks = [...files("app"), ...files("components"), ...files("lib")]
    .filter((f) => /isPolicyManager|managesGradingPolicy|GRADING_POLICY_PERMISSION/.test(read(f)))
    .filter((f) => !/^app\/(api\/)?school\/grading\//.test(f));
  assert.deepEqual(asks.sort(), ["app/catalog/[id]/standards/page.tsx", "app/school/standards/page.tsx", "components/TopBar.tsx", "lib/access.ts", "lib/roles.ts"]);
  // Closing, finals, the activity log and the courses still ask for a school admin.
  for (const f of ["app/school/periods/closing-actions.ts", "app/school/periods/page.tsx", "app/school/periods/[pid]/page.tsx", "app/school/activity/page.tsx", "app/catalog/page.tsx", "app/catalog/[id]/page.tsx"]) {
    assert.match(read(f), /isSchoolAdmin\(me\)/, f);
  }
  assert.match(read("app/school/standards/page.tsx"), /if \(!me \|\| !isPolicyManager\(me\)\) return;/, "the save itself is checked");
  assert.match(read("app/api/school/grading/route.ts"), /if \(!isPolicyManager\(me\)\) return NextResponse\.json\([^\n]*403/);
});

test("manage grading policy: the School settings menu shows that person the grading and standards pages only", () => {
  const p = { teaches: false, learns: false, parent: false, admin: false };
  assert.equal(navFor({ ...p, policy: true }).settings, true);
  assert.equal(navFor(p).settings, false);
  assert.deepEqual(navFor({ ...p, policy: true }).tabs, navFor(p).tabs, "no admin tabs");
  const menu = schoolSettingsFor({ admin: false, policy: true }).map((s) => s.href);
  assert.deepEqual(menu, ["/school/grading/plans", "/school/grading", "/school/standards"]);
  assert.deepEqual(schoolSettingsFor({ admin: true, policy: true }), SCHOOL_SETTINGS);
  assert.deepEqual(schoolSettingsFor({ admin: false }), []);
});

test("links to Signify ID: only the pages this person can use there", () => {
  const hrefs = (role: string | null, perms: Record<string, string>, issuer = "https://id.example.test/") => idLinks(issuer, { role, perms }).map((l) => l.href);
  const all = ["roles", "features", "places"].map((x) => `https://id.example.test/admin#${x}`);
  assert.deepEqual(hrefs("local_admin", { "core:manage_roles": "tenant", "core:manage_places": "tenant" }), all);
  assert.deepEqual(hrefs("super_admin", {}), all);
  assert.deepEqual(hrefs("local_admin", { "core:manage_places": "tenant" }), all.slice(2));
  assert.deepEqual(hrefs("teacher", { "core:view_directory": "tenant", "core:manage_classes": "own" }), [], "seeing roles isn't managing them");
  assert.deepEqual(hrefs("local_admin", { "core:manage_roles": "own" }), []);
  assert.deepEqual(hrefs("super_admin", {}, ""), [], "no Signify ID set up");
});
