import { verifyOrgSession } from "@/lib/auth/verify-org-session";
import { createAdminClient } from "@/lib/supabase/admin";
import { notificationHref } from "@/lib/notifications";

export async function GET(request: Request) {
  const session = await verifyOrgSession();
  if (!session) return new Response(null, { status: 401 });
  const page = Number(new URL(request.url).searchParams.get("page") ?? 0);
  if (!Number.isSafeInteger(page) || page < 0 || page > 100000) return new Response(null, { status: 400 });
  const admin = createAdminClient();
  const [items, unread] = await Promise.all([
    admin.from("crm_notifications").select("id,title,message,href,created_at,read_at")
      .eq("org_id", session.org_id).eq("user_id", session.user.id)
      .order("created_at", { ascending: false }).order("id").range(page * 20, page * 20 + 20),
    admin.from("crm_notifications").select("id", { count: "exact", head: true })
      .eq("org_id", session.org_id).eq("user_id", session.user.id).is("read_at", null),
  ]);
  if (items.error || unread.error) return new Response(null, { status: 500 });
  return Response.json({
    rows: items.data.slice(0, 20).map(row => ({ ...row, href: notificationHref(row.href) })),
    more: items.data.length > 20,
    unread: unread.count,
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: Request) {
  const session = await verifyOrgSession();
  if (!session) return new Response(null, { status: 401 });
  const body = await request.json().catch(() => null);
  const all = body?.all === true && body.id === undefined;
  if (!all && (body?.all === true || typeof body?.id !== "string" || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(body.id))) {
    return new Response(null, { status: 400 });
  }
  const query = createAdminClient().from("crm_notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("org_id", session.org_id).eq("user_id", session.user.id).is("read_at", null);
  const { error } = await (all ? query : query.eq("id", body.id));
  return new Response(null, { status: error ? 500 : 204 });
}
