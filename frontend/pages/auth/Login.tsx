// Sign in with email and password. There is no sign-up: accounts come from
// an administrator's invitation.
import { useState } from 'react'
import { Link, Navigate, useLocation } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useAuth } from '../../auth/AuthProvider'
import { AuthLayout, AuthSplash, FormMessage, authErrorMessage } from '../../auth/AuthLayout'
import { Button } from '../../lib/shadcn/button'
import { Input } from '../../lib/shadcn/input'
import { Label } from '../../lib/shadcn/label'

export default function Login() {
  const { status, signIn } = useAuth()
  const location = useLocation()
  const from = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from
  const target = from?.pathname && !from.pathname.startsWith('/login') ? `${from.pathname}${from.search ?? ''}` : '/'

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (status === 'signed_in') return <Navigate to={target} replace />
  if (status === 'loading' && !busy) return <AuthSplash />

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    const res = await signIn(email, password)
    if (res.error) {
      setError(authErrorMessage(res.error))
      setBusy(false)
    }
    // On success the provider loads the profile and this page redirects.
  }

  if (status === 'disabled') {
    return (
      <AuthLayout title="Sign in" subtitle="Sign-in is not set up in this environment.">
        <FormMessage tone="info">
          Supabase is pending configuration, so the workspace runs in local demo mode with fictional data.
        </FormMessage>
        <Button asChild className="mt-4 w-full"><Link to="/">Open the demo workspace</Link></Button>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout
      title="Sign in"
      subtitle="Use the email address your firm invited."
      footer="No account? Ask your firm administrator for an invitation."
    >
      <form onSubmit={submit} className="grid gap-4" noValidate>
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <div className="grid gap-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div className="grid gap-2">
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link to="/forgot-password" className="text-[13px] text-gold-ink hover:underline">Forgot password?</Link>
          </div>
          <Input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <Button type="submit" className="mt-1 w-full" disabled={busy || !email || !password}>
          {busy ? <Loader2 className="animate-spin" /> : null} Sign in
        </Button>
      </form>
    </AuthLayout>
  )
}
