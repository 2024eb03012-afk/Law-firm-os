// Frame for the signed-out screens (login, password reset, invitations):
// the dark rail as a side panel, and an ivory work surface with one card.
import type { ReactNode } from 'react'
import { Lock, ShieldCheck, UserCheck } from 'lucide-react'
import { Colonnade } from '../components/ui-bits'
import { Card, CardContent } from '../lib/shadcn/card'
import legalAiLogo from '../assets/legal-ai-logo.png'

export function AuthLayout({ title, subtitle, children, footer }: {
  title: string
  subtitle?: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <div className="flex min-h-screen bg-background text-foreground">
      <aside className="knight-sidebar relative hidden w-[400px] shrink-0 flex-col justify-between p-10 lg:flex xl:w-[440px]">
        <div className="flex items-center gap-3">
          <div className="leading-none">
            <div className="flex items-center gap-3 font-display text-[22px] font-extrabold tracking-[-0.03em] text-white">
              <img src={legalAiLogo} alt="Legal AI OS logo" className="h-10 w-10 shrink-0 object-contain" />
              <span>Legal AI</span>
              <span className="rounded border border-blue-400/40 bg-blue-500/20 px-1.5 py-0.5 font-sans text-[13px] font-bold uppercase tracking-[0.06em] text-blue-200">
                OS
              </span>
            </div>
          </div>
        </div>

        <div>
          <p className="knight-title text-[28px] leading-[1.2] text-rail-foreground">
            Matters, documents and AI drafts in one place, with an attorney signing off on every one.
          </p>
          <ul className="mt-8 space-y-4 text-[13px] leading-5 text-rail-muted">
            <li className="flex gap-3"><UserCheck className="mt-0.5 h-4 w-4 shrink-0 text-gold" strokeWidth={1.5} /> Access is by invitation from your firm administrator</li>
            <li className="flex gap-3"><Lock className="mt-0.5 h-4 w-4 shrink-0 text-gold" strokeWidth={1.5} /> You see only the matters you are assigned to</li>
            <li className="flex gap-3"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-gold" strokeWidth={1.5} /> Outbound work waits for attorney approval</li>
          </ul>
        </div>

        <p className="text-xs text-rail-muted">Development environment. Use fictional data only.</p>
      </aside>

      <main className="relative flex flex-1 items-center justify-center overflow-hidden px-4 py-12">
        <Colonnade className="-bottom-4 right-0 h-[220px] w-[min(560px,70%)] opacity-70" />
        <div className="relative w-full max-w-[420px]">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="flex items-center gap-2.5 font-display text-[22px] font-extrabold tracking-[-0.03em] text-foreground">
              <img src={legalAiLogo} alt="Legal AI OS logo" className="h-9 w-9 shrink-0 object-contain" />
              <span>Legal AI</span>
              <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 font-sans text-[13px] font-bold uppercase tracking-[0.06em] text-blue-700 align-middle">
                OS
              </span>
            </div>
          </div>
          <h1 className="knight-title text-[30px] leading-[1.15] text-foreground">{title}</h1>
          {subtitle ? <div className="mt-2 text-[14px] leading-6 text-body-foreground">{subtitle}</div> : null}
          <Card className="mt-7">
            <CardContent className="p-6">{children}</CardContent>
          </Card>
          {footer ? <div className="mt-5 text-[13px] text-muted-foreground">{footer}</div> : null}
        </div>
      </main>
    </div>
  )
}

export function FormMessage({ tone, children }: { tone: 'error' | 'info'; children: ReactNode }) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={
        tone === 'error'
          ? 'rounded-lg border border-destructive/25 bg-destructive-soft px-3 py-2.5 text-[13px] leading-5 text-destructive'
          : 'rounded-lg border border-gold/25 bg-gold-soft/70 px-3 py-2.5 text-[13px] leading-5 text-body-foreground'
      }
    >
      {children}
    </div>
  )
}

/** Shown while the session is being restored. */
export function AuthSplash() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background" aria-busy="true" aria-live="polite">
      <div className="flex flex-col items-center gap-3 text-[13px] text-muted-foreground">
        <div className="font-display text-base font-semibold text-foreground animate-pulse">Legal AI OS</div>
        Opening your workspace
      </div>
    </div>
  )
}

// Supabase messages for the cases people actually hit, in plain words.
export function authErrorMessage(message: string): string {
  if (/invalid login credentials/i.test(message)) return 'Email or password is incorrect'
  if (/email not confirmed/i.test(message)) return 'Finish setting up your account from the invitation email first'
  if (/rate limit|too many/i.test(message)) return 'Too many attempts. Wait a minute and try again.'
  if (/expired|invalid.*(token|link|otp)|otp.*(expired|invalid)/i.test(message)) return 'This link is invalid or has expired. Request a new one.'
  if (/same.*password|different from the old/i.test(message)) return 'Choose a password you have not used here before'
  if (/weak|password should/i.test(message)) return message
  if (/Failed to fetch|NetworkError/i.test(message)) return 'Could not reach the server. Check your connection.'
  return message
}
