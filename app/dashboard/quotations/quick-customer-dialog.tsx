"use client";

import { useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { RequiredMark } from "@/components/ui/label";
import { CUSTOMER_INDUSTRIES, OTHER_INDUSTRY_VALUE } from "@/lib/customers/industries";
import {
  canadian, customerPayload, hasContact, newCustomerDraft, provinces, type CustomerDraft,
} from "@/lib/customers/quick-create";

type Customer = { id: string; company_name: string; customer_code?: string | null };
type Address = CustomerDraft["head"];
const steps = ["Company Information", "Addresses", "Contacts"];
const grid = "grid gap-4 sm:grid-cols-2";
const selectClass = "h-10 w-full rounded-md border bg-background px-3 text-sm font-normal";

function Field({ label, value, change, required = false, type = "text" }: {
  label: string; value: string; change: (value: string) => void; required?: boolean; type?: string;
}) {
  return <label className="grid gap-1.5 font-medium">
    <span>{label} {required && <RequiredMark />}</span>
    <Input className="h-10 font-normal" type={type} required={required}
      pattern={required ? ".*\\S.*" : undefined}
      value={value} onChange={event => change(event.target.value)} />
  </label>;
}

function AddressFields({ title, value, change }: {
  title: string; value: Address; change: (address: Address) => void;
}) {
  function field(key: keyof Address, label: string, required = false) {
    return <Field label={label} value={value[key]} required={required} change={next => {
      const updated = { ...value, [key]: next };
      if (key === "country" && canadian(value.country) !== canadian(next)) updated.province_state = "";
      change(updated);
    }} />;
  }
  return <fieldset className={grid}>
    <legend className="mb-3 font-semibold">{title}</legend>
    {field("country", "Country", true)}
    {canadian(value.country) ? (
      <label className="grid gap-1.5 font-medium">
        <span>Province / Territory <RequiredMark /></span>
        <select required className={selectClass} value={value.province_state}
          onChange={event => change({ ...value, province_state: event.target.value })}>
          <option value="">Select province or territory</option>
          {Object.entries(provinces).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
        </select>
      </label>
    ) : field("province_state", "Province / State", true)}
    {field("address_line_1", "Address Line 1")}
    {field("address_line_2", "Address Line 2")}
    {field("city", "City")}
    {field("postal_code", "Postal Code")}
  </fieldset>;
}

export function QuickCustomerDialog({ search, customers, salesperson, onCreated, onCancel }: {
  search: string;
  customers: Customer[];
  salesperson?: string;
  onCreated: (customer: Customer) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(() => newCustomerDraft(search));
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const dirty = useRef(false);
  const duplicate = customers.find(customer =>
    customer.company_name.trim().toLowerCase() === draft.company_name.trim().toLowerCase());
  function update(values: Partial<CustomerDraft>) {
    dirty.current = true;
    setDraft(current => ({ ...current, ...values }));
    setError("");
  }
  function cancel() {
    if (!submitting.current && (!dirty.current || window.confirm("Discard these customer details? Your quotation will be kept."))) onCancel();
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (submitting.current) return;
    if (step < 2) {
      setStep(step + 1);
      return;
    }
    submitting.current = true;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/org/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(customerPayload(draft, salesperson)),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.customer?.id) {
        setError(result?.error ?? "Could not confirm creation. Check the customer list before retrying.");
        return;
      }
      onCreated(result.customer);
    } catch {
      setError("Could not confirm creation. Check the customer list before retrying.");
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }
  return <Dialog open onOpenChange={open => { if (!open) cancel(); }}>
    <DialogContent className="flex max-h-[90dvh] flex-col gap-0 overflow-hidden rounded-2xl p-0 sm:max-w-2xl" showCloseButton={!saving}>
      <DialogHeader className="border-b p-5">
        <DialogTitle>Create Customer</DialogTitle>
        <DialogDescription>Step {step + 1} of 3 · {steps[step]}</DialogDescription>
        <ol className="mt-2 flex gap-2" aria-label="Customer creation progress">
          {steps.map((label, index) => <li key={label} aria-current={step === index ? "step" : undefined}
            className={`flex-1 rounded-sm border-t-4 pt-1 text-xs ${index <= step ? "border-primary font-medium" : "border-muted text-muted-foreground"}`}>
            {label}
          </li>)}
        </ol>
      </DialogHeader>
      <form className="flex min-h-0 flex-col" onSubmit={submit}>
        <div key={step} className="space-y-5 overflow-y-auto p-5">
          {step === 0 && <>
            <Field label="Company Name" required value={draft.company_name} change={company_name => update({ company_name })} />
            {duplicate && <p role="status" className="text-amber-700 dark:text-amber-300">
              A customer named {duplicate.company_name} {duplicate.customer_code} already exists. Cancel to select the existing record.
            </p>}
            <div className={grid}>
              <label className="grid gap-1.5 font-medium">Industry
                <select className={selectClass} value={draft.industry} onChange={e => update({ industry: e.target.value })}>
                  <option value="">Select industry</option>
                  {CUSTOMER_INDUSTRIES.map(name => <option key={name}>{name}</option>)}
                  <option value={OTHER_INDUSTRY_VALUE}>Other</option>
                </select>
              </label>
              {draft.industry === OTHER_INDUSTRY_VALUE &&
                <Field label="Specify Industry" required value={draft.customIndustry} change={customIndustry => update({ customIndustry })} />}
              <label className="grid gap-1.5 font-medium">Customer Status
                <select className={selectClass} value={draft.customer_status} onChange={e => update({ customer_status: e.target.value })}>
                  {["prospect", "active", "inactive", "blacklisted"].map(status =>
                    <option key={status} value={status}>{status[0].toUpperCase() + status.slice(1)}</option>)}
                </select>
              </label>
              <label className="grid gap-1.5 font-medium">Currency
                <select className={selectClass} value={draft.currency} onChange={e => update({ currency: e.target.value })}>
                  <option>CAD</option><option>USD</option><option>EUR</option>
                </select>
              </label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={draft.tax_exempt}
                onChange={e => update({ tax_exempt: e.target.checked })} />Tax Exempt</label>
            </div>
            <p className="text-muted-foreground">You can complete the remaining details later in Customers.</p>
          </>}
          {step === 1 && <>
            <AddressFields title="Head Office Address" value={draft.head} change={head => update({ head })} />
            <div className="space-y-2 border-t pt-4">
              <label className="flex items-center gap-2"><input type="checkbox" checked={draft.same}
                onChange={e => update({ same: e.target.checked })} />Billing address is the same as head office</label>
              <p className="text-xs text-muted-foreground">The quotation uses the billing province to look up Canadian tax rates.</p>
            </div>
            {!draft.same && <AddressFields title="Billing Address" value={draft.billing} change={billing => update({ billing })} />}
          </>}
          {step === 2 && <>
            <p className="text-muted-foreground">Add a primary contact for {draft.company_name} or leave these fields blank and select Finish.</p>
            <div className={grid}>
              {([["first_name", "First Name"], ["last_name", "Last Name"], ["email", "Email"], ["mobile_number", "Phone"], ["job_title", "Job Title"]] as const).map(([key, label]) =>
                <Field key={key} label={label} required={key === "first_name" && hasContact(draft.contact)}
                  type={key === "email" ? "email" : key === "mobile_number" ? "tel" : "text"}
                  value={draft.contact[key]} change={value => update({ contact: { ...draft.contact, [key]: value } })} />)}
            </div>
          </>}
        </div>
        {error && <p role="alert" className="px-5 pb-3 text-destructive">{error}</p>}
        <div className="flex items-center gap-2 border-t p-4">
          <Button type="button" variant="ghost" disabled={saving} onClick={cancel}>Cancel</Button>
          <div className="flex-1" />
          {step > 0 && <Button type="button" variant="outline" disabled={saving}
            onClick={() => { setStep(step - 1); setError(""); }}>Back</Button>}
          <Button type="submit" disabled={saving}>{saving ? "Saving…" : step === 2 ? "Finish" : "Next"}</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
