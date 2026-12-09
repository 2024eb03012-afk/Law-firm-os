-- Replace only the placeholder signature left from the old firm name in
-- agent prompts that were already past version 1 (and so skipped by the
-- refresh in 20261209100100). Nothing else in the prompts changes.
update public.agents
   set system_prompt = replace(system_prompt, '[Attorney Name], Knight Law Group', '[Attorney Name], LawFirm OS')
 where system_prompt like '%[Attorney Name], Knight Law Group%';
