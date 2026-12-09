-- Allow an active organization owner to decide their own approval requests
-- (e.g. solo-practitioner or owner-managed workflows) while keeping the
-- two-person approval rule enforced for all other roles.

create or replace function private.can_decide_approval(target uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.approvals a
    where a.id = target
      and (a.requested_by is distinct from (select auth.uid()) or private.is_org_owner(a.organization_id))
      and private.has_permission(a.organization_id, 'approvals.decide')
      and (a.case_id is null or private.can_access_case(a.case_id))
  );
$$;
revoke all on function private.can_decide_approval(uuid) from public;
grant execute on function private.can_decide_approval(uuid) to authenticated;

create or replace function private.guard_approval_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.is_end_user_request() or private.system_write() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- approvals for messages and documents are opened by their own guards
    -- (private.request_approval), so they always match the real content
    if new.kind in ('communication', 'document') or new.entity_type in ('communication', 'document') then
      raise exception 'Request approval from the message or document itself' using errcode = '42501';
    end if;
    -- Salesforce updates are proposed through the salesforce function, which
    -- records exactly what will be written
    if new.kind = 'salesforce_write' or new.entity_type = 'crm_update' then
      raise exception 'Propose Salesforce updates from the Salesforce page' using errcode = '42501';
    end if;
    new.requested_by  := (select auth.uid());
    new.requested_via := 'user';
    new.status        := 'pending';
    new.decided_by    := null;
    new.decided_at    := null;
    new.decision_note := null;
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id or new.case_id is distinct from old.case_id
     or new.kind is distinct from old.kind or new.title is distinct from old.title
     or new.summary is distinct from old.summary or new.entity_type is distinct from old.entity_type
     or new.entity_id is distinct from old.entity_id or new.payload is distinct from old.payload
     or new.risk_level is distinct from old.risk_level or new.requested_by is distinct from old.requested_by
     or new.requested_via is distinct from old.requested_via or new.expires_at is distinct from old.expires_at then
    raise exception 'An approval request cannot be edited; cancel it and request again' using errcode = '42501';
  end if;

  if new.status = old.status then
    -- no decision being made: decision fields stay as they are
    new.decided_by    := old.decided_by;
    new.decided_at    := old.decided_at;
    new.decision_note := old.decision_note;
    return new;
  end if;
  if old.status <> 'pending' then
    raise exception 'This approval has already been %', old.status using errcode = '42501';
  end if;

  if new.status in ('approved', 'rejected') then
    if old.requested_by = (select auth.uid()) and not private.is_org_owner(old.organization_id) then
      raise exception 'You cannot decide your own approval request' using errcode = '42501';
    end if;
    if not private.can_decide_approval(old.id) then
      raise exception 'You are not allowed to decide this approval' using errcode = '42501';
    end if;
  elsif new.status = 'cancelled' then
    if old.requested_by is distinct from (select auth.uid()) and not private.is_org_admin(old.organization_id) then
      raise exception 'Only the requester or an admin can cancel a request' using errcode = '42501';
    end if;
  else
    raise exception 'Invalid approval status change' using errcode = '42501';
  end if;

  new.decided_by := (select auth.uid());
  new.decided_at := now();
  return new;
end;
$$;
