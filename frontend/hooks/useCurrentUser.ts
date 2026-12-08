import { useAuth } from '../auth/AuthProvider'

const DEMO_USER = {
  email: 'sarah.knight@knightlaw.demo',
  fullName: 'Sarah Knight',
  firstName: 'Sarah',
  profilePhotoUrl: null as string | null,
}

// Signed-in Supabase user when there is one; otherwise the local demo user,
// so the app behaves exactly as before until Supabase is configured.
export function useCurrentUser() {
  const { status, user, profile } = useAuth()
  if (status !== 'signed_in' || !user) return { user: DEMO_USER, isDemo: true }

  const fullName = profile?.full_name || user.email || 'Signed-in user'
  return {
    user: {
      email: profile?.email ?? user.email ?? '',
      fullName,
      firstName: fullName.split(' ')[0] ?? fullName,
      profilePhotoUrl: profile?.avatar_url ?? null,
    },
    isDemo: false,
  }
}
