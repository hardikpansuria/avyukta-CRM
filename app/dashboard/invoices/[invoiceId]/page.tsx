"use client";

import Link from "next/link";
import { invoiceLabel as title, remainingAfter } from "@/lib/invoices/payments";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  ArrowLeftIcon,
  DownloadIcon,
  ExternalLinkIcon,
  UploadIcon,
} from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

type Invoice = {
  id: string;
  invoice_number: string;
  invoice_date: string;
  invoice_amount: number | string;
  currency: string;
  status: string;
  sent_at?: string | null;
  payment_date?: string | null;
  payment_reference_number?: string | null;
  payment_notes?: string | null;
  remarks?: string | null;
  days_outstanding: number;
  aging_bucket: string;
  outstanding_balance: number;
  total_paid: number;
  last_payment_date: string | null;
  payments: Array<{
    id: string;
    payment_amount: number;
    balance_after: number;
    payment_date: string;
    payment_reference_number: string | null;
    payment_notes: string | null;
    profiles: { full_name: string | null } | null;
    created_at: string | null;
    source: string;
  }>;
  job?: { id: string; job_number?: string | null } | null;
  purchase_order?: { id: string; po_number?: string | null } | null;
  customer?: { company_name?: string | null } | null;
  quotation?: { quotation_number?: string | null } | null;
  documents: Array<{ id: string; file_name: string; uploaded_at?: string | null }>;
  status_history: Array<{
    id: string;
    previous_status?: string | null;
    new_status: string;
    changed_at: string;
    payment_date?: string | null;
    payment_reference_number?: string | null;
  }>;
  invoice_request?: {
    id: string;
    request_number: number | string;
    status: string;
  } | null;
};

type InvoicePermissions = {
  can_edit: boolean;
  can_update_status: boolean;
  can_record_payment: boolean;
};


function money(value: number | string, currency: string) {
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency,
  }).format(Number(value ?? 0));
}

