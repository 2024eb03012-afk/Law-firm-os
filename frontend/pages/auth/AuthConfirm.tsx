// Landing page for every email link (invitation, password reset). Verifies
// the link, then sends the user to the right next step.
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { authService } from '../../services/supabase.service'
import { AuthLayout, AuthSplash, FormMessage, authErrorMessage } from '../../auth/AuthLayout'
import { useAuth } from '../../auth/AuthProvider'
import { Button } from '../../lib/shadcn/button'

export default function AuthConfirm() {
  const navigate = useNavigate()
  const { passwordRecovery } = useAuth()
  const [error, setError] = useState<string | null>(null)
  const ran = useRef(false)

  useEffect(() => {
    if (ran.current) return // StrictMode runs effects twice; a link works once
    ran.current = true
    const url = new URL(window.location.href)
    authService.completeEmailLink(url).then((res) => {
      // Remove tokens from the address bar and history.
      window.history.replaceState(null, '', '/auth/confirm')
      if (!res.data) { setError(authErrorMessage(res.error ?? 'This link is invalid or has expired')); return }
      const type = res.data.type
      if (type === 'invite') navigate('/reset-password?mode=invite', { replace: true })
      else if (type === 'recovery' || passwordRecovery) navigate('/reset-password', { replace: true })
      else navigate('/', { replace: true })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!error) return <AuthSplash />
  return (
    <AuthLayout title="This link did not work" subtitle="Email links work once and expire after an hour.">
      <FormMessage tone="error">{error}</FormMessage>
      <div className="mt-4 grid gap-2">
        <Button asChild><Link to="/forgot-password">Request a new password link</Link></Button>
        <Button asChild variant="outline"><Link to="/login">Back to sign in</Link></Button>
      </div>
      <p className="mt-4 text-xs leading-5 text-muted-foreground">If this was an invitation, ask your administrator to resend it.</p>
    </AuthLayout>
  )
}
