-- Queue a Gmail message only when it becomes approved by a decision
-- (pending_approval -> approved) or by a retry (failed -> approved). A
-- rate-limited send that goes back from 'sending' to 'approved' keeps the
-- backoff time and attempt count the worker set.
create or replace function private.queue_gmail_send()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.send_via = 'gmail' and new.status = 'approved' and old.status in ('pending_approval', 'failed') then
    new.next_attempt_at := now();
    new.send_attempts := 0;
    new.lease_expires_at := null;
    new.error := null;
    new.send_result_unknown := false;
  end if;
  return new;
end;
$$;
revoke all on function private.queue_gmail_send() from public, anon, authenticated;

drop trigger communications_gmail_queued on public.communications;
create trigger communications_gmail_queued after update of status on public.communications
  for each row when (new.send_via = 'gmail' and new.status = 'approved' and old.status in ('pending_approval', 'failed'))
  execute function private.kick_on_gmail_queued();
