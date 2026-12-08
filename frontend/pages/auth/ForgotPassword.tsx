// Request a password-reset email. The answer is the same whether or not the
// address has an account, so the form cannot be used to probe for users.
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, Loader2 } from 'lucide-react'
import { useAuth } from '../../auth/AuthProvider'
import { AuthLayout, FormMessage, authErrorMessage } from '../../auth/AuthLayout'
import { Button } from '../../lib/shadcn/button'
import { Input } from '../../lib/shadcn/input'
import { Label } from '../../lib/shadcn/label'

export default function ForgotPassword() {
  const { status, sendPasswordReset } = useAuth()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError(null)
    setBusy(true)
    const res = await sendPasswordReset(email)
    setBusy(false)
    if (res.error) setError(authErrorMessage(res.error))
    else setSent(true)
  }

  const back = <Link to="/login" className="inline-flex items-center gap-1.5 text-gold-ink hover:underline"><ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.5} /> Back to sign in</Link>

  return (
    <AuthLayout title="Reset your password" subtitle="We will email you a link to choose a new one." footer={back}>
      {status === 'disabled' ? (
        <FormMessage tone="info">Supabase is pending configuration, so password reset is not available in demo mode.</FormMessage>
      ) : sent ? (
        <FormMessage tone="info">
          If an account exists for <span className="font-medium text-foreground">{email.trim()}</span>, a reset link is on its way. The link works once and expires after an hour.
        </FormMessage>
      ) : (
        <form onSubmit={submit} className="grid gap-4" noValidate>
          {error ? <FormMessage tone="error">{error}</FormMessage> : null}
          <div className="grid gap-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" type="email" autoComplete="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <Button type="submit" className="w-full" disabled={busy || !/^\S+@\S+\.\S+$/.test(email.trim())}>
            {busy ? <Loader2 className="animate-spin" /> : null} Send reset link
          </Button>
        </form>
      )}
    </AuthLayout>
  )
}
