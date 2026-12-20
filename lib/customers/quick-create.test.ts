import { describe, expect, it } from "vitest";
import { OTHER_INDUSTRY_VALUE } from "./industries";
import { canadian, customerPayload, newCustomerDraft } from "./quick-create";

describe("quotation customer wizard", () => {
  it("uses the search text, customer defaults and the head office for billing", () => {
    const draft = newCustomerDraft(" Example Co ");
    draft.head.province_state = "ON";
    draft.billing.province_state = "AB";
    const body = customerPayload(draft, "sales-user");
    expect(body).toMatchObject({
      company_name: "Example Co", customer_status: "prospect", currency: "CAD",
      assigned_sales_rep_id: "sales-user", tax_exempt: false, contacts: [],
      addresses: {
        head_office: { province_state: "ON", country: "Canada" },
        billing: { province_state: "ON", country: "Canada", same_as_head_office: true },
      },
    });
  });
  it("keeps a separate billing province and sends a primary contact", () => {
    const draft = newCustomerDraft("Example");
    draft.head.province_state = "ON";
    draft.billing.province_state = "SK";
    draft.same = false;
    draft.industry = OTHER_INDUSTRY_VALUE;
    draft.customIndustry = "Service";
    draft.contact.first_name = "Alex";
    draft.contact.mobile_number = "555-0100";
    const body = customerPayload(draft);
    expect(body.addresses.billing).toMatchObject({ province_state: "SK", same_as_head_office: false });
    expect(body.industry).toBe("Service");
    expect(body.contacts).toEqual([{ ...draft.contact, is_primary: true }]);
    expect(body.assigned_sales_rep_id).toBeUndefined();
  });
  it("recognizes Canada without requiring a Canadian province for other countries", () => {
    expect(canadian(" canada ")).toBe(true);
    expect(canadian("CA")).toBe(true);
    expect(canadian("United States")).toBe(false);
  });
});