export default function InvoiceDetailPage() {
  const { invoiceId } = useParams<{ invoiceId: string }>();
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [permissions, setPermissions] = useState<InvoicePermissions>({
    can_edit: false,
    can_update_status: false,
    can_record_payment: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState("");
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [pendingStatus, setPendingStatus] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const readOnly = useSearchParams().get("readonly") === "1";
  const [amount, setAmount] = useState("");
  const [paymentKey, setPaymentKey] = useState("");
  const [notify, setNotify] = useState(false);
  const partial = pendingStatus === "partial_payment_received";
  const isPayment = partial || pendingStatus === "payment_received";
  const [paymentDate, setPaymentDate] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const [paymentNotes, setPaymentNotes] = useState("");
  const [updating, setUpdating] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      setInvoice(null);
      try {
        const response = await fetch(`/api/org/job-invoices/${invoiceId}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = (await response.json().catch(() => null)) as
          | { invoice?: Invoice; permissions?: InvoicePermissions; error?: string }
          | null;
        if (!response.ok || !payload?.invoice) {
          setError(payload?.error ?? "Unable to load invoice.");
          return;
        }
        setInvoice(payload.invoice);
        setPermissions(
          payload.permissions ?? {
            can_edit: false,
            can_update_status: false,
            can_record_payment: false,
          },
        );
        setError(null);
      } catch {
        if (!controller.signal.aborted) {
          setError("Unable to load invoice.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [invoiceId, refresh]);

  function start(status: string) {
    if (readOnly) return;
    setConflict("");
    setPaymentKey(crypto.randomUUID());
    setAmount("");
    setPaymentDate("");
    setPaymentReference("");
    setPaymentNotes("");
    setNotify(false);
    setError(null);
    setPendingStatus(status);
    setDialogOpen(true);
  }

  async function confirmStatus() {
    if (!pendingStatus || updating || readOnly || !invoice) return;
    setUpdating(true);
    setError(null);
    try {
      const response = await fetch(`/api/org/job-invoices/${invoiceId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: pendingStatus,
          payment_date: paymentDate,
          payment_reference_number: paymentReference,
          payment_notes: paymentNotes,
          payment_amount: partial ? amount : undefined,
          idempotency_key: paymentKey,
          expected_balance: String(invoice.outstanding_balance),
          notify_requester: notify,
        }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setError(payload?.error ?? "Unable to save. Please retry.");
        if (response.status !== 409) return;
        setConflict(payload?.error ?? "Balance changed. Please review the invoice.");
      }
      setDialogOpen(false);
      setPendingStatus("");
      setRefresh(value => value + 1);
    } catch {
      setError("Could not confirm the result. Retry here with the same details or check payment history.");
    } finally {
      setUpdating(false);
    }
  }

  async function openDocument(
    document: Invoice["documents"][number],
    download = false,
  ) {
    const response = await fetch(
      `/api/org/job-invoices/${invoiceId}/documents/${document.id}${
        download ? "?download=1" : ""
      }`,
      { cache: "no-store" },
    );
    const payload = (await response.json().catch(() => null)) as
      | { signed_url?: string; error?: string }
      | null;
    if (!response.ok || !payload?.signed_url) {
      setError(payload?.error ?? "Unable to open invoice PDF.");
      return;
    }
    window.open(payload.signed_url, "_blank", "noopener,noreferrer");
  }

  async function upload() {
    if (readOnly || !uploadFile || uploading) return;
    setUploading(true);
    const form = new FormData();
    form.set("file", uploadFile);
    const response = await fetch(
      `/api/org/job-invoices/${invoiceId}/documents`,
      { method: "POST", body: form },
    );
    const payload = (await response.json().catch(() => null)) as
      | { error?: string }
      | null;
    if (!response.ok) {
      setError(payload?.error ?? "Unable to upload invoice PDF.");
    } else {
      setUploadFile(null);
      setRefresh((value) => value + 1);
    }
    setUploading(false);
  }

  if (loading) return <div className="mx-auto max-w-6xl">Loading invoice...</div>;
  if (!invoice) {
    return (
      <Alert>
        <AlertDescription>{error ?? "Invoice not found."}</AlertDescription>
      </Alert>
    );
  }
  const remaining = remainingAfter(invoice.outstanding_balance, amount);
  const canPay = !readOnly && permissions.can_record_payment &&
    ["sent", "partial_payment_received"].includes(invoice.status);
  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <Button
        nativeButton={false}
        render={<Link href="/dashboard/invoices" />}
        variant="ghost"
      >
        <ArrowLeftIcon />
        Back to Invoices
      </Button>
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <p className="text-sm text-zinc-500">Invoice</p>
          <h1 className="text-2xl font-semibold">{invoice.invoice_number}</h1>
          <p className="mt-1 text-sm text-zinc-500">
            {invoice.customer?.company_name ?? "-"} · Job{" "}
            {invoice.job?.job_number ?? "-"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {readOnly && <Badge variant="outline">Read-only view</Badge>}
          <Badge variant="outline">{title(invoice.status)}</Badge>
          {!readOnly && invoice.status === "draft" && permissions.can_update_status &&
            <Button onClick={() => start("sent")}>Mark as Sent</Button>}
          {canPay && <Select value={null} onValueChange={value => { if (value) start(String(value)); }}>
            <SelectTrigger><SelectValue placeholder="Record payment" /></SelectTrigger>
            <SelectContent
              align="end"
              alignItemWithTrigger={false}
              className="w-64 max-w-[calc(100vw-2rem)] [&_[data-slot=select-item]>span]:whitespace-normal"
            >
              <SelectItem value="payment_received">Fully Payment Received</SelectItem>
              {invoice.outstanding_balance > 0 &&
                <SelectItem value="partial_payment_received">Partial Payment Received</SelectItem>}
            </SelectContent>
          </Select>}
        </div>
      </div>
      {conflict && <Alert><AlertDescription>{conflict}</AlertDescription></Alert>}
      {error ? (
        <Alert>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["Invoice Amount", money(invoice.invoice_amount, invoice.currency)],
          ["Total Paid", money(invoice.total_paid, invoice.currency)],
          [
            "Outstanding",
            money(invoice.outstanding_balance, invoice.currency),
          ],
          [
            "Days Outstanding",
            invoice.sent_at ? String(invoice.days_outstanding) : "Not Sent",
          ],
        ].map(([label, value]) => (
          <Card key={label}>
            <CardContent>
              <p className="text-xs uppercase tracking-wide text-zinc-500">
                {label}
              </p>
              <p className="mt-2 font-semibold">{value}</p>
            </CardContent>
          </Card>
        ))}
      </div>
      <Card>
        <CardContent>
          <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {[
              ["Invoice Date", invoice.invoice_date],
              ["Sent Date", invoice.sent_at ? new Date(invoice.sent_at).toLocaleString("en-CA") : "-"],
              ["Last Payment Date", invoice.last_payment_date ?? "-"],
              ["Payment Reference", invoice.payment_reference_number ?? "-"],
              ["PO Number", invoice.purchase_order?.po_number ?? "-"],
              ["Job Number", invoice.job?.job_number ?? "-"],
              ["Quotation", invoice.quotation?.quotation_number ?? "-"],
              ["Customer", invoice.customer?.company_name ?? "-"],
              [
                "Invoice Request",
                invoice.invoice_request
                  ? `IR-${String(invoice.invoice_request.request_number).padStart(3, "0")}`
                  : "-",
              ],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs uppercase tracking-wide text-zinc-500">
                  {label}
                </dt>
                <dd className="mt-1 text-sm font-medium">{value}</dd>
              </div>
            ))}
          </dl>
          {invoice.remarks ? (
            <div className="mt-6 border-t pt-5">
              <p className="text-xs uppercase tracking-wide text-zinc-500">
                Remarks
              </p>
              <p className="mt-2 whitespace-pre-wrap text-sm">{invoice.remarks}</p>
            </div>
          ) : null}
          {invoice.payment_notes ? (
            <div className="mt-6 border-t pt-5">
              <p className="text-xs uppercase tracking-wide text-zinc-500">
                Payment Notes
              </p>
              <p className="mt-2 whitespace-pre-wrap text-sm">
                {invoice.payment_notes}
              </p>
            </div>
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Invoice Documents</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {invoice.documents.map((document) => (
            <div
              className="flex items-center justify-between rounded-2xl border p-3"
              key={document.id}
            >
              <p className="truncate text-sm font-medium">{document.file_name}</p>
              <div className="flex gap-1">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => void openDocument(document)}
                >
                  <ExternalLinkIcon />
                </Button>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => void openDocument(document, true)}
                >
                  <DownloadIcon />
                </Button>
              </div>
            </div>
          ))}
          {!readOnly && permissions.can_edit ? (
          <div className="grid items-end gap-3 rounded-2xl border border-dashed p-4 sm:grid-cols-[1fr_auto]">
            <div className="space-y-2">
              <Label htmlFor="invoice-document">Upload Invoice PDF</Label>
              <Input
                accept="application/pdf"
                id="invoice-document"
                type="file"
                onChange={(event) =>
                  setUploadFile(event.target.files?.[0] ?? null)
                }
              />
            </div>
            <Button
              disabled={!uploadFile || uploading}
              onClick={() => void upload()}
            >
              <UploadIcon />
              {uploading ? "Uploading..." : "Upload"}
            </Button>
          </div>
          ) : null}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Payment History</CardTitle>
        </CardHeader>
        <CardContent>
          {invoice.payments.length === 0 ? <p className="text-sm text-muted-foreground">No payments recorded.</p> :
            <Table>
              <TableHeader><TableRow>
                {["Date", "Payment", "Balance after", "Reference", "Recorded by", "Recorded at", "Notes"].map(label =>
                  <TableHead key={label}>{label}</TableHead>)}
              </TableRow></TableHeader>
              <TableBody>
                {invoice.payments.map(row => <TableRow key={row.id}>
                  <TableCell>{row.payment_date}</TableCell>
                  <TableCell>{money(row.payment_amount, invoice.currency)}</TableCell>
                  <TableCell>{money(row.balance_after, invoice.currency)}</TableCell>
                  <TableCell>{row.payment_reference_number ?? "—"}</TableCell>
                  <TableCell>{row.profiles?.full_name ?? "Unknown"}{row.source === "legacy" && " (historical)"}</TableCell>
                  <TableCell>{row.created_at ? new Date(row.created_at).toLocaleString() : "Unknown"}</TableCell>
                  <TableCell className="min-w-40 max-w-xs whitespace-pre-wrap break-words">{row.payment_notes ?? "—"}</TableCell>
                </TableRow>)}
              </TableBody>
            </Table>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Status History</CardTitle>
        </CardHeader>
        <CardContent>
          {invoice.status_history.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Previous</TableHead>
                  <TableHead>New Status</TableHead>
                  <TableHead>Changed</TableHead>
                  <TableHead>Payment Date</TableHead>
                  <TableHead>Reference</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoice.status_history.map((event) => (
                  <TableRow key={event.id}>
                    <TableCell>{title(event.previous_status ?? "created")}</TableCell>
                    <TableCell>
                      <Badge variant="outline">{title(event.new_status)}</Badge>
                    </TableCell>
                    <TableCell>
                      {new Date(event.changed_at).toLocaleString("en-CA")}
                    </TableCell>
                    <TableCell>{event.payment_date ?? "-"}</TableCell>
                    <TableCell>
                      {event.payment_reference_number ?? "-"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : (
            <p className="text-sm text-zinc-500">No status changes recorded.</p>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={!readOnly && dialogOpen}
        onOpenChange={(open) => {
          if (updating) return;
          setDialogOpen(open);
          if (!open) setPendingStatus("");
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{isPayment ? title(pendingStatus) : "Confirm invoice status"}</DialogTitle>
            <DialogDescription>
              {invoice.invoice_number} · {isPayment
                ? `Total ${money(invoice.invoice_amount, invoice.currency)} · Paid ${money(invoice.total_paid, invoice.currency)} · Outstanding ${money(invoice.outstanding_balance, invoice.currency)}`
                : "Mark this invoice as sent?"}
            </DialogDescription>
          </DialogHeader>
          {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
          {isPayment ? (
            <div className="space-y-4">
              {partial ? <div className="space-y-2">
                <Label htmlFor="amount" required>Payment Amount</Label>
                <Input id="amount" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} />
                {amount && <p className="text-sm" aria-live="polite">{remaining === null
                  ? "Enter a positive amount up to the outstanding balance, with at most two decimal places."
                  : "Remaining after payment: " + money(remaining, invoice.currency)}</p>}
                {invoice.invoice_request && remaining !== "0.00" &&
                  <label className="flex gap-2 text-sm"><input type="checkbox" checked={notify}
                    onChange={event => setNotify(event.target.checked)} />Notify requester about this partial payment</label>}
              </div> : <p>Confirm full settlement of {money(invoice.outstanding_balance, invoice.currency)}</p>}
              <div className="space-y-2">
                <Label htmlFor="payment-date" required>Payment Date</Label>
                <Input
                  id="payment-date"
                  required
                  type="date"
                  value={paymentDate}
                  onChange={(event) => setPaymentDate(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="payment-reference">
                  Payment Reference Number
                </Label>
                <Input
                  id="payment-reference"
                  value={paymentReference}
                  onChange={(event) => setPaymentReference(event.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="payment-notes">Additional Notes (optional)</Label>
                <Textarea
                  id="payment-notes"
                  value={paymentNotes}
                  onChange={(event) => setPaymentNotes(event.target.value)}
                />
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button
              disabled={updating}
              variant="outline"
              onClick={() => {
                setDialogOpen(false);
                setPendingStatus("");
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={
                updating ||
                !pendingStatus ||
                (isPayment && !paymentDate) || (partial && remaining === null)
              }
              onClick={() => void confirmStatus()}
            >
              {updating ? "Saving..." : isPayment ? "Save Payment" : "Yes, Change Status"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
