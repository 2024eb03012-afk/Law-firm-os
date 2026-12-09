// Generates the SQL that installs the LawFirm OS MCP tools for an organization.
// Print it with:  node supabase/functions/_shared/mcp/seed.ts 2>/dev/null
// The Phase 7 migration embeds this output; mcp.test.ts checks they match.
import { KNIGHT_TOOLS, knightToolInputSchema } from './knight-tools.ts'

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`

export function knightToolsSql(): string {
  const rows = Object.values(KNIGHT_TOOLS).map((t) =>
    [
      'org',
      lit(t.name),
      lit(t.description),
      `${lit(JSON.stringify(knightToolInputSchema(t.input)))}::jsonb`,
      String(t.enabledByDefault),
      t.requiredPermission ? lit(t.requiredPermission) : 'null',
      `${lit(t.risk)}::public.risk_level`,
      String(t.requiresApproval),
      String(t.rateLimitPerMinute),
    ].join(', '),
  )
  return [
    'create or replace function private.install_knight_mcp_tools(org uuid)',
    'returns void',
    'language sql',
    'security definer',
    "set search_path = ''",
    'as $$',
    '  insert into public.mcp_tools (organization_id, name, description, input_schema, enabled, required_permission,',
    '                                risk_level, requires_approval, rate_limit_per_minute)',
    '  values',
    rows.map((r) => `    (${r})`).join(',\n'),
    '  on conflict on constraint mcp_tools_unique do nothing;',
    '$$;',
  ].join('\n')
}

if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(knightToolsSql())
}
