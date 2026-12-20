import { validPaymentDate, remainingAfter } from "@/lib/invoices/payments";
import { NextResponse } from "next/server";

import { verifyOrgSession } from "@/lib/auth/verify-org-session";
import { requireOrgPermission } from "@/lib/auth/permissions";
import { createAdminClient } from "@/lib/supabase/admin";

function jsonError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function PATCH(
  request: Request,
  context: RouteContext<"/api/org/job-invoices/[invoiceId]/status">,
) {
  const session = await verifyOrgSession();
  if (!session) return jsonError("Unauthorized", 401);
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
    if (!body || typeof body !== "object") return jsonError("Invalid request body", 400);
  } catch {
    return jsonError("Invalid request body", 400);
  }
  const status = typeof body.status === "string" ? body.status : "";
  const partial = status === "partial_payment_received";
  const payment = partial || status === "payment_received";
  if (!payment && status !== "sent") return jsonError("Invalid invoice status", 400);
  const denied = await requireOrgPermission(session, "invoices", payment ? "record_payment" : "update_status");
  if (denied) return denied;
  const { invoiceId } = await context.params;
  const optional = (value: unknown) => typeof value === "string" ? value.trim() || null : null;
  const date = optional(body.payment_date);
  const key = optional(body.idempotency_key);
  const amount = optional(body.payment_amount);
  const expected = optional(body.expected_balance);
  if (payment) {
    if (!date || !validPaymentDate(date)) return jsonError("Enter a valid payment date", 400);
    if (key && !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(key)) return jsonError("Invalid payment key", 400);
    if (partial && (!key || !amount || remainingAfter("999999999999.99", amount) === null)) {
      return jsonError("Enter a positive payment with up to two decimal places and a payment key", 400);
    }
    if (expected && !/^\d{1,12}(\.\d{1,2})?$/.test(expected)) return jsonError("Invalid balance", 400);
  }

  const { data, error } = await createAdminClient().rpc("apply_invoice_status", {
    p_org: session.org_id, p_invoice: invoiceId, p_actor: session.user.id,
    p_status: status, p_date: payment ? date : null, p_amount: partial ? amount : null,
    p_reference: optional(body.payment_reference_number), p_notes: optional(body.payment_notes),
    p_key: key ?? crypto.randomUUID(), p_expected: expected,
    p_notify: partial && body.notify_requester === true,
  });
  if (error) {
    if (error.code === "P0002") return jsonError("Invoice not found", 404);
    if (error.code === "P0001") return jsonError(error.message, 409);
    return jsonError("Unable to update invoice. Retry with the same payment details.", 500);
  }
  return NextResponse.json({ invoice: data });
}
