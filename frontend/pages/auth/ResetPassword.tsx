// Choose a password after opening a reset link (mode=recovery, default) or an
// invitation link (mode=invite). Both arrive here with a fresh session.
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useAuth } from '../../auth/AuthProvider'
import { AuthLayout, AuthSplash, FormMessage, authErrorMessage } from '../../auth/AuthLayout'
import { Button } from '../../lib/shadcn/button'
import { Input } from '../../lib/shadcn/input'
import { Label } from '../../lib/shadcn/label'

export const MIN_PASSWORD_LENGTH = 10

export function passwordProblem(password: string, confirm: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters`
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return 'Use both letters and numbers'
  if (confirm && password !== confirm) return 'The passwords do not match'
  return null
}

export default function ResetPassword() {
  const { status, user, updatePassword } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const invite = params.get('mode') === 'invite'
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (status === 'loading') return <AuthSplash />

  if (status !== 'signed_in') {
    return (
      <AuthLayout title="Link expired" subtitle="Password links work once and expire after an hour.">
        <FormMessage tone="info">
          {status === 'disabled' ? 'Supabase is pending configuration in this environment.' : 'Open the latest email we sent, or request a new link.'}
        </FormMessage>
        {status !== 'disabled' ? <Button asChild className="mt-4 w-full"><Link to="/forgot-password">Request a new link</Link></Button> : null}
      </AuthLayout>
    )
  }

  const problem = passwordProblem(password, confirm)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (problem || password !== confirm) { setError(problem ?? 'The passwords do not match'); return }
    setError(null)
    setBusy(true)
    const res = await updatePassword(password)
    setBusy(false)
    if (res.error) { setError(authErrorMessage(res.error)); return }
    navigate(invite ? '/welcome' : '/', { replace: true })
  }

  return (
    <AuthLayout
      title={invite ? 'Set up your account' : 'Choose a new password'}
      subtitle={<>For <span className="font-medium text-foreground">{user?.email}</span></>}
    >
      <form onSubmit={submit} className="grid gap-4" noValidate>
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <div className="grid gap-2">
          <Label htmlFor="password">New password</Label>
          <Input id="password" type="password" autoComplete="new-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} aria-describedby="password-rule" />
          <p id="password-rule" className="text-xs text-muted-foreground">At least {MIN_PASSWORD_LENGTH} characters, with letters and numbers</p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="confirm">Confirm password</Label>
          <Input id="confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        <Button type="submit" className="w-full" disabled={busy || !password || !confirm}>
          {busy ? <Loader2 className="animate-spin" /> : null} {invite ? 'Save password and continue' : 'Save new password'}
        </Button>
      </form>
    </AuthLayout>
  )
}
