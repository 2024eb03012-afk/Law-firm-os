import { useEffect, useState } from 'react'
import { Command } from 'cmdk'
import { ArrowUpRight, FolderOpen, Search, type LucideIcon } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from '../lib/shadcn/dialog'
import { useListCases } from '../hooks/backend/cases'
import type { CaseListResult } from '../lib/api-types'

type Destination = { label: string; to: string; icon: LucideIcon }

export function WorkspaceSearch({ destinations }: { destinations: Destination[] }) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<{ term: string; rows: CaseListResult['rows']; error?: string } | null>(null)
  const { trigger } = useListCases()
  const navigate = useNavigate()
  const term = query.trim()
  const pages = destinations.filter(page => page.label.toLowerCase().includes(term.toLowerCase()))
  const shortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen(value => !value)
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [])

  useEffect(() => {
    if (!open) { setQuery(''); setResult(null); return }
    let current = true
    const timer = window.setTimeout(async () => {
      const response = await trigger({ search: term, pageSize: 5 })
      if (current) setResult({ term, rows: (response.rows as CaseListResult['rows']) ?? [], ...(response.error && { error: response.error }) })
    }, term ? 160 : 0)
    return () => { current = false; window.clearTimeout(timer) }
  }, [term, open, trigger])

  function visit(to: string) { setOpen(false); navigate(to) }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="workspace-search-trigger" aria-label="Search workspace">
        <Search size={16} /><span>Search workspace</span><kbd>{shortcut}</kbd>
      </DialogTrigger>
      <DialogContent className="w-[min(94vw,36rem)] gap-0 overflow-hidden rounded-xl p-0" aria-describedby={undefined}>
        <DialogTitle className="sr-only">Search workspace</DialogTitle>
        <Command shouldFilter={false} loop label="Workspace search" className="workspace-command">
          <div className="flex items-center gap-3 border-b border-border py-4 pl-5 pr-12">
            <Search size={18} className="text-muted-foreground" />
            <Command.Input autoFocus value={query} onValueChange={setQuery} placeholder="Find a case, client, vehicle, or page…" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
          </div>
          <Command.List className="max-h-[min(55vh,26rem)] overflow-y-auto p-2">
            <Command.Group heading={term ? 'Matching cases' : 'Recent cases'}>
              {result?.term === term ? result.rows.map(row => (
                <Command.Item key={row.id} value={'case-' + row.id} onSelect={() => visit('/cases/' + row.id)}>
                  <FolderOpen size={16} /><span className="min-w-0 flex-1 truncate">{row.client_name}</span><small>{row.case_number}</small>
                </Command.Item>
              )) : null}
            </Command.Group>
            {(result?.term !== term || !result.rows.length) && <p role="status" className="px-3 py-2 text-xs text-muted-foreground">{result?.term !== term ? 'Searching cases…' : result.error ? 'Case search is unavailable.' : 'No matching cases.'}</p>}
            {pages.length > 0 && <Command.Group heading="Workspace pages">
              {pages.map(page => <Command.Item key={page.to} value={page.to} onSelect={() => visit(page.to)}><page.icon size={16} />{page.label}<ArrowUpRight size={13} className="ml-auto" /></Command.Item>)}
            </Command.Group>}
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
