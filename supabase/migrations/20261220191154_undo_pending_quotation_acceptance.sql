-- A reversal is a correction of the first acceptance only. The UI and the
-- locked write use the same eligibility check. No existing records are changed
-- by installation of this migration.
create function public.can_undo_pending_acceptance(
  p_org uuid, p_quotation uuid, p_job uuid
) returns boolean language sql stable security invoker set search_path = '' as $$
  select exists (
    select 1
    from public.quotations q
    join public.jobs j on j.org_id = q.org_id
      and j.quotation_series_id = q.quotation_series_id and j.customer_id = q.customer_id
    where q.org_id = p_org and q.id = p_quotation and q.status = 'accepted'
      and q.is_locked and j.id = p_job and j.job_status = 'po_pending'
      and j.original_accepted_quotation_id = q.id and j.latest_accepted_quotation_id = q.id
      and j.job_number is null and j.work_order_number is null
      and j.latest_work_completion_id is null
      and not exists (
        select from public.quotations other
        where other.org_id = q.org_id and other.quotation_series_id = q.quotation_series_id
          and other.id <> q.id
          and (other.revision_number >= q.revision_number or other.status = 'accepted')
      )
      and exists (
        select from public.job_quotation_history h
        where h.org_id = p_org and h.job_id = j.id and h.quotation_id = q.id
      )
      and not exists (select from public.job_quotation_history h where h.job_id = j.id and h.quotation_id <> q.id)
      and not exists (select from public.job_scope_assignments s where s.job_id = j.id and s.quotation_id <> q.id)
      and not exists (select from public.job_status_history h where h.job_id = j.id)
      and not exists (select from public.job_purchase_order_allocations a where a.job_id = j.id)
      and not exists (select from public.job_purchase_order_revision_items r where r.job_id = j.id)
      and not exists (select from public.invoice_requests r where r.job_id = j.id)
      and not exists (select from public.job_invoices i where i.job_id = j.id)
      and not exists (select from public.job_work_completions c where c.job_id = j.id)
      and not exists (select from public.public_calendar_events e where e.job_id = j.id)
  );
$$;

revoke all on function public.can_undo_pending_acceptance(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.can_undo_pending_acceptance(uuid,uuid,uuid) to service_role;

-- Preserve the existing forward transitions. A normal status update cannot
-- reverse acceptance, even for the server role.
create or replace function public.enforce_quotation_status_transition()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if old.status is not distinct from new.status
     or (old.status = 'draft' and new.status = 'sent')
     or (old.status = 'sent' and new.status = 'accepted') then
    return new;
  end if;
  if old.status = 'accepted' and new.status = 'sent'
     and current_user = 'service_role'
     and current_setting('crm.undo_acceptance_id', true) = old.id::text
     and not exists (select from public.jobs j
       where j.org_id = old.org_id and j.quotation_series_id = old.quotation_series_id) then
    return new;
  end if;
  raise exception using errcode = '23514',
    message = format('Quotation status cannot change from %s to %s',
      coalesce(old.status, 'null'), coalesce(new.status, 'null'));
end;
$$;

-- Returning to Sent must retain the original lock owner and timestamp. The
-- existing locked-quotation edit guard remains active for every update.
create or replace trigger lock_quotation_when_sent_before_update
before update on public.quotations
for each row when (old.status is distinct from 'accepted' or new.status is distinct from 'sent')
execute function public.lock_quotation_when_sent();

create function public.undo_pending_acceptance(
  p_org uuid, p_quotation uuid, p_job uuid, p_actor uuid, p_sales_rep uuid
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  q public.quotations%rowtype;
  history public.job_quotation_history%rowtype;
  assignments jsonb;
begin
  select * into q from public.quotations
    where org_id = p_org and id = p_quotation for update;
  if not found or q.status <> 'accepted' or q.sales_rep_id is distinct from p_sales_rep
     or p_actor is null then
    raise exception 'Quotation has changed';
  end if;

  -- Same series lock as create_quotation_revision_impl. Locking the job also
  -- serializes PO attachment and blocks new dependent foreign keys.
  perform pg_advisory_xact_lock(hashtextextended(q.quotation_series_id::text, 0));
  perform 1 from public.jobs
    where org_id = p_org and id = p_job and quotation_series_id = q.quotation_series_id
    for update;
  if not found or not public.can_undo_pending_acceptance(p_org, p_quotation, p_job) then
    raise exception 'Job no longer qualifies for correction';
  end if;

  -- Archive the generated links on the quotation before removing the job.
  -- Any additional dependency will fail its restrictive FK and roll back.
  with removed as (
    delete from public.job_scope_assignments
    where org_id = p_org and job_id = p_job and quotation_id = p_quotation
    returning *
  ) select coalesce(jsonb_agg(to_jsonb(removed)), '[]'::jsonb) into assignments from removed;

  delete from public.job_quotation_history
    where org_id = p_org and job_id = p_job and quotation_id = p_quotation
    returning * into strict history;

  insert into public.quotation_revision_audit
    (org_id, quotation_id, quotation_series_id, revision_number, event_type,
     previous_status, new_status, actor_id, metadata)
  values (p_org, q.id, q.quotation_series_id, q.revision_number, 'status_changed',
    'accepted', 'sent', p_actor, jsonb_build_object(
      'action', 'undo_pending_acceptance', 'previous_status', 'accepted', 'new_status', 'sent',
      'job_id', p_job, 'acceptance', to_jsonb(history), 'scope_assignments', assignments));

  delete from public.jobs
    where id = p_job and org_id = p_org and job_status = 'po_pending'
      and original_accepted_quotation_id = q.id and latest_accepted_quotation_id = q.id;
  if not found then raise exception 'Pending job changed'; end if;

  perform set_config('crm.undo_acceptance_id', q.id::text, true);
  update public.quotations set status = 'sent', updated_by = p_actor
    where org_id = p_org and id = p_quotation and status = 'accepted'
    returning * into strict q;
  perform set_config('crm.undo_acceptance_id', '', true);
  return to_jsonb(q);
end;
$$;

revoke all on function public.undo_pending_acceptance(uuid,uuid,uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.undo_pending_acceptance(uuid,uuid,uuid,uuid,uuid) to service_role;
