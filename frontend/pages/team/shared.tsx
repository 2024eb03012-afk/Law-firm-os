// Small pieces shared by the Team & Access tabs.
import { useState, type ReactNode } from 'react'
import { Loader2, MoreHorizontal } from 'lucide-react'
import { Button } from '../../lib/shadcn/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../lib/shadcn/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '../../lib/shadcn/dropdown-menu'

export function RowMenu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        aria-label={label}
      >
        <MoreHorizontal className="h-4 w-4" strokeWidth={1.5} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">{children}</DropdownMenuContent>
    </DropdownMenu>
  )
}

export type Confirmation = { title: string; body: ReactNode; action: string; destructive?: boolean; run: () => Promise<boolean> }

/** One confirm dialog per tab; `run` returns true to close. */
export function ConfirmDialog({ confirmation, onClose }: { confirmation: Confirmation | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open={Boolean(confirmation)} onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent className="max-w-md bg-popover">
        <DialogHeader>
          <DialogTitle>{confirmation?.title}</DialogTitle>
          <DialogDescription asChild><div>{confirmation?.body}</div></DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button
            variant={confirmation?.destructive ? 'destructive' : 'default'}
            disabled={busy}
            onClick={async () => {
              if (!confirmation) return
              setBusy(true)
              const done = await confirmation.run()
              setBusy(false)
              if (done) onClose()
            }}
          >
            {busy ? <Loader2 className="animate-spin" /> : null} {confirmation?.action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function Th({ children, className = '' }: { children?: ReactNode; className?: string }) {
  return <th className={`h-10 px-4 text-left align-middle text-xs font-medium text-muted-foreground ${className}`}>{children}</th>
}

export function Td({ children, className = '' }: { children?: ReactNode; className?: string }) {
  return <td className={`px-4 py-3 align-middle ${className}`}>{children}</td>
}

export function initials(name: string): string {
  return name.split(/[\s@.]+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase()
}
