import { centsToMoney, moneyToCents } from "./exact-money";

export function invoiceLabel(status: string) {
  if (status === "payment_received") return "Fully Payment Received";
  if (status === "partial_payment_received") return "Partial Payment Received";
  return status.replaceAll("_", " ").replace(/\b\w/g, c => c.toUpperCase());
}

export function remainingAfter(balance: string | number, amount: string) {
  try {
    const cents = moneyToCents(amount);
    const remaining = moneyToCents(balance) - cents;
    return cents > BigInt(0) && remaining >= BigInt(0) ? centsToMoney(remaining) : null;
  } catch {
    return null;
  }
}

export function validPaymentDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function matchesInvoiceStatus(filter: string, status: string) {
  if (filter === "collectible") return status === "sent" || status === "partial_payment_received";
  if (filter === "collected") return status === "payment_received" || status === "partial_payment_received";
  return !filter || status === filter;
}

type Money = string | number;
export function invoiceTotals(rows: Array<{ invoice_amount: Money; total_paid: Money; outstanding_balance: Money; status: string }>) {
  let invoiced = BigInt(0), paid = BigInt(0), outstanding = BigInt(0);
  for (const row of rows) {
    invoiced += moneyToCents(row.invoice_amount);
    paid += moneyToCents(row.total_paid);
    if (row.status !== "draft") outstanding += moneyToCents(row.outstanding_balance);
  }
  return { invoiced: Number(centsToMoney(invoiced)), paid: Number(centsToMoney(paid)), outstanding: Number(centsToMoney(outstanding)) };
}
