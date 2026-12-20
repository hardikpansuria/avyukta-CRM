import { beforeEach, describe, expect, it, vi } from "vitest";
import { PATCH } from "./route";

const { rpc, lookup, session, permission, owned, activity } = vi.hoisted(() => ({
  rpc: vi.fn(), lookup: vi.fn(), session: vi.fn(), permission: vi.fn(), owned: vi.fn(), activity: vi.fn(),
}));
vi.mock("@/lib/auth/verify-org-session", () => ({ verifyOrgSession: session }));
vi.mock("@/lib/auth/permissions", () => ({ requireOrgPermission: permission }));
vi.mock("@/lib/auth/data-scope", () => ({ requireOwnedMutation: owned }));
vi.mock("@/lib/customers/activity", () => ({ logCustomerActivity: activity }));
vi.mock("@/lib/quotations/revisions", () => ({ logRevisionAudit: vi.fn() }));
vi.mock("@/lib/quotations/revision-acceptance-review", () => ({}));
vi.mock("@/lib/quotations/sync-customer-quotation-pricing", () => ({}));
vi.mock("@/lib/quotations/status-transitions", () => import("../../../../../../lib/quotations/status-transitions"));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc, from: () => ({ select() { return this; }, eq() { return this; }, maybeSingle: lookup }),
  }),
}));

const job = "54b64537-b6b9-4aa2-9bd5-75d7b0bc131b";
function submit(input: object) {
  return PATCH(new Request("http://localhost/api", {
    method: "PATCH", body: JSON.stringify(input),
  }), { params: Promise.resolve({ id: "quote" }) });
}

describe("correct accidental quotation acceptance", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    session.mockResolvedValue({ user: { id: "actor" }, org_id: "org" });
    lookup.mockResolvedValue({ data: { status: "accepted", sales_rep_id: "rep" } });
    rpc.mockResolvedValue({ data: { id: "quote", status: "sent", is_locked: true } });
  });

  it("requires a specific job and uses session scope without resending", async () => {
    const response = await submit({ status: "sent", undo_pending_job_id: job, org_id: "other" });
    expect(response.status).toBe(200);
    expect(permission).toHaveBeenCalledWith(expect.anything(), "quotations", "edit");
    expect(owned).toHaveBeenCalledWith(expect.anything(), "quotations", ["rep"]);
    expect(rpc).toHaveBeenCalledWith("undo_pending_acceptance", {
      p_quotation: "quote", p_org: "org", p_job: job, p_actor: "actor", p_sales_rep: "rep",
    });
    expect(activity).not.toHaveBeenCalled();
  });

  it.each([{ status: "sent" }, { status: "sent", undo_pending_job_id: "bad" }, { status: "draft" }])
    ("keeps generic reverse transitions blocked %j", async body => {
      expect((await submit(body)).status).toBe(409);
      expect(rpc).not.toHaveBeenCalled();
    });

  it.each(["P0001", "23503"])("fails closed on changed jobs or dependencies (%s)", async code => {
    rpc.mockResolvedValue({ error: { code } });
    expect((await submit({ status: "sent", undo_pending_job_id: job })).status).toBe(409);
    expect(activity).not.toHaveBeenCalled();
  });

  it("blocks another salesperson before calling the database correction", async () => {
    owned.mockResolvedValue(new Response(null, { status: 403 }));
    expect((await submit({ status: "sent", undo_pending_job_id: job })).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
  });
});
