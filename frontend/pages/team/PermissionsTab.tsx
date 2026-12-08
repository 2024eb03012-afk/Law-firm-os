// Roles and permissions: which non-admin role holds which permission in this
// organization. Owners and admins hold every permission by definition, and
// administering members is not a delegable permission, so it is not listed.
import { useMemo, useState } from 'react'
import { Check, ShieldCheck } from 'lucide-react'
import { Card } from '../../lib/shadcn/card'
import { toast } from '../../lib/shadcn/sonner'
import { teamService } from '../../services/team.service'
import type { TeamData } from '../../hooks/useTeam'
import type { OrgRole } from '../../types/database.types'
import { cn } from '../../lib/shadcn/utils'

export function PermissionsTab({ team, organizationId }: { team: TeamData; organizationId: string }) {
  const [pending, setPending] = useState<string | null>(null)
  const roles = team.roles.filter((r) => !r.is_admin)
  const held = useMemo(() => new Set(team.rolePermissions.map((rp) => `${rp.role}:${rp.permission}`)), [team.rolePermissions])
  const grouped = useMemo(() => {
    const map = new Map<string, typeof team.permissions>()
    for (const p of team.permissions) map.set(p.category, [...(map.get(p.category) ?? []), p])
    return [...map.entries()]
  }, [team.permissions])

  const toggle = async (role: OrgRole, permission: string, roleName: string) => {
    const key = `${role}:${permission}`
    const grant = !held.has(key)
    setPending(key)
    const res = await teamService.setRolePermission(organizationId, role, permission, grant)
    if (res.error) toast.error(res.error)
    else toast.success(`${grant ? 'Granted' : 'Removed'} “${permission}” ${grant ? 'to' : 'from'} ${roleName}`)
    await team.reload(['permissions', 'activity'])
    setPending(null)
  }

  return (
    <div>
      <div className="mb-4 flex items-start gap-3 rounded-lg border border-gold/25 bg-gold-soft/70 px-4 py-3 text-[13px] leading-5 text-body-foreground">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-gold-ink" strokeWidth={1.5} />
        <p>Owners and organization admins hold every permission. Changes apply immediately to everyone with that role and are written to the activity log.</p>
      </div>
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border">
              <tr>
                <th className="h-12 min-w-[260px] px-4 text-left text-xs font-medium text-muted-foreground">Permission</th>
                {roles.map((r) => (
                  <th key={r.key} className="h-12 px-2 text-center text-xs font-medium text-muted-foreground" title={r.description}>{r.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grouped.map(([category, perms]) => (
                <FragmentRows key={category} category={category} colSpan={roles.length + 1}>
                  {perms.map((p) => (
                    <tr key={p.key} className="border-b border-border last:border-0">
                      <td className="px-4 py-2.5">
                        <div className="text-foreground">{p.description}</div>
                        <div className="text-xs text-muted-foreground">{p.key}</div>
                      </td>
                      {roles.map((r) => {
                        const key = `${r.key}:${p.key}`
                        const on = held.has(key)
                        return (
                          <td key={r.key} className="px-2 py-2.5 text-center">
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={on}
                              aria-label={`${r.name}: ${p.description}`}
                              disabled={pending !== null}
                              onClick={() => toggle(r.key, p.key, r.name)}
                              className={cn(
                                'inline-flex h-6 w-6 items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:cursor-wait',
                                on ? 'border-primary bg-primary text-primary-foreground' : 'border-input bg-card hover:border-foreground/30',
                                pending === key && 'opacity-50',
                              )}
                            >
                              {on ? <Check className="h-3.5 w-3.5" strokeWidth={2} /> : null}
                            </button>
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </FragmentRows>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  )
}

function FragmentRows({ category, colSpan, children }: { category: string; colSpan: number; children: React.ReactNode }) {
  return (
    <>
      <tr className="border-b border-border bg-secondary/60">
        <td colSpan={colSpan} className="px-4 py-2 text-xs font-medium text-body-foreground">{category}</td>
      </tr>
      {children}
    </>
  )
}
