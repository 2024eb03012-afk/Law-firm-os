-- Phase 2a (part 1): the two roles from the brief that the core schema lacks.
--
-- Kept in its own migration because Postgres cannot use a new enum value in
-- the same transaction that adds it.
--
-- Role map (brief -> schema):
--   Super Admin          -> public.super_admins (platform level, not a membership role)
--   Organization Admin   -> 'admin' (and 'owner', which can also manage other owners)
--   Attorney             -> 'attorney'
--   Paralegal            -> 'paralegal'
--   Intake Specialist    -> 'intake_specialist'   (new)
--   Operations Manager   -> 'operations_manager'
--   IT Administrator     -> 'it_admin'            (new)
alter type public.org_role add value if not exists 'intake_specialist' after 'paralegal';
alter type public.org_role add value if not exists 'it_admin' after 'operations_manager';
