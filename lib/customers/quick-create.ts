import { OTHER_INDUSTRY_VALUE } from "./industries";

export const provinces = {
  AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick",
  NL: "Newfoundland and Labrador", NT: "Northwest Territories", NS: "Nova Scotia",
  NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island", QC: "Quebec",
  SK: "Saskatchewan", YT: "Yukon",
};

export function canadian(country: string) {
  return /^(canada|ca|can)$/i.test(country.trim());
}

function address() {
  return {
    address_line_1: "", address_line_2: "", city: "", postal_code: "",
    province_state: "", country: "Canada",
  };
}

export function newCustomerDraft(company: string) {
  return {
    company_name: company.trim(), industry: "", customIndustry: "",
    customer_status: "prospect", currency: "CAD", tax_exempt: false,
    head: address(), billing: address(), same: true,
    contact: { first_name: "", last_name: "", email: "", mobile_number: "", job_title: "" },
  };
}

export type CustomerDraft = ReturnType<typeof newCustomerDraft>;

export function hasContact(contact: CustomerDraft["contact"]) {
  return Object.values(contact).some(value => value.trim());
}

export function customerPayload(draft: CustomerDraft, salesperson?: string) {
  const { head, billing, same, contact, customIndustry, ...company } = draft;
  return {
    ...company,
    company_name: company.company_name.trim(),
    industry: company.industry === OTHER_INDUSTRY_VALUE ? customIndustry.trim() : company.industry,
    assigned_sales_rep_id: salesperson,
    addresses: {
      head_office: head,
      billing: { ...(same ? head : billing), same_as_head_office: same },
    },
    contacts: hasContact(contact) ? [{ ...contact, is_primary: true }] : [],
  };
}
