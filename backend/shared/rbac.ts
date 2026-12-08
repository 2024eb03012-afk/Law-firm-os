// Role-based access helpers. Demo: the signed-in user is matched against the
// users table by email; if they are not seeded they get admin for the demo.
export type Role = 'admin' | 'attorney' | 'paralegal' | 'operations_manager'

export type SessionUser = {
  email?: string
  fullName?: string
  firstName?: string
}

export type WorkspaceUser = { email: string; name: string; role: Role }

const ROLE_RANK: Record<Role, number> = {
  paralegal: 1,
  operations_manager: 2,
  attorney: 3,
  admin: 4,
}

export async function getWorkspaceUser(user: SessionUser | undefined): Promise<WorkspaceUser> {
  const email = (user?.email || '').toLowerCase()
  const name = user?.fullName || user?.firstName || email || 'Demo User'
  if (email) {
    const res = await retoolDb.query<{ role: Role; name: string }>('SELECT role, name FROM users WHERE LOWER(email) = $1', [email])
    const row = res.data[0]
    if (row) return { email, name: row.name, role: row.role }
  }
  // Not seeded (e.g. org admin viewing the demo) — full access, clearly a demo default.
  return { email: email || 'unknown@demo', name, role: 'admin' }
}

export function canResolveApprovals(role: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK.attorney
}

export function canDeleteCases(role: Role): boolean {
  return role === 'admin'
}

export function roleLabel(role: Role): string {
  switch (role) {
    case 'admin': return 'Admin'
    case 'attorney': return 'Attorney'
    case 'paralegal': return 'Paralegal'
    case 'operations_manager': return 'Operations Manager'
  }
}
