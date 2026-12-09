// Loads the Gmail page's data: your connection, server setup, the email log,
// and (for integration administrators) the team's connections.
import { useCallback, useEffect, useState } from 'react'
import { gmailService, type EmailConnection, type EmailLog, type GmailAccess, type GmailSetup, type TeamConnection } from '../services/gmail.service'
import type { OrgRole } from '../types/database.types'

export type GmailData = {
  loading: boolean
  error: string | null
  access: GmailAccess
  setup: GmailSetup | null
  connection: EmailConnection | null
  team: TeamConnection[]
  logs: EmailLog[]
  reload: () => Promise<void>
}

export function useGmail(organizationId: string, userId: string, role: OrgRole, isOrgAdmin: boolean): GmailData {
  const [state, setState] = useState<Omit<GmailData, 'reload'>>({
    loading: true, error: null, access: { send: false, manage: false }, setup: null, connection: null, team: [], logs: [],
  })
  const reload = useCallback(async () => {
    const access = await gmailService.access(organizationId, role, isOrgAdmin)
    if (access.error !== null) { setState((s) => ({ ...s, loading: false, error: access.error })); return }
    const [connection, logs, team, setup] = await Promise.all([
      gmailService.connection(organizationId, userId),
      gmailService.logs(organizationId),
      access.data.manage ? gmailService.teamConnections(organizationId) : Promise.resolve({ data: [] as TeamConnection[], error: null }),
      access.data.send ? gmailService.setup(organizationId) : Promise.resolve({ data: null, error: null }),
    ])
    setState({
      loading: false,
      error: connection.error ?? logs.error ?? team.error ?? setup.error,
      access: access.data,
      setup: setup.data,
      connection: connection.data ?? null,
      team: team.data ?? [],
      logs: logs.data ?? [],
    })
  }, [organizationId, userId, role, isOrgAdmin])
  useEffect(() => { void reload() }, [reload])
  return { ...state, reload }
}
