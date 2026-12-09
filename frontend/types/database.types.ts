// App-facing database types.
//
// The schema types come from the real database:
//   npx supabase gen types --remote --lang typescript --schema public > frontend/types/database.generated.ts
// Regenerate after every migration. This file only adds short names on top,
// so imports across the app stay stable when the generated file changes.
import type { Database, Enums, Json, Tables, TablesInsert, TablesUpdate } from './database.generated'

export type { Database, Json, Tables, TablesInsert, TablesUpdate, Enums }

export type OrgRole = Enums<'org_role'>
export type MembershipStatus = Enums<'membership_status'>
export type RecordStatus = Enums<'record_status'>
export type CaseMemberRole = Enums<'case_member_role'>
export type CaseStatus = Enums<'case_status'>
export type CasePriority = Enums<'case_priority'>
export type TaskStatus = Enums<'task_status'>

export type Organization = Tables<'organizations'>
export type Department = Tables<'departments'>
export type Profile = Tables<'profiles'>
export type OrganizationMember = Tables<'organization_members'>
export type Case = Tables<'cases'>
export type CaseMember = Tables<'case_members'>
export type ActivityLog = Tables<'activity_logs'>
