-- Apply as one migration. No notifications or status mutations during backfill.
alter table public.job_invoices drop constraint job_invoices_status_check,
  add constraint job_invoices_status_check check (
    status in ('draft','sent','partial_payment_received','payment_received')
  );

create table public.job_invoice_payments (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  invoice_id uuid not null,
  payment_amount numeric(14,2) not null check (payment_amount > 0 and payment_amount <> 'NaN'),
  balance_after numeric(14,2) not null check (balance_after >= 0),
  payment_date date not null,
  payment_reference_number text,
  payment_notes text,
  recorded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz default clock_timestamp(),
  idempotency_key uuid not null,
  source text not null default 'crm' check (source in ('legacy','crm')),
  requested_status text not null check (requested_status in ('payment_received','partial_payment_received')),
  notify_requester boolean not null default false,
  foreign key (invoice_id,org_id) references public.job_invoices(id,org_id) on delete restrict,
  unique (org_id,invoice_id,idempotency_key)
);
alter table public.job_invoice_payments enable row level security;
revoke all on public.job_invoice_payments from public, anon, authenticated, service_role;
grant select, insert on public.job_invoice_payments to service_role;
-- Expose only the columns needed for invoker-based receivable totals.
grant select (org_id, invoice_id, payment_amount, payment_date) on public.job_invoice_payments to authenticated;
create policy invoice_payment_summary_read on public.job_invoice_payments for select to authenticated
  using (exists (select from public.job_invoices i
    where i.id = invoice_id and i.org_id = job_invoice_payments.org_id));

insert into public.job_invoice_payments
  (org_id,invoice_id,payment_amount,balance_after,payment_date,payment_reference_number,
   payment_notes,recorded_by,created_at,idempotency_key,source,requested_status)
select i.org_id,i.id,i.invoice_amount,0,i.payment_date,i.payment_reference_number,
       i.payment_notes,h.changed_by,h.changed_at,i.id,'legacy','payment_received'
from public.job_invoices i
left join lateral (
  select changed_by,changed_at from public.job_invoice_status_history
  where org_id=i.org_id and invoice_id=i.id and new_status='payment_received'
  order by changed_at desc limit 1
) h on true
where i.status='payment_received' and i.invoice_amount > 0
on conflict (org_id,invoice_id,idempotency_key) do nothing;

create view public.job_invoice_summary with (security_invoker=true) as
select i.*, p.total_paid, i.invoice_amount - p.total_paid as outstanding_balance,
       coalesce(p.last_payment_date,i.payment_date) as last_payment_date
from public.job_invoices i
cross join lateral (
  select coalesce(sum(payment_amount),0) as total_paid, max(payment_date) as last_payment_date
  from public.job_invoice_payments where org_id=i.org_id and invoice_id=i.id
) p;
revoke all on public.job_invoice_summary from public, anon, authenticated;
grant select on public.job_invoice_summary to authenticated, service_role;

create or replace view public.job_outstanding_invoices with (security_invoker=true) as
select i.id as invoice_id,i.org_id,po.id as purchase_order_id,po.po_number,
       job.id as job_id,job.job_number,job.customer_id,q.quotation_number,
       q.revision_number,q.project_name,i.invoice_number,i.invoice_date,i.invoice_amount,
       i.status,i.sent_at,greatest(0,current_date-i.sent_at::date) as days_outstanding,
       i.outstanding_balance,i.currency
from public.job_invoice_summary i
join public.jobs job on job.id=i.job_id and job.org_id=i.org_id
join public.job_purchase_orders po on po.id=i.purchase_order_id and po.org_id=i.org_id
join public.quotations q on q.id=job.latest_accepted_quotation_id and q.org_id=job.org_id
where i.status in ('sent','partial_payment_received') and i.outstanding_balance > 0;

