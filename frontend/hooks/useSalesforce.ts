// Loads the Salesforce page's data for one organization.
import { useCallback, useEffect, useState } from 'react'
import { salesforceService, type CrmUpdate, type IntegrationLog, type SfAccess, type SfConnection } from '../services/salesforce.service'
import type { OrgRole } from '../types/database.types'

export type SalesforceData = {
  loading: boolean
  error: string | null
  access: SfAccess
  connection: SfConnection | null
  updates: CrmUpdate[]
  logs: IntegrationLog[]
  reload: () => Promise<void>
}

export function useSalesforce(organizationId: string, role: OrgRole, isOrgAdmin: boolean): SalesforceData {
  const [state, setState] = useState<Omit<SalesforceData, 'reload'>>({
    loading: true, error: null, access: { manage: false, view: false, request: false }, connection: null, updates: [], logs: [],
  })
  const reload = useCallback(async () => {
    const access = await salesforceService.access(organizationId, role, isOrgAdmin)
    if (access.error !== null) { setState((s) => ({ ...s, loading: false, error: access.error })); return }
    const [connection, updates, logs] = await Promise.all([
      salesforceService.connection(organizationId),
      salesforceService.listUpdates(organizationId),
      salesforceService.listLogs(organizationId),
    ])
    setState({
      loading: false,
      error: connection.error ?? updates.error ?? logs.error,
      access: access.data,
      connection: connection.data ?? null,
      updates: updates.data ?? [],
      logs: logs.data ?? [],
    })
  }, [organizationId, role, isOrgAdmin])
  useEffect(() => { void reload() }, [reload])
  return { ...state, reload }
}
