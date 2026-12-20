import { describe, expect, it } from "vitest";
import { invoiceLabel, invoiceTotals, matchesInvoiceStatus, remainingAfter, validPaymentDate } from "./payments";
import { notificationHref } from "../notifications";

describe("payment calculations", () => {
  it("tracks the remaining balance through settlement", () => {
    let balance = "10000.00";
    for (const [payment, expected] of [["3000", "7000.00"], ["2000", "5000.00"], ["5000", "0.00"]]) {
      balance = remainingAfter(balance, payment)!;
      expect(balance).toBe(expected);
    }
    expect(remainingAfter("0.30", "0.10")).toBe("0.20");
    expect(remainingAfter("0.01", "0.01")).toBe("0.00");
  });
  it.each(["0", "-1", "1.001", "1.01", "1e0", "", "NaN"])("rejects %s against $1", value => {
    expect(remainingAfter("1", value)).toBeNull();
  });
  it("uses calendar dates", () => {
    expect(validPaymentDate("2024-02-29")).toBe(true);
    expect(validPaymentDate("2026-02-29")).toBe(false);
    expect(validPaymentDate("2026-04-31")).toBe(false);
  });
  it("counts partial collections while excluding drafts from receivables", () => {
    expect(invoiceTotals([
      { status: "draft", invoice_amount: 10, total_paid: 0, outstanding_balance: 10 },
      { status: "sent", invoice_amount: 20, total_paid: 0, outstanding_balance: 20 },
      { status: "partial_payment_received", invoice_amount: 30, total_paid: "10.10", outstanding_balance: "19.90" },
      { status: "payment_received", invoice_amount: "40.20", total_paid: "40.20", outstanding_balance: 0 },
    ])).toEqual({ invoiced: 100.2, paid: 50.3, outstanding: 39.9 });
    expect(invoiceLabel("payment_received")).toBe("Fully Payment Received");
    expect(matchesInvoiceStatus("collectible", "partial_payment_received")).toBe(true);
    expect(matchesInvoiceStatus("collected", "partial_payment_received")).toBe(true);
    expect(matchesInvoiceStatus("collectible", "payment_received")).toBe(false);
  });
});

describe("notification links", () => {
  it.each(["invoices", "invoice-requests"])("opens %s in read-only mode", section => {
    const url = "/dashboard/" + section + "/00000000-0000-0000-0000-000000000001";
    expect(notificationHref(url)).toBe(url + "?readonly=1");
  });
  it.each([null, "/dashboard/invoices/new", "//example.com", "javascript:alert(1)", "/dashboard/invoices/../settings"])("blocks %s", url => {
    expect(notificationHref(url)).toBeNull();
  });
});
