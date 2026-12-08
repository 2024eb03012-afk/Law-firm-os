// Team & Access: the organization admin dashboard. Owners and admins manage
// members, departments, matter access and role permissions, and review team
// activity. Every action is enforced again by the database.
import { useState } from 'react'
import { Building2, Clock, FolderLock, ShieldCheck, UserCheck, UserX } from 'lucide-react'
import { PageHeader, StatStrip, LoadingBlock, ErrorBlock, EmptyState, Banner } from '../components/ui-bits'
import { Card } from '../lib/shadcn/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../lib/shadcn/tabs'
import { useAuth } from '../auth/AuthProvider'
import { useTeam } from '../hooks/useTeam'
import { MembersTab } from './team/MembersTab'
import { DepartmentsTab } from './team/DepartmentsTab'
import { MatterAccessTab } from './team/MatterAccessTab'
import { PermissionsTab } from './team/PermissionsTab'
import { ActivityTab } from './team/ActivityTab'

export default function TeamAccess() {
  const auth = useAuth()

  if (auth.status === 'disabled') {
    return (
      <div>
        <PageHeader title="Team & Access" subtitle="Invite members, assign roles and departments, and control who can see each matter." />
        <Banner icon={<ShieldCheck />} title="Pending configuration">
          Team management works against Supabase, which is not configured in this environment. The rest of the workspace runs in local demo mode.
        </Banner>
      </div>
    )
  }

  if (!auth.isOrgAdmin || !auth.activeOrganization || !auth.user || !auth.activeMembership) {
    return (
      <div>
        <PageHeader title="Team & Access" />
        <Card><EmptyState title="Only owners and admins manage the team" hint="Ask an administrator of your organization if you need a change to members or access." icon={<ShieldCheck />} /></Card>
      </div>
    )
  }

  return <TeamAdmin organizationId={auth.activeOrganization.id} organizationName={auth.activeOrganization.name} userId={auth.user.id} role={auth.activeMembership.role} />
}

function TeamAdmin({ organizationId, organizationName, userId, role }: { organizationId: string; organizationName: string; userId: string; role: 'owner' | 'admin' | string }) {
  const team = useTeam(organizationId)
  const [tab, setTab] = useState('members')
  const count = (s: string) => team.members.filter((m) => m.status === s).length

  return (
    <div>
      <PageHeader
        title="Team & Access"
        subtitle={`Members, departments and matter access for ${organizationName}. Changes take effect immediately and are recorded in the activity log.`}
        art
      />
      <ErrorBlock message={team.error} />
      <StatStrip
        className="mb-6 sm:grid-cols-2 xl:grid-cols-5"
        items={[
          { label: 'Active members', value: count('active'), hint: 'Can sign in and work', icon: <UserCheck /> },
          { label: 'Pending invitations', value: count('invited'), hint: 'Not yet accepted', icon: <Clock /> },
          { label: 'Suspended', value: count('suspended'), hint: 'No access until reactivated', icon: <UserX /> },
          { label: 'Departments', value: team.departments.filter((d) => d.status === 'active').length, hint: 'Active departments', icon: <Building2 /> },
          { label: 'Matter assignments', value: team.access.length, hint: `Across ${team.matters.length} matters`, icon: <FolderLock /> },
        ]}
      />

      {team.loading ? <Card><LoadingBlock rows={6} /></Card> : (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="members">Members</TabsTrigger>
            <TabsTrigger value="departments">Departments</TabsTrigger>
            <TabsTrigger value="matters">Matter access</TabsTrigger>
            <TabsTrigger value="permissions">Roles & permissions</TabsTrigger>
            <TabsTrigger value="activity">Activity</TabsTrigger>
          </TabsList>
          <TabsContent value="members"><MembersTab team={team} organizationId={organizationId} myUserId={userId} myRole={role as 'owner'} /></TabsContent>
          <TabsContent value="departments"><DepartmentsTab team={team} organizationId={organizationId} /></TabsContent>
          <TabsContent value="matters"><MatterAccessTab team={team} organizationId={organizationId} /></TabsContent>
          <TabsContent value="permissions"><PermissionsTab team={team} organizationId={organizationId} /></TabsContent>
          <TabsContent value="activity"><ActivityTab team={team} /></TabsContent>
        </Tabs>
      )}
    </div>
  )
}
