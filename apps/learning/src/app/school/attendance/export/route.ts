import { readMe } from "@/lib/auth";
import { isSchoolAdmin } from "@/lib/access";
import { attendanceCsv } from "@/lib/attendance-csv";
import { actorOf, audit } from "@/lib/audit";

export const dynamic = "force-dynamic";

/** The school's attendance from ?from to ?to (at most a year) as CSV, for its SIS. School admins only. */
export async function GET(req: Request) {
  const me = await readMe();
  if (!me || !isSchoolAdmin(me)) return new Response("Not found.", { status: 404 });
  const res = await attendanceCsv(req, me.tenantId);
  if (res.ok) {
    const u = new URL(req.url);
    await audit(actorOf(me), "attendance.export", { type: "school", id: me.tenantId }, { from: u.searchParams.get("from"), to: u.searchParams.get("to") });
  }
  return res;
}
