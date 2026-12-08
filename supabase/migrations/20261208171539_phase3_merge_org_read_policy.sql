-- One SELECT policy on organizations instead of two (advisor 0006:
-- multiple permissive policies). Same rule as before: platform admins,
-- members, and users with a pending invitation can read the organization.
drop policy "organizations: invitees read" on public.organizations;
drop policy "organizations: members read" on public.organizations;

create policy "organizations: members and invitees read"
  on public.organizations for select to authenticated
  using (
    private.is_super_admin()
    or private.is_org_member(id)
    or private.has_pending_invitation(id)
  );
