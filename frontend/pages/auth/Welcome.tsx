// Signed in, but not (yet) an active member anywhere: accept a pending
// invitation, or learn that there is no workspace access.
import { useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { Building2, Loader2, LogOut } from 'lucide-react'
import { useAuth } from '../../auth/AuthProvider'
import { AuthLayout, AuthSplash, FormMessage } from '../../auth/AuthLayout'
import { organizationService } from '../../services/supabase.service'
import { friendlyError } from '../../services/team.service'
import { ORG_ROLE_LABELS } from '../../lib/roles'
import { IconTile } from '../../components/ui-bits'
import { Button } from '../../lib/shadcn/button'

export default function Welcome() {
  const { status, user, profile, invitations, hasWorkspaceAccess, refresh, signOut, setActiveOrganization } = useAuth()
  const navigate = useNavigate()
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (status === 'loading') return <AuthSplash />
  if (status === 'disabled') return <Navigate to="/" replace />
  if (status === 'signed_out') return <Navigate to="/login" replace />

  const accept = async (organizationId: string) => {
    setBusyId(organizationId)
    setError(null)
    const res = await organizationService.acceptInvitation(organizationId)
    if (res.error) { setError(friendlyError(res.error)); setBusyId(null); return }
    setActiveOrganization(organizationId)
    await refresh()
    navigate('/', { replace: true })
  }

  const leave = async () => { await signOut(); navigate('/login', { replace: true }) }
  const signOutLink = (
    <button onClick={leave} className="inline-flex items-center gap-1.5 text-gold-ink hover:underline">
      <LogOut className="h-3.5 w-3.5" strokeWidth={1.5} /> Sign out of {user?.email}
    </button>
  )

  if (profile && profile.status !== 'active') {
    return (
      <AuthLayout title="Account suspended" footer={signOutLink}>
        <FormMessage tone="info">Your account is suspended. Contact your firm administrator to restore access.</FormMessage>
      </AuthLayout>
    )
  }

  if (invitations.length === 0) {
    return (
      <AuthLayout title={hasWorkspaceAccess ? 'You are all set' : 'No workspace access yet'} footer={signOutLink}>
        {hasWorkspaceAccess ? (
          <Button className="w-full" onClick={() => navigate('/', { replace: true })}>Open the workspace</Button>
        ) : (
          <FormMessage tone="info">
            Your account is not a member of any organization. Ask your firm administrator to invite <span className="font-medium text-foreground">{user?.email}</span>, then sign in again.
          </FormMessage>
        )}
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title={invitations.length === 1 ? 'You have an invitation' : 'You have invitations'}
      subtitle="Accept to open the workspace. You can be a member of more than one organization."
      footer={signOutLink}
    >
      {error ? <div className="mb-4"><FormMessage tone="error">{error}</FormMessage></div> : null}
      <ul className="grid gap-3">
        {invitations.map((inv) => (
          <li key={inv.id} className="flex items-center gap-3 rounded-lg border border-border p-3">
            <IconTile className="h-10 w-10"><Building2 /></IconTile>
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium text-foreground">{inv.organization?.name}</div>
              <div className="text-xs text-muted-foreground">Invited as {ORG_ROLE_LABELS[inv.role]}</div>
            </div>
            <Button size="sm" onClick={() => accept(inv.organization_id)} disabled={busyId !== null}>
              {busyId === inv.organization_id ? <Loader2 className="animate-spin" /> : null} Accept
            </Button>
          </li>
        ))}
      </ul>
    </AuthLayout>
  )
}
