import { toast } from '../lib/shadcn/sonner'
import { useAuth } from '../auth/AuthProvider'

export function useRetoolAccountAuth() {
  const { status, signOut } = useAuth()
  return {
    logout: async () => {
      if (status !== 'signed_in') {
        toast.info('Local demo mode — signed in as Sarah Knight (Admin)')
        return
      }
      const res = await signOut()
      if (res.error) toast.error(res.error)
    },
  }
}
