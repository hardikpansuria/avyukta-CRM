import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, PATCH } from "./route";

const { from, session } = vi.hoisted(() => ({ from: vi.fn(), session: vi.fn() }));
vi.mock("@/lib/auth/verify-org-session", () => ({ verifyOrgSession: session }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ from }) }));
vi.mock("@/lib/notifications", async () => import("../../../../lib/notifications"));

const id = "27feba12-8925-49ca-a3cd-6c9f5f609a51";
const query = {
  select: vi.fn().mockReturnThis(), update: vi.fn().mockReturnThis(),
  eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
  order: vi.fn().mockReturnThis(), range: vi.fn().mockReturnThis(),
  data: [{ id, href: "/dashboard/invoices/" + id }], count: 24,
};
const patch = (body: object) => PATCH(new Request("http://localhost/api", {
  method: "PATCH", body: JSON.stringify(body),
}));
describe("notification ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    from.mockReturnValue(query);
    session.mockResolvedValue({ org_id: "org", user: { id: "user" } });
  });
  it("loads only personal notifications and an independent unread count", async () => {
    const result = await GET(new Request("http://localhost/api"));
    expect(await result.json()).toEqual({
      rows: [{ id, href: "/dashboard/invoices/" + id + "?readonly=1" }], more: false, unread: 24,
    });
    expect(query.eq.mock.calls).toEqual([
      ["org_id", "org"], ["user_id", "user"], ["org_id", "org"], ["user_id", "user"],
    ]);
  });
  it("marks one unread message within the current user scope", async () => {
    expect((await patch({ id, user_id: "other" })).status).toBe(204);
    expect(query.eq.mock.calls).toEqual([["org_id", "org"], ["user_id", "user"], ["id", id]]);
    expect(query.is).toHaveBeenCalledWith("read_at", null);
  });
  it("limits mark all to the session owner", async () => {
    expect((await patch({ all: true, org_id: "other" })).status).toBe(204);
    expect(query.eq.mock.calls).toEqual([["org_id", "org"], ["user_id", "user"]]);
  });
  it("does not treat missing ids as mark all", async () => {
    expect((await patch({})).status).toBe(400);
    expect(from).not.toHaveBeenCalled();
  });
  it("rejects unauthenticated access", async () => {
    session.mockResolvedValue(null);
    expect((await patch({ all: true })).status).toBe(401);
    expect(from).not.toHaveBeenCalled();
  });
});
