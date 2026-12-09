// Generates the SQL that installs the built-in agents for an organization.
// Print it with:  node supabase/functions/_shared/agents/seed.ts
// The Phase 6 migration embeds this output; agents.test.ts checks they match.
import { AGENT_DEFINITIONS, toInputSchema, toOutputSchema } from './definitions.ts'

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`

export function defaultAgentsSql(): string {
  const rows = Object.values(AGENT_DEFINITIONS).map((d) =>
    [
      'org',
      lit(d.key),
      lit(d.name),
      lit(d.description),
      lit(d.instructions),
      lit(d.effort),
      `array[${d.tools.map(lit).join(', ')}]::text[]`,
      lit('agents.run'),
      String(d.requiresApproval),
      `${lit(JSON.stringify(toInputSchema(d.input)))}::jsonb`,
      `${lit(JSON.stringify(toOutputSchema(d.output)))}::jsonb`,
      String(d.maxSteps),
      'true',
    ].join(',\n     '),
  )
  return [
    'create or replace function private.install_default_agents(org uuid)',
    'returns void',
    'language sql',
    'security definer',
    "set search_path = ''",
    'as $$',
    '  insert into public.agents (organization_id, key, name, description, system_prompt, effort, tools,',
    '                             required_permission, requires_approval, input_schema, output_schema, max_steps, enabled)',
    '  values',
    rows.map((r) => `    (${r})`).join(',\n'),
    '  on conflict (organization_id, key) do nothing;',
    '$$;',
  ].join('\n')
}

// Brings existing organizations' agents up to the current contracts. Schemas
// always change; instructions change only where nobody has edited the agent
// since it was installed (version 1).
export function agentSchemaRefreshSql(): string {
  return Object.values(AGENT_DEFINITIONS).map((d) =>
    `update public.agents set input_schema = ${lit(JSON.stringify(toInputSchema(d.input)))}::jsonb,\n` +
    `       output_schema = ${lit(JSON.stringify(toOutputSchema(d.output)))}::jsonb,\n` +
    `       system_prompt = case when version = 1 then ${lit(d.instructions)} else system_prompt end\n` +
    ` where key = ${lit(d.key)};`,
  ).join('\n')
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(defaultAgentsSql())
  console.log('')
  console.log(agentSchemaRefreshSql())
}
