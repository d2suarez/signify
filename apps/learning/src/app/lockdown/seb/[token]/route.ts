import { launchFile } from "@/lib/lockdown";
import { ourOrigin } from "@/lib/lti-http";

export const dynamic = "force-dynamic";

/** The settings file Safe Exam Browser fetches from a sebs:// link. Fetching it doesn't use the launch up. */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const made = /^[\w-]{20,64}$/.test(token) ? await launchFile(token, ourOrigin(req.headers)) : null;
  if (!made) return new Response("This link has run out. Go back to the assignment in Signify Learning and open it again.", { status: 404 });
  return new Response(made.file, {
    headers: {
      "Content-Type": "application/seb", "Cache-Control": "no-store",
      "Content-Disposition": 'attachment; filename="signify-learning.seb"',
    },
  });
}
