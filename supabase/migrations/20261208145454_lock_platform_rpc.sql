-- public.rls_auto_enable() is the event-trigger function behind the project's
-- "enable RLS on new tables" setting. Being in `public` it is listed as an RPC
-- endpoint. It only runs as an event trigger (which does not need EXECUTE for
-- API roles), so remove the API roles' right to call it directly.
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;
