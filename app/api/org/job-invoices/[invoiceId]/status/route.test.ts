import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "./route";

const { rpc, permission, session } = vi.hoisted(() => ({
  rpc: vi.fn(), permission: vi.fn(), session: vi.fn(),
}));
vi.mock("@/lib/auth/verify-org-session", () => ({ verifyOrgSession: session }));
vi.mock("@/lib/auth/permissions", () => ({ requireOrgPermission: permission }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc }) }));
vi.mock("@/lib/invoices/payments", async () => import("../../../../../../lib/invoices/payments"));

const payment = {
  status: "partial_payment_received", payment_date: "2026-12-01", payment_amount: "3000.10",
  expected_balance: "10000", idempotency_key: "e1e38540-15ea-40ea-b542-68580eed961f",
};
function submit(body: object) {
  return PATCH(new Request("http://localhost/api", { method: "PATCH", body: JSON.stringify(body) }),
    { params: Promise.resolve({ invoiceId: "invoice" }) });
}
describe("invoice status boundary", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    session.mockResolvedValue({ org_id: "org", user: { id: "actor" } });
    rpc.mockResolvedValue({ data: { id: "invoice" }, error: null });
  });
  it("uses session scope and forwards retries with the same key", async () => {
    for (let i = 0; i < 2; i++) {
      expect((await submit({ ...payment, org_id: "other", notify_requester: true })).status).toBe(200);
      expect(rpc).toHaveBeenNthCalledWith(i + 1, "apply_invoice_status", expect.objectContaining({
        p_org: "org", p_actor: "actor", p_invoice: "invoice", p_notify: true,
        p_amount: payment.payment_amount, p_key: payment.idempotency_key,
      }));
    }
    expect(permission).toHaveBeenCalledWith(expect.anything(), "invoices", "record_payment");
  });
  it("preserves the existing full payment form", async () => {
    expect((await submit({ status: "payment_received", payment_date: "2026-12-01" })).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("apply_invoice_status", expect.objectContaining({ p_amount: null, p_notify: false }));
  });
  it("requires update permission to send", async () => {
    await submit({ status: "sent" });
    expect(permission).toHaveBeenCalledWith(expect.anything(), "invoices", "update_status");
  });
  it("rejects unauthorized users before writes", async () => {
    permission.mockResolvedValue(new Response(null, { status: 403 }));
    expect((await submit(payment)).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([{ payment_date: "2026-02-31" }, { payment_amount: "-1" }, { payment_amount: "1.123" }, { idempotency_key: null }])
    ("rejects invalid input %j", async changes => {
      expect((await submit({ ...payment, ...changes })).status).toBe(400);
      expect(rpc).not.toHaveBeenCalled();
    });
  it("returns conflicts for stale balances", async () => {
    rpc.mockResolvedValue({ error: { code: "P0001", message: "Balance changed" } });
    expect((await submit(payment)).status).toBe(409);
  });
});