-- Only the authenticated, permission-checked server route may invoke this function.
create function public.apply_invoice_status(
  p_org uuid, p_invoice uuid, p_actor uuid, p_status text, p_date date, p_amount numeric,
  p_reference text, p_notes text, p_key uuid, p_expected numeric, p_notify boolean
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  inv public.job_invoices%rowtype;
  prior public.job_invoice_payments%rowtype;
  req public.invoice_requests%rowtype;
  due numeric;
  received numeric;
  sending boolean := p_status='sent';
  settled boolean := false;
begin
  select * into strict inv from public.job_invoices
    where org_id=p_org and id=p_invoice for update;

  if sending then
    if inv.status='sent' then return to_jsonb(inv); end if;
    if inv.status <> 'draft' then raise exception 'Invoice has already been sent.'; end if;
  else
    select * into prior from public.job_invoice_payments
      where org_id=p_org and invoice_id=p_invoice and idempotency_key=p_key;
    if found then
      if prior.recorded_by is distinct from p_actor or prior.requested_status is distinct from p_status
         or prior.payment_date is distinct from p_date or prior.payment_notes is distinct from p_notes
         or prior.payment_reference_number is distinct from p_reference
         or prior.notify_requester is distinct from p_notify
         or (p_status='partial_payment_received' and prior.payment_amount is distinct from p_amount)
      then raise exception 'Submission key already used for a different payment.'; end if;
      return to_jsonb(inv);
    end if;

    if inv.status not in ('sent','partial_payment_received') or p_date is null
       or p_status not in ('payment_received','partial_payment_received')
    then raise exception 'Invoice is not eligible for this payment.'; end if;

    select inv.invoice_amount - coalesce(sum(payment_amount),0) into due
      from public.job_invoice_payments where org_id=p_org and invoice_id=p_invoice;
    if p_expected is not null and due <> p_expected then
      raise exception 'Balance changed. Review the invoice before recording another payment.';
    end if;
    received := case when p_status='payment_received' then due else p_amount end;
    if received is null or received <> round(received,2) or received > due or
       (received <= 0 and not (inv.invoice_amount=0 and p_status='payment_received' and received=0))
    then raise exception 'Invalid payment amount for the current balance.'; end if;
    settled := received=due;
    if received > 0 then
      insert into public.job_invoice_payments
        (org_id,invoice_id,payment_amount,balance_after,payment_date,payment_reference_number,
         payment_notes,recorded_by,idempotency_key,requested_status,notify_requester)
      values (p_org,p_invoice,received,due-received,p_date,p_reference,p_notes,p_actor,p_key,p_status,p_notify);
    end if;
  end if;

  update public.job_invoices set
    status=case when sending then 'sent' when settled then 'payment_received' else 'partial_payment_received' end,
    payment_date=case when settled then p_date end,
    payment_reference_number=case when settled then p_reference end,
    payment_notes=case when settled then p_notes end,
    updated_by=p_actor
  where id=p_invoice and org_id=p_org returning * into inv;

  if sending or settled then
    update public.invoice_requests set
      status=case when sending then 'sent_to_customer' else 'paid' end,
      closed_at=case when settled then now() end, updated_by=p_actor
    where invoice_id=p_invoice and org_id=p_org;
  end if;
  if sending or settled or p_notify then
    for req in select * from public.invoice_requests
      where invoice_id=p_invoice and org_id=p_org and requested_by is not null
    loop
      insert into public.crm_notifications(org_id,user_id,kind,title,message,href)
      values (p_org,req.requested_by,
        case when sending then 'invoice_sent' when settled then 'payment_received' else 'partial_payment_received' end,
        case when sending then 'Invoice ' || inv.invoice_number || ' sent to customer'
             when settled then 'Payment received for invoice ' || inv.invoice_number
             else 'Partial payment received for invoice ' || inv.invoice_number end,
        'Request IR-' || lpad(req.request_number::text,greatest(3,length(req.request_number::text)),'0')
          || case when not sending and not settled then
            ' · ' || inv.currency || ' ' || received::numeric(14,2) || ' received · ' || (due-received)::numeric(14,2) || ' remaining'
            else '' end,
        '/dashboard/invoices/' || inv.id);
    end loop;
  end if;
  return to_jsonb(inv);
end;
$$;
revoke all on function public.apply_invoice_status(uuid,uuid,uuid,text,date,numeric,text,text,uuid,numeric,boolean)
  from public, anon, authenticated;
grant execute on function public.apply_invoice_status(uuid,uuid,uuid,text,date,numeric,text,text,uuid,numeric,boolean)
  to service_role;
