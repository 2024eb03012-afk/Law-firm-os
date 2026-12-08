// RLS attack suite for supabase/migrations.
//
// Applies the migrations to an in-memory Postgres 17 (PGlite, already a dev
// dependency) with minimal stubs of Supabase's auth/storage schemas and API
// roles, then tries to break the access rules as different users.
//
//   node supabase/tests/rls-check.mjs
//
// The stubs only imitate Supabase. Re-check against a real project too (see
// supabase/README.md).
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const repo = path.resolve(process.argv[2] ?? '.')
const require = createRequire(path.join(repo, 'package.json'))
const { PGlite } = require('@electric-sql/pglite')
const db = new PGlite()

const STUBS = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth; create schema storage;
grant usage on schema public, auth, storage to anon, authenticated, service_role;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb default '{}'::jsonb);
create function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
                  (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid $$;
grant execute on function auth.uid() to anon, authenticated, service_role;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text, owner uuid);
alter table storage.objects enable row level security;
grant all on storage.objects to authenticated, service_role;
-- Supabase default: API roles get table privileges in public; RLS decides.
-- No default table grants: like the dev project, tables are not auto-exposed; migrations grant explicitly.
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
-- pgvector stand-in: PGlite has no pgvector, so vector(384) becomes real[] and
-- <=> is a real cosine distance. Index lines marked "harness:skip" are dropped.
create schema extensions; grant usage on schema extensions to anon, authenticated, service_role;
create function extensions.cosine_distance(a real[], b real[]) returns float8 language sql immutable as $$
  select 1 - (select sum(x * y) from unnest(a, b) as t(x, y))
           / nullif(sqrt((select sum(v * v) from unnest(a) as u(v))) * sqrt((select sum(v * v) from unnest(b) as w(v))), 0) $$;
create operator extensions.<=> (leftarg = real[], rightarg = real[], function = extensions.cosine_distance);
`

let pass = 0, fail = 0
const ok = (name) => { pass++; console.log('  PASS', name) }
const bad = (name, detail) => { fail++; console.log('  FAIL', name, detail ?? '') }

async function as(uid, fn) {
  await db.exec('reset role')
  if (uid) {
    await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: uid, role: 'authenticated' })])
    await db.exec('set role authenticated')
  } else {
    await db.query(`select set_config('request.jwt.claims', '', false)`)
    await db.exec('set role anon')
  }
  try { return await fn() } finally { await db.exec('reset role'); await db.query(`select set_config('request.jwt.claims', '', false)`) }
}
async function expectRows(name, uid, sql, n, params) {
  try {
    const r = await as(uid, () => db.query(sql, params))
    r.rows.length === n ? ok(name) : bad(name, `expected ${n} rows, got ${r.rows.length}`)
  } catch (e) { bad(name, e.message) }
}
async function expectDenied(name, uid, sql, params) {
  try {
    const r = await as(uid, () => db.query(sql, params))
    // an UPDATE/DELETE filtered by RLS succeeds with 0 rows: that is a denial too
    if (r.affectedRows === 0 && /^\s*(update|delete)/i.test(sql)) ok(name + ' (0 rows)')
    else bad(name, `allowed (${r.affectedRows ?? r.rows.length} rows)`)
  } catch (e) { ok(name + ' -> ' + e.message.split('\n')[0]) }
}
async function expectAllowed(name, uid, sql, params) {
  try {
    const r = await as(uid, () => db.query(sql, params))
    if (/^\s*(update|delete)/i.test(sql) && r.affectedRows === 0) bad(name, '0 rows affected')
    else ok(name)
    return r
  } catch (e) { bad(name, e.message) }
}

await db.exec(STUBS)
const migDir = path.join(repo, 'supabase/migrations')
for (const f of fs.readdirSync(migDir).sort()) {
  const sql = fs.readFileSync(path.join(migDir, f), 'utf8')
    .split('\n').filter((l) => !l.includes('harness:skip')).join('\n')
    .replaceAll('extensions.vector(384)', 'real[]')
  try { await db.exec(sql); console.log('applied', f) }
  catch (e) { console.log('MIGRATION FAILED', f, e.message); process.exit(1) }
}

// --- Fixture (as postgres, like the SQL editor) ---------------------------
const U = {
  superA: '00000000-0000-0000-0000-00000000000a',
  owner:  '00000000-0000-0000-0000-000000000001',
  admin:  '00000000-0000-0000-0000-000000000002',
  atty:   '00000000-0000-0000-0000-000000000003',
  para:   '00000000-0000-0000-0000-000000000004',
  member: '00000000-0000-0000-0000-000000000005',
  outsider: '00000000-0000-0000-0000-000000000006',
  otherOrgAdmin: '00000000-0000-0000-0000-000000000007',
  invitee: '00000000-0000-0000-0000-000000000008',
  intake: '00000000-0000-0000-0000-000000000009',
  itAdmin: '00000000-0000-0000-0000-00000000000b',
}
for (const [k, id] of Object.entries(U)) {
  await db.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`,
    [id, `${k}@test.dev`, JSON.stringify({ full_name: k, role: 'admin', is_super_admin: true })])
}
const prof = await db.query('select count(*)::int n from public.profiles')
prof.rows[0].n === Object.keys(U).length ? ok('auth trigger created a profile per signup') : bad('profiles', prof.rows[0])
const leak = await db.query(`select count(*)::int n from public.organization_members union all select count(*)::int from public.super_admins`)
leak.rows.every((r) => r.n === 0) ? ok('signup metadata (role/is_super_admin) granted nothing') : bad('signup granted access')

await db.query(`insert into public.super_admins (user_id) values ($1)`, [U.superA])
const ORG = '10000000-0000-0000-0000-000000000001', ORG2 = '10000000-0000-0000-0000-000000000002'
await db.query(`insert into public.organizations (id, name, slug) values ($1,'Knight Law Group','knight-law'), ($2,'Other Firm','other-firm')`, [ORG, ORG2])
const roles = [[U.owner,'owner'],[U.admin,'admin'],[U.atty,'attorney'],[U.para,'paralegal'],[U.member,'member'],[U.intake,'intake_specialist'],[U.itAdmin,'it_admin']]
for (const [id, role] of roles) await db.query(`insert into public.organization_members (organization_id,user_id,role,status) values ($1,$2,$3,'active')`, [ORG, id, role])
await db.query(`insert into public.organization_members (organization_id,user_id,role,status) values ($1,$2,'admin','active')`, [ORG2, U.otherOrgAdmin])
const C1 = '20000000-0000-0000-0000-000000000001', C2 = '20000000-0000-0000-0000-000000000002', CX = '20000000-0000-0000-0000-000000000003'
await db.query(`insert into public.cases (id, organization_id, case_number, case_type, lead_attorney_id) values ($1,$2,'KL-1','Lemon Law',$3), ($4,$2,'KL-2','Auto Defect',null), ($5,$6,'OF-1','Lemon Law',null)`, [C1, ORG, U.atty, C2, CX, ORG2])
await db.query(`insert into public.case_members (case_id, user_id, role) values ($1,$2,'editor'), ($1,$3,'viewer')`, [C1, U.para, U.member])

console.log('\nAnonymous')
await expectDenied('anon cannot read cases', null, 'select * from public.cases')
await expectDenied('anon cannot insert a case', null, `insert into public.cases (organization_id, case_number, case_type) values ('${ORG}','X','Y')`)

console.log('\nOrganization isolation')
await expectRows('outsider sees no organizations', U.outsider, 'select * from public.organizations', 0)
await expectRows('outsider sees no cases', U.outsider, 'select * from public.cases', 0)
await expectRows('outsider sees only own profile', U.outsider, 'select * from public.profiles', 1)
await expectRows('other-org admin sees only own org case', U.otherOrgAdmin, 'select * from public.cases', 1)
await expectRows('other-org admin cannot read KL cases by id', U.otherOrgAdmin, 'select * from public.cases where id = $1', 0, [C1])
await expectDenied('other-org admin cannot add themselves to Knight', U.otherOrgAdmin, `insert into public.organization_members (organization_id,user_id,role) values ('${ORG}','${U.otherOrgAdmin}','owner')`)
await expectDenied('other-org admin cannot create a case in Knight', U.otherOrgAdmin, `insert into public.cases (organization_id, case_number, case_type) values ('${ORG}','Z','Y')`)

console.log('\nCase-level access')
await expectRows('admin sees all Knight cases', U.admin, 'select * from public.cases', 2)
await expectRows('attorney (lead) sees only KL-1', U.atty, 'select * from public.cases', 1)
await expectRows('paralegal (editor) sees only KL-1', U.para, 'select * from public.cases', 1)
await expectRows('member (viewer) sees only KL-1', U.member, 'select * from public.cases', 1)
await expectAllowed('paralegal editor can update KL-1', U.para, `update public.cases set priority='high' where id='${C1}'`)
await expectDenied('viewer member cannot update KL-1', U.member, `update public.cases set priority='low' where id='${C1}'`)
await expectDenied('paralegal cannot update KL-2 (not on it)', U.para, `update public.cases set priority='low' where id='${C2}'`)
await expectDenied('paralegal cannot delete a case', U.para, `delete from public.cases where id='${C1}'`)
await expectDenied('admin cannot move a case to another org', U.admin, `update public.cases set organization_id='${ORG2}' where id='${C1}'`)
await expectDenied('attorney cannot set lead to an outsider', U.atty, `update public.cases set lead_attorney_id='${U.outsider}' where id='${C1}'`)
await expectDenied('viewer cannot add themselves as editor to KL-2', U.member, `insert into public.case_members (case_id,user_id,role) values ('${C2}','${U.member}','editor')`)
await expectDenied('viewer cannot promote own case role', U.member, `update public.case_members set role='lead' where case_id='${C1}' and user_id='${U.member}'`)
await expectDenied('admin cannot add an outsider to a case', U.admin, `insert into public.case_members (case_id,user_id,role) values ('${C2}','${U.outsider}','viewer')`)
await expectDenied('admin cannot add a member across orgs via spoofed organization_id', U.admin, `insert into public.case_members (organization_id,case_id,user_id,role) values ('${ORG}','${CX}','${U.para}','editor')`)

console.log('\nCase creation')
const created = await expectAllowed('attorney creates a case', U.atty, `insert into public.cases (organization_id, case_number, case_type, created_by) values ('${ORG}','KL-3','Lemon Law','${U.owner}') returning id, created_by`)
if (created) {
  created.rows[0].created_by === U.atty ? ok('created_by forced to the caller (spoof ignored)') : bad('created_by spoofed', created.rows[0].created_by)
  await expectRows('creator can read the new case (auto lead)', U.atty, 'select * from public.cases where id=$1', 1, [created.rows[0].id])
}
await expectDenied('paralegal cannot create cases', U.para, `insert into public.cases (organization_id, case_number, case_type) values ('${ORG}','KL-4','Lemon Law')`)
await expectAllowed('super admin creates a case in an org they are not in', U.superA, `insert into public.cases (organization_id, case_number, case_type) values ('${ORG2}','OF-2','Lemon Law')`)

console.log('\nPrivilege escalation')
await expectDenied('member cannot make themselves admin', U.member, `update public.organization_members set role='admin' where user_id='${U.member}'`)
await expectDenied('admin cannot make themselves owner', U.admin, `update public.organization_members set role='owner' where user_id='${U.admin}' and organization_id='${ORG}'`)
await expectDenied('admin cannot grant owner to someone', U.admin, `update public.organization_members set role='owner' where user_id='${U.atty}'`)
await expectDenied('admin cannot demote the owner', U.admin, `update public.organization_members set role='member' where user_id='${U.owner}'`)
await expectDenied('admin cannot remove the owner', U.admin, `delete from public.organization_members where user_id='${U.owner}'`)
await expectAllowed('owner can promote attorney to admin', U.owner, `update public.organization_members set role='admin' where user_id='${U.atty}'`)
await expectAllowed('owner demotes attorney back', U.owner, `update public.organization_members set role='attorney' where user_id='${U.atty}'`)
await expectDenied('nobody can write super_admins', U.admin, `insert into public.super_admins (user_id) values ('${U.admin}')`)
await expectRows('user cannot list super admins', U.admin, 'select * from public.super_admins', 0)
await expectRows('super admin sees own super_admins row', U.superA, 'select * from public.super_admins', 1)
await expectDenied('user cannot change own profile status', U.member, `update public.profiles set status='active', email='x@y' where id='${U.member}'`)
await expectAllowed('user can change own name', U.member, `update public.profiles set full_name='M. Ember' where id='${U.member}'`)
await expectDenied('user cannot edit someone else\'s profile', U.member, `update public.profiles set full_name='hacked' where id='${U.admin}'`)
await expectDenied('user cannot insert a profile', U.outsider, `insert into public.profiles (id) values ('${U.invitee}')`)
await expectDenied('admin cannot suspend the organization', U.admin, `update public.organizations set status='suspended' where id='${ORG}'`)
await expectAllowed('admin can rename the organization', U.admin, `update public.organizations set name='Knight Law Group LLP' where id='${ORG}'`)
await expectDenied('admin cannot create organizations', U.admin, `insert into public.organizations (name, slug) values ('X','x')`)

console.log('\nInvitations')
const inv = await expectAllowed('admin invites a user (status forced to invited)', U.admin, `insert into public.organization_members (organization_id,user_id,role,status) values ('${ORG}','${U.invitee}','attorney','active') returning status`)
if (inv) inv.rows[0].status === 'invited' ? ok('status forced to invited') : bad('invite active', inv.rows[0].status)
await expectRows('invitee sees only the inviting organization before accepting', U.invitee, 'select * from public.organizations', 1)
await expectRows('invitee sees only their own membership row', U.invitee, 'select * from public.organization_members', 1)
await expectRows('invitee sees no departments before accepting', U.invitee, 'select * from public.departments', 0)
await expectRows('invitee sees no cases before accepting', U.invitee, 'select * from public.cases', 0)
await expectRows('outsider still sees no organizations', U.outsider, 'select * from public.organizations', 0)
await expectDenied('admin cannot activate the invite for them', U.admin, `update public.organization_members set status='active' where user_id='${U.invitee}'`)
await expectDenied('invitee cannot accept via direct update (RLS)', U.invitee, `update public.organization_members set status='active' where user_id='${U.invitee}'`)
await expectAllowed('invitee accepts through accept_invitation()', U.invitee, `select * from public.accept_invitation('${ORG}')`)
await expectRows('invitee sees org after accepting', U.invitee, 'select * from public.organizations', 1)
await expectRows('invitee (attorney, no cases) sees no cases', U.invitee, 'select * from public.cases', 0)
await expectDenied('accepting twice fails', U.invitee, `select * from public.accept_invitation('${ORG}')`)

console.log('\nSuspension')
await db.query(`update public.organization_members set status='suspended' where user_id=$1`, [U.para])
await expectRows('suspended paralegal loses case access', U.para, 'select * from public.cases', 0)
await db.query(`update public.organization_members set status='active' where user_id=$1`, [U.para])
await db.query(`update public.profiles set status='suspended' where id=$1`, [U.para])
await expectRows('suspended profile loses case access', U.para, 'select * from public.cases', 0)
await db.query(`update public.profiles set status='active' where id=$1`, [U.para])

console.log('\nActivity logs')
const log = await expectAllowed('paralegal logs on their case', U.para, `insert into public.activity_logs (organization_id, case_id, actor_id, action) values ('${ORG}','${C1}','${U.owner}','case.viewed') returning actor_id`)
if (log) log.rows[0].actor_id === U.para ? ok('actor forced to caller') : bad('actor spoofed')
await expectDenied('paralegal cannot log on a case they cannot read', U.para, `insert into public.activity_logs (organization_id, case_id, action) values ('${ORG}','${C2}','x')`)
await expectDenied('cannot log a case under the wrong org', U.otherOrgAdmin, `insert into public.activity_logs (organization_id, case_id, action) values ('${ORG2}','${C1}','x')`)
await expectDenied('logs are append-only (update)', U.admin, `update public.activity_logs set action='edited'`)
await expectDenied('logs are append-only (delete)', U.admin, `delete from public.activity_logs`)
await expectRows('outsider reads no logs', U.outsider, 'select * from public.activity_logs', 0)


console.log('\nPhase 2a: roles and permissions')
await expectRows('new org got default role permissions', U.admin, `select * from public.role_permissions where organization_id='${ORG}' and role='attorney' and permission='cases.create'`, 1)
await expectRows('catalog readable: 8 roles', U.member, 'select * from public.roles', 8)
await expectDenied('nobody can add a permission to the catalog', U.admin, `insert into public.permissions (key, category, description) values ('members.manage','x','x')`)
await expectDenied('nobody can edit the roles catalog', U.owner, `update public.roles set is_admin=true where key='member'`)
await expectRows('outsider reads no role permissions', U.outsider, 'select * from public.role_permissions', 0)
await expectAllowed('intake specialist opens a matter', U.intake, `insert into public.cases (organization_id, case_number, case_type) values ('${ORG}','KL-I1','Lemon Law')`)
await expectRows('intake sees only the matter they opened', U.intake, 'select case_number from public.cases', 1)
await expectRows('IT admin sees no matters', U.itAdmin, 'select * from public.cases', 0)
await expectDenied('IT admin cannot open a matter', U.itAdmin, `insert into public.cases (organization_id, case_number, case_type) values ('${ORG}','KL-IT','Lemon Law')`)
await expectDenied('IT admin cannot grant themselves cases.view_all', U.itAdmin, `insert into public.role_permissions (organization_id, role, permission) values ('${ORG}','it_admin','cases.view_all')`)
await expectDenied('member cannot grant permissions', U.member, `insert into public.role_permissions (organization_id, role, permission) values ('${ORG}','member','cases.create')`)
await expectDenied('admin cannot add rows for the admin role', U.admin, `insert into public.role_permissions (organization_id, role, permission) values ('${ORG}','admin','cases.create')`)
await expectDenied('other-org admin cannot change Knight permissions', U.otherOrgAdmin, `insert into public.role_permissions (organization_id, role, permission) values ('${ORG}','member','cases.view_all')`)
await expectDenied('other-org admin cannot revoke Knight permissions', U.otherOrgAdmin, `delete from public.role_permissions where organization_id='${ORG}'`)
await expectDenied('paralegal cannot open a matter by default', U.para, `insert into public.cases (organization_id, case_number, case_type) values ('${ORG}','KL-P1','Lemon Law')`)
const g = await expectAllowed('admin grants cases.create to paralegals', U.admin, `insert into public.role_permissions (organization_id, role, permission, granted_by) values ('${ORG}','paralegal','cases.create','${U.owner}') returning granted_by`)
if (g) g.rows[0].granted_by === U.admin ? ok('granted_by forced to caller') : bad('granted_by spoofed')
await expectAllowed('paralegal can now open a matter', U.para, `insert into public.cases (organization_id, case_number, case_type) values ('${ORG}','KL-P2','Lemon Law')`)
await expectAllowed('admin revokes it again', U.admin, `delete from public.role_permissions where organization_id='${ORG}' and role='paralegal' and permission='cases.create'`)
await expectDenied('paralegal is blocked again', U.para, `insert into public.cases (organization_id, case_number, case_type) values ('${ORG}','KL-P3','Lemon Law')`)
await expectRows('grant and revoke were audited', U.admin, `select * from public.activity_logs where action like 'role_permission.%'`, 2)
await expectAllowed('admin grants cases.view_all to operations', U.admin, `insert into public.role_permissions (organization_id, role, permission) values ('${ORG}','operations_manager','cases.view_all')`)
await expectRows('paralegal still sees only assigned matters', U.para, `select * from public.cases where case_number in ('KL-1','KL-2')`, 1)

console.log('\nPhase 2a: last owner')
await expectDenied('super admin cannot demote the last owner', U.superA, `update public.organization_members set role='admin' where user_id='${U.owner}' and organization_id='${ORG}'`)
await expectDenied('super admin cannot remove the last owner', U.superA, `delete from public.organization_members where user_id='${U.owner}' and organization_id='${ORG}'`)
await expectDenied('super admin cannot suspend the last owner', U.superA, `update public.organization_members set status='suspended' where user_id='${U.owner}' and organization_id='${ORG}'`)
await expectAllowed('owner promotes a second owner', U.owner, `update public.organization_members set role='owner' where user_id='${U.admin}' and organization_id='${ORG}'`)
await expectAllowed('with two owners, one can be demoted', U.admin, `update public.organization_members set role='admin' where user_id='${U.owner}' and organization_id='${ORG}'`)
await expectDenied('now the remaining owner is protected', U.superA, `delete from public.organization_members where user_id='${U.admin}' and organization_id='${ORG}'`)
await db.query(`update public.organization_members set role='owner' where user_id=$1 and organization_id=$2`, [U.owner, ORG])
await db.query(`update public.organization_members set role='admin' where user_id=$1 and organization_id=$2`, [U.admin, ORG])
try {
  await db.query(`insert into public.organizations (id, name, slug) values ('10000000-0000-0000-0000-0000000000ff','Temp','temp')`)
  await db.query(`insert into public.organization_members (organization_id,user_id,role,status) values ('10000000-0000-0000-0000-0000000000ff',$1,'owner','active')`, [U.outsider])
  await db.query(`delete from public.organizations where id='10000000-0000-0000-0000-0000000000ff'`)
  ok('deleting an organization still cascades past the owner guard')
} catch (e) { bad('org delete blocked by owner guard', e.message) }


console.log('\nPhase 2b: clients')
const cl = await expectAllowed('intake creates a client', U.intake, `insert into public.clients (organization_id, display_name, email) values ('${ORG}','Angela Foster','angela@example.com') returning id, created_by`)
const CL1 = cl?.rows[0].id
if (cl) cl.rows[0].created_by === U.intake ? ok('client created_by forced') : bad('client created_by')
await expectDenied('invalid client email rejected', U.intake, `insert into public.clients (organization_id, display_name, email) values ('${ORG}','X','not-an-email')`)
const cl2 = await db.query(`insert into public.clients (organization_id, display_name) values ($1,'Robert Kim') returning id`, [ORG])
const CL2 = cl2.rows[0].id
await expectRows('paralegal cannot see an unlinked client', U.para, `select * from public.clients where id=$1`, 0, [CL2])
await expectRows('intake (clients.view_all) sees all clients', U.intake, `select * from public.clients where organization_id='${ORG}'`, 2)
await expectRows('IT admin sees no clients', U.itAdmin, 'select * from public.clients', 0)
await expectRows('other-org admin sees no Knight clients', U.otherOrgAdmin, 'select * from public.clients', 0)
await expectDenied('attorney cannot link a client they cannot see', U.atty, `update public.cases set client_id=$1 where id='${C1}'`, [CL2])
await expectAllowed('admin links the client to KL-1', U.admin, `update public.cases set client_id=$1 where id='${C1}'`, [CL2])
await expectRows('paralegal now sees the client of their matter', U.para, `select * from public.clients where id=$1`, 1, [CL2])
await expectDenied('a matter cannot point at another org client', U.superA, `update public.cases set client_id=$1 where id='${CX}'`, [CL2])

console.log('\nPhase 2b: vehicles and timeline')
const v = await expectAllowed('editor adds a vehicle (spoofed org ignored)', U.para, `insert into public.vehicles (organization_id, case_id, year, make, model, vin) values ('${ORG2}','${C1}',2022,'Ford','F-150','1FTFW1E50NFA00001') returning organization_id`)
if (v) v.rows[0].organization_id === ORG ? ok('vehicle organization taken from the matter') : bad('vehicle org spoofed')
await expectDenied('viewer cannot add a vehicle', U.member, `insert into public.vehicles (case_id, make) values ('${C1}','Kia')`)
await expectDenied('invalid VIN rejected', U.para, `insert into public.vehicles (case_id, vin) values ('${C1}','SHORTVIN')`)
await expectDenied('editor cannot add a vehicle to a matter they are not on', U.para, `insert into public.vehicles (case_id, make) values ('${C2}','Kia')`)
await expectRows('outsider sees no vehicles', U.outsider, 'select * from public.vehicles', 0)
await expectDenied('a vehicle cannot move to another matter', U.para, `update public.vehicles set case_id='${C2}' where case_id='${C1}'`)
await expectAllowed('editor adds a timeline event', U.para, `insert into public.case_events (case_id, event_date, event_type, title) values ('${C1}','2026-11-02','repair','Third repair attempt')`)
await expectDenied('viewer cannot add a timeline event', U.member, `insert into public.case_events (case_id, event_date, event_type, title) values ('${C1}','2026-11-02','repair','x')`)

console.log('\nPhase 2b: documents and AI search')
const d1 = await expectAllowed('editor uploads a document (ingest fields reset)', U.para, `insert into public.documents (case_id, title, storage_bucket, storage_path, ingest_status, extracted) values ('${C1}','Repair order','legal-documents','${ORG}/${C1}/ro.pdf','embedded','{"x":1}') returning id, ingest_status, extracted`)
const D1 = d1?.rows[0].id
if (d1) (d1.rows[0].ingest_status === 'not_started' && JSON.stringify(d1.rows[0].extracted) === '{}') ? ok('server-only document fields cannot be set by users') : bad('ingest spoofed', d1.rows[0])
await expectDenied('storage path must match the matter', U.para, `insert into public.documents (case_id, title, storage_bucket, storage_path) values ('${C1}','x','legal-documents','${ORG}/${C2}/x.pdf')`)
await expectDenied('a user cannot mark a document approved', U.para, `update public.documents set status='approved' where id=$1`, [D1])
await expectDenied('viewer cannot upload', U.member, `insert into public.documents (case_id, title) values ('${C1}','x')`)
await expectDenied('IT admin cannot add firm knowledge', U.itAdmin, `insert into public.documents (organization_id, title, kind) values ('${ORG}','Policy','knowledge')`)
const kd = await expectAllowed('operations manager adds firm knowledge', U.admin, `insert into public.documents (organization_id, title, kind) values ('${ORG}','Lemon law playbook','knowledge') returning id`)
await expectRows('IT admin reads firm knowledge only', U.itAdmin, 'select * from public.documents', 1)
const d2 = await db.query(`insert into public.documents (organization_id, case_id, title) values ($1,$2,'KL-2 memo') returning id`, [ORG, C2])
const dx = await db.query(`insert into public.documents (organization_id, case_id, title) values ($1,$2,'Other firm memo') returning id`, [ORG2, CX])
await db.query(`insert into public.document_chunks (organization_id, case_id, document_id, chunk_index, content, embedding) values
  ($1, null, $2, 0, 'repair attempts on the transmission', '{1,0,0}'),
  ($1, null, $3, 0, 'privileged strategy memo for KL-2', '{1,0,0}'),
  ($1, null, $4, 0, 'firm playbook: lemon law presumption', '{0.9,0.1,0}'),
  ($1, null, $5, 0, 'other firm secret', '{1,0,0}')`, [ORG2, D1, d2.rows[0].id, kd?.rows[0].id, dx.rows[0].id])
const sc = await db.query(`select organization_id, case_id from public.document_chunks where document_id=$1`, [D1])
sc.rows[0].organization_id === ORG && sc.rows[0].case_id === C1 ? ok('chunk org/matter taken from the document') : bad('chunk scope', sc.rows[0])
await expectRows('paralegal search: own matter + firm knowledge only', U.para, `select * from public.match_document_chunks('{1,0,0}', 10)`, 2)
await expectRows('attorney search excludes KL-2 they are not on', U.atty, `select * from public.match_document_chunks('{1,0,0}', 10) where content like '%KL-2%'`, 0)
await expectRows('admin search sees all Knight chunks, not other firm', U.admin, `select * from public.match_document_chunks('{1,0,0}', 10)`, 3)
await expectRows('outsider search returns nothing', U.outsider, `select * from public.match_document_chunks('{1,0,0}', 10)`, 0)
await expectDenied('anon cannot search', null, `select * from public.match_document_chunks('{1,0,0}', 10)`)
await expectDenied('users cannot write chunks', U.para, `insert into public.document_chunks (document_id, chunk_index, content) values ('${D1}', 5, 'injected')`)

console.log('\nPhase 2b: tasks')
const t = await expectAllowed('attorney assigns a task to the viewer on KL-1', U.atty, `insert into public.tasks (case_id, title, assignee_id, source) values ('${C1}','Request service records','${U.member}','ai_agent') returning id, source`)
const T1 = t?.rows[0].id
if (t) t.rows[0].source === 'manual' ? ok('task source forced') : bad('task source spoofed')
await expectDenied('cannot assign someone without access to the matter', U.atty, `insert into public.tasks (case_id, title, assignee_id) values ('${C1}','x','${U.intake}')`)
await expectDenied('cannot assign an outsider', U.atty, `insert into public.tasks (case_id, title, assignee_id) values ('${C1}','x','${U.outsider}')`)
const done = await expectAllowed('assignee marks the task done', U.member, `update public.tasks set status='done' where id=$1 returning completed_at`, [T1])
if (done) done.rows[0].completed_at ? ok('completed_at set') : bad('completed_at missing')
await expectDenied('assignee cannot rename the task', U.member, `update public.tasks set title='renamed' where id=$1`, [T1])
await expectDenied('assignee cannot reassign the task', U.member, `update public.tasks set assignee_id='${U.atty}' where id=$1`, [T1])
await expectRows('outsider sees no tasks', U.outsider, 'select * from public.tasks', 0)

console.log('\nPhase 2b: communications need human approval')
const c1 = await expectAllowed('paralegal drafts a client email', U.para, `insert into public.communications (case_id, subject, body, to_address) values ('${C1}','Service records','Please send your records','client@example.com') returning id`)
const M1 = c1?.rows[0].id
await expectDenied('cannot create a message as approved', U.para, `insert into public.communications (case_id, subject, status) values ('${C1}','x','approved')`)
await expectDenied('cannot create a message as sent', U.para, `insert into public.communications (case_id, subject, status) values ('${C1}','x','sent')`)
await expectDenied('viewer cannot draft', U.member, `insert into public.communications (case_id, subject) values ('${C1}','x')`)
const req = await expectAllowed('paralegal requests approval', U.para, `update public.communications set status='pending_approval' where id=$1 returning approval_id`, [M1])
const A1 = req?.rows[0].approval_id
A1 ? ok('approval created and linked') : bad('no approval created')
await expectRows('approval requested_by is the paralegal', U.admin, `select * from public.approvals where id=$1 and requested_by='${U.para}' and status='pending' and kind='communication'`, 1, [A1])
await expectRows('lead attorney was notified', U.atty, `select * from public.notifications where entity_id=$1 and type='approval.requested'`, 1, [A1])
await expectRows('viewer was not notified', U.member, `select * from public.notifications where entity_id=$1`, 0, [A1])
await expectRows('requester was not notified of own request', U.para, `select * from public.notifications where entity_id=$1`, 0, [A1])
await expectDenied('content is locked while pending', U.para, `update public.communications set body='changed after review' where id=$1`, [M1])
await expectDenied('paralegal cannot set the message to sent', U.para, `update public.communications set status='sent' where id=$1`, [M1])
await expectDenied('viewer cannot decide', U.member, `update public.approvals set status='approved' where id=$1`, [A1])
await expectDenied('other-org admin cannot decide', U.otherOrgAdmin, `update public.approvals set status='approved' where id=$1`, [A1])
await expectDenied('requester cannot approve own request', U.para, `update public.approvals set status='approved' where id=$1`, [A1])
await expectDenied('nobody can rewrite the payload', U.atty, `update public.approvals set payload='{"body":"evil"}' where id=$1`, [A1])
const dec = await expectAllowed('lead attorney approves', U.atty, `update public.approvals set status='approved', decided_by='${U.owner}', decision_note='OK to send' where id=$1 returning decided_by`, [A1])
if (dec) dec.rows[0].decided_by === U.atty ? ok('decided_by forced to the approver') : bad('decided_by spoofed')
await expectRows('message is now approved', U.para, `select * from public.communications where id=$1 and status='approved' and approval_id=$2`, 1, [M1, A1])
await expectRows('requester was notified of the decision', U.para, `select * from public.notifications where entity_id=$1 and type='approval.approved'`, 1, [A1])
await expectDenied('a decided approval cannot be decided again', U.atty, `update public.approvals set status='rejected' where id=$1`, [A1])
await db.exec('reset role')
await as(U.atty, () => db.query(`update public.approvals set decided_by='${U.member}', decision_note='tampered' where id=$1`, [A1])).catch(() => {})
const tamper = await db.query(`select decided_by, decision_note from public.approvals where id=$1`, [A1])
tamper.rows[0].decided_by === U.atty && tamper.rows[0].decision_note === 'OK to send' ? ok('decision record cannot be altered') : bad('decision altered', tamper.rows[0])
await expectDenied('approved content is still locked', U.para, `update public.communications set body='x' where id=$1`, [M1])
await expectDenied('only the sending service marks sent', U.atty, `update public.communications set status='sent' where id=$1`, [M1])
await expectDenied('approvals cannot be deleted', U.admin, `delete from public.approvals where id=$1`, [A1])
const back = await expectAllowed('back to draft to edit', U.para, `update public.communications set status='draft' where id=$1 returning approval_id`, [M1])
if (back) back.rows[0].approval_id === null ? ok('old approval no longer applies') : bad('stale approval kept')
await expectAllowed('editing a draft is allowed', U.para, `update public.communications set body='Updated text' where id=$1`, [M1])
const r2 = await expectAllowed('request again', U.para, `update public.communications set status='pending_approval' where id=$1 returning approval_id`, [M1])
await expectAllowed('withdraw by moving back to draft', U.para, `update public.communications set status='draft' where id=$1`, [M1])
await expectRows('withdrawn request is cancelled', U.para, `select * from public.approvals where id=$1 and status='cancelled'`, 1, [r2?.rows[0].approval_id])
const r3 = await expectAllowed('request a third time', U.para, `update public.communications set status='pending_approval' where id=$1 returning approval_id`, [M1])
await expectAllowed('requester cancels on the approval itself', U.para, `update public.approvals set status='cancelled' where id=$1`, [r3?.rows[0].approval_id])
await expectRows('message went back to draft', U.para, `select * from public.communications where id=$1 and status='draft' and approval_id is null`, 1, [M1])
const c2 = await expectAllowed('attorney drafts and requests approval', U.atty, `insert into public.communications (case_id, subject, body, status) values ('${C1}','Demand','We demand repurchase','pending_approval') returning approval_id`)
await expectDenied('attorney cannot approve their own request', U.atty, `update public.approvals set status='approved' where id=$1`, [c2?.rows[0].approval_id])
await expectAllowed('admin rejects it', U.admin, `update public.approvals set status='rejected' where id=$1`, [c2?.rows[0].approval_id])
await expectRows('rejected message returns to draft', U.atty, `select * from public.communications where approval_id is null and subject='Demand' and status='draft'`, 1)
await expectDenied('a forged approval cannot approve a message', U.para, `insert into public.approvals (organization_id, case_id, kind, title, entity_type, entity_id, status) values ('${ORG}','${C1}','communication','x','communication','${M1}','approved')`)

console.log('\nPhase 2b: document approval')
const dd = await expectAllowed('paralegal submits a draft document for approval', U.para, `insert into public.documents (case_id, title, kind, status, content) values ('${C1}','Demand letter','draft','pending_approval','Dear Ford...') returning id, approval_id`)
if (dd) dd.rows[0].approval_id ? ok('document approval created') : bad('no document approval')
await expectDenied('pending document content is locked', U.para, `update public.documents set content='edited' where id=$1`, [dd?.rows[0].id])
await expectAllowed('attorney approves the document', U.atty, `update public.approvals set status='approved' where id=$1`, [dd?.rows[0].approval_id])
await expectRows('document is approved', U.para, `select * from public.documents where id=$1 and status='approved'`, 1, [dd?.rows[0].id])

console.log('\nPhase 2b: notifications')
await expectDenied('users cannot create notifications', U.admin, `insert into public.notifications (organization_id, user_id, type, title) values ('${ORG}','${U.member}','phish','Click here')`)
await expectRows('users see only their own notifications', U.para, `select * from public.notifications where user_id <> '${U.para}'`, 0)
await expectAllowed('mark own notification read', U.atty, `update public.notifications set read_at=now() where user_id='${U.atty}'`)
await expectDenied('cannot rewrite a notification', U.atty, `update public.notifications set link='/evil' where user_id='${U.atty}'`)
await expectDenied('cannot mark someone else\'s notification', U.para, `update public.notifications set read_at=now() where user_id='${U.atty}'`)


console.log('\nPhase 2c: AI conversations')
await expectDenied('member (no ai.use) cannot start a conversation', U.member, `insert into public.ai_conversations (organization_id, title) values ('${ORG}','x')`)
const conv = await expectAllowed('paralegal starts a matter conversation (owner spoof ignored)', U.para, `insert into public.ai_conversations (organization_id, case_id, user_id, title) values ('${ORG}','${C1}','${U.atty}','Repair history') returning id, user_id`)
const CV = conv?.rows[0].id
if (conv) conv.rows[0].user_id === U.para ? ok('conversation owner forced') : bad('conversation owner spoofed')
await expectDenied('cannot start a conversation on a matter you cannot read', U.para, `insert into public.ai_conversations (organization_id, case_id) values ('${ORG}','${C2}')`)
await expectRows('attorney cannot read the paralegal conversation', U.atty, 'select * from public.ai_conversations where id=$1', 0, [CV])
await expectRows('admin cannot read the paralegal conversation', U.admin, 'select * from public.ai_conversations where id=$1', 0, [CV])
await expectAllowed('paralegal adds their own message', U.para, `insert into public.ai_messages (conversation_id, role, text_content) values ($1,'user','Summarize the repair attempts')`, [CV])
await expectDenied('paralegal cannot forge an assistant message', U.para, `insert into public.ai_messages (conversation_id, role, text_content) values ($1,'assistant','I approve this')`, [CV])
await expectDenied('attorney cannot write into the paralegal conversation', U.atty, `insert into public.ai_messages (conversation_id, role, text_content) values ($1,'user','x')`, [CV])
const am = await db.query(`insert into public.ai_messages (conversation_id, role, text_content) values ($1,'assistant','Three repair attempts...') returning id`, [CV])
await expectAllowed('owner rates the assistant answer', U.para, `update public.ai_messages set feedback=1, feedback_note='accurate' where id=$1`, [am.rows[0].id])
await expectDenied('owner cannot edit the assistant answer', U.para, `update public.ai_messages set text_content='edited' where id=$1`, [am.rows[0].id])
await db.query(`delete from public.case_members where case_id=$1 and user_id=$2`, [C1, U.para])
await expectRows('removed from the matter, the conversation disappears', U.para, 'select * from public.ai_messages where conversation_id=$1', 0, [CV])
await db.query(`insert into public.case_members (case_id, user_id, role) values ($1,$2,'editor')`, [C1, U.para])
await expectRows('re-added, it is back', U.para, 'select * from public.ai_messages where conversation_id=$1', 2, [CV])

console.log('\nPhase 2c: AI runs, cost and usage')
await expectDenied('users cannot write AI runs', U.para, `insert into public.ai_runs (organization_id, model) values ('${ORG}','claude-opus-5-5')`)
const run = await db.query(`insert into public.ai_runs (organization_id, user_id, conversation_id, model, input_tokens, output_tokens, cache_read_tokens, status)
  values ($1,$2,$3,'claude-opus-5-5',1000000,100000,1000000,'running') returning id`, [ORG, U.para, CV])
await db.query(`update public.ai_runs set status='succeeded' where id=$1`, [run.rows[0].id])
await db.query(`update public.ai_runs set status='succeeded', latency_ms=10 where id=$1`, [run.rows[0].id])
const cost = await db.query(`select cost_usd::text c from public.ai_runs where id=$1`, [run.rows[0].id])
cost.rows[0].c === '6.200000' ? ok('cost computed from pricing ($4 + $2 + $0.20)') : bad('cost', cost.rows[0])
const usage = await db.query(`select requests, cost_usd::text c from public.ai_usage where user_id=$1`, [U.para])
usage.rows.length === 1 && usage.rows[0].requests === 1 && usage.rows[0].c === '6.200000' ? ok('usage rolled up once') : bad('usage rollup', usage.rows)
await expectRows('paralegal sees own run', U.para, 'select * from public.ai_runs', 1)
await expectRows('attorney does not see it', U.atty, 'select * from public.ai_runs', 0)
await expectRows('IT admin (ai_usage.view) sees org usage', U.itAdmin, 'select * from public.ai_usage', 1)
await expectRows('outsider sees no usage', U.outsider, 'select * from public.ai_usage', 0)
await expectDenied('admin cannot change model pricing', U.admin, `update public.ai_model_pricing set input_per_mtok=0`)
await expectAllowed('super admin can change model pricing', U.superA, `update public.ai_model_pricing set active=true where model='claude-opus-5-5'`)

console.log('\nPhase 2c: agents and runs')
await expectDenied('paralegal cannot configure agents', U.para, `insert into public.agents (organization_id, key, name, system_prompt) values ('${ORG}','intake','Intake','x')`)
const ag = await expectAllowed('admin configures an agent', U.admin, `insert into public.agents (organization_id, key, name, system_prompt, enabled) values ('${ORG}','case_review','Case Review Agent','Review the matter.', true) returning id`)
const AG = ag?.rows[0].id
const off = await db.query(`insert into public.agents (organization_id, key, name, system_prompt, enabled) values ($1,'drafting','Drafting','x',false) returning id`, [ORG])
const ver = await expectAllowed('prompt change bumps the version', U.admin, `update public.agents set system_prompt='Review the matter carefully.', version=99 where id=$1 returning version`, [AG])
if (ver) ver.rows[0].version === 2 ? ok('agent version is 2') : bad('agent version', ver.rows[0].version)
await expectRows('agent change audited (changed columns only)', U.admin, `select * from public.activity_logs where action='agents.update' and details->'changed' ? 'system_prompt'`, 1)
const ex = await expectAllowed('paralegal requests a run (status spoof ignored)', U.para, `insert into public.agent_executions (organization_id, agent_id, case_id, idempotency_key, status, output) values ('${ORG}',$1,'${C1}','para-run-0001','succeeded','{"forged":true}') returning id, status, output, agent_version`, [AG])
const EX = ex?.rows[0].id
if (ex) ex.rows[0].status === 'queued' && ex.rows[0].output === null && ex.rows[0].agent_version === 2 ? ok('run starts queued with the current agent version') : bad('run spoofed', ex.rows[0])
await expectDenied('same idempotency key is rejected', U.para, `insert into public.agent_executions (organization_id, agent_id, case_id, idempotency_key) values ('${ORG}',$1,'${C1}','para-run-0001')`, [AG])
await expectDenied('cannot run on a matter you cannot read', U.para, `insert into public.agent_executions (organization_id, agent_id, case_id, idempotency_key) values ('${ORG}',$1,'${C2}','para-run-0002')`, [AG])
await expectDenied('member (no agents.run) cannot run agents', U.member, `insert into public.agent_executions (organization_id, agent_id, idempotency_key) values ('${ORG}',$1,'member-run-01')`, [AG])
await expectDenied('a disabled agent cannot run', U.para, `insert into public.agent_executions (organization_id, agent_id, idempotency_key) values ('${ORG}',$1,'para-run-0003')`, [off.rows[0].id])
await expectDenied('user cannot mark a run succeeded', U.para, `update public.agent_executions set status='succeeded' where id=$1`, [EX])
await expectDenied('user cannot write run output', U.para, `update public.agent_executions set output='{"x":1}' where id=$1`, [EX])
await expectRows('lead attorney sees runs on their matter', U.atty, 'select * from public.agent_executions where id=$1', 1, [EX])
await expectRows('outsider sees no runs', U.outsider, 'select * from public.agent_executions', 0)
await expectAllowed('requester cancels the run', U.para, `update public.agent_executions set status='cancelled' where id=$1`, [EX])
await expectDenied('a cancelled run cannot be restarted', U.para, `update public.agent_executions set status='queued' where id=$1`, [EX])
const wf = await db.query(`insert into public.workflows (organization_id, name, enabled) values ($1,'New intake',true) returning id`, [ORG])
await expectDenied('paralegal cannot create workflows', U.para, `insert into public.workflows (organization_id, name) values ('${ORG}','x')`)
await expectAllowed('paralegal starts a workflow', U.para, `insert into public.workflow_executions (organization_id, workflow_id, idempotency_key) values ('${ORG}',$1,'wf-run-00001')`, [wf.rows[0].id])

console.log('\nPhase 2c: integrations and secrets')
await expectRows('integration catalog readable', U.member, 'select * from public.integrations', 2)
await expectDenied('a secret cannot be stored in plain config', U.itAdmin, `insert into public.integration_connections (organization_id, integration_key, config) values ('${ORG}','salesforce','{"client_secret":"abc"}')`)
const sf = await expectAllowed('IT admin adds Salesforce (status spoof ignored)', U.itAdmin, `insert into public.integration_connections (organization_id, integration_key, config, status) values ('${ORG}','salesforce','{"instance_url":"https://knight.my.salesforce.com"}','connected') returning id, status`)
if (sf) sf.rows[0].status === 'pending_configuration' ? ok('connection starts pending configuration') : bad('status spoofed')
await expectDenied('IT admin cannot claim it is connected', U.itAdmin, `update public.integration_connections set status='connected' where id=$1`, [sf?.rows[0].id])
await expectDenied('paralegal cannot add an org-wide connection', U.para, `insert into public.integration_connections (organization_id, integration_key) values ('${ORG}','netdocuments')`)
await expectRows('members can see org-wide connection status', U.member, 'select * from public.integration_connections', 1)
const nd = await expectAllowed('paralegal connects their own NetDocuments', U.para, `insert into public.integration_connections (organization_id, integration_key, user_id) values ('${ORG}','netdocuments','${U.para}') returning id`)
await expectDenied('personal Salesforce connections are not supported', U.para, `insert into public.integration_connections (organization_id, integration_key, user_id) values ('${ORG}','salesforce','${U.para}')`)
await expectDenied('cannot create a connection for someone else', U.para, `insert into public.integration_connections (organization_id, integration_key, user_id) values ('${ORG}','netdocuments','${U.atty}')`)
await expectRows('attorney cannot see the paralegal personal connection', U.atty, `select * from public.integration_connections where user_id='${U.para}'`, 0)
await db.query(`insert into private.integration_connection_secrets (connection_id, vault_secret_id) values ($1, gen_random_uuid())`, [sf?.rows[0].id])
await expectDenied('secret references are unreachable for users', U.itAdmin, 'select * from private.integration_connection_secrets')
await expectAllowed('disconnecting removes the secret reference', U.itAdmin, `delete from public.integration_connections where id=$1`, [sf?.rows[0].id])
const left = await db.query('select count(*)::int n from private.integration_connection_secrets')
left.rows[0].n === 0 ? ok('secret reference deleted with the connection') : bad('orphaned secret')

console.log('\nPhase 2c: MCP')
await expectDenied('MCP server must use https', U.itAdmin, `insert into public.mcp_servers (organization_id, name, url) values ('${ORG}','Insecure','http://example.com/mcp')`)
const ms = await expectAllowed('IT admin approves an MCP server', U.itAdmin, `insert into public.mcp_servers (organization_id, name, url, enabled, approved_by) values ('${ORG}','Research','https://mcp.example.com/mcp',true,'${U.owner}') returning id, approved_by`)
if (ms) ms.rows[0].approved_by === U.itAdmin ? ok('approver recorded as the caller') : bad('approver spoofed')
const moved = await expectAllowed('changing the URL', U.itAdmin, `update public.mcp_servers set url='https://other.example.com/mcp' where id=$1 returning enabled`, [ms?.rows[0].id])
if (moved) moved.rows[0].enabled === false ? ok('a changed URL needs approval again') : bad('URL change kept approval')
await expectDenied('paralegal cannot add MCP servers', U.para, `insert into public.mcp_servers (organization_id, name, url) values ('${ORG}','x','https://x.example.com')`)
await expectAllowed('IT admin defines a Knight MCP tool', U.itAdmin, `insert into public.mcp_tools (organization_id, name, required_permission, enabled) values ('${ORG}','search_cases','ai.use',true)`)
await expectDenied('paralegal cannot enable tools', U.para, `update public.mcp_tools set enabled=false`)
await expectDenied('users cannot write MCP call history', U.para, `insert into public.mcp_tool_calls (organization_id, tool_name, source, status) values ('${ORG}','search_cases','ai_brain','succeeded')`)
await db.query(`insert into public.mcp_tool_calls (organization_id, tool_name, user_id, source, status) values ($1,'search_cases',$2,'external_client','succeeded'), ($1,'search_cases',$3,'external_client','denied')`, [ORG, U.para, U.atty])
await expectRows('paralegal sees only own MCP calls', U.para, 'select * from public.mcp_tool_calls', 1)
await expectRows('IT admin (audit.view) sees all MCP calls', U.itAdmin, 'select * from public.mcp_tool_calls', 2)

console.log('\nApprovals for other actions')
await expectAllowed('a member can request a general approval', U.para, `insert into public.approvals (organization_id, case_id, kind, title) values ('${ORG}','${C1}','filing','File complaint')`)

console.log('\nStorage: legal-documents')
const b = await db.query(`select public from storage.buckets where id='legal-documents'`)
b.rows[0]?.public === false ? ok('bucket is private') : bad('bucket public', b.rows)
const p1 = `${ORG}/${C1}/repair-order.pdf`, p2 = `${ORG}/${C2}/memo.pdf`
await expectAllowed('paralegal editor uploads to KL-1', U.para, `insert into storage.objects (bucket_id, name) values ('legal-documents', $1)`, [p1])
await expectDenied('viewer cannot upload to KL-1', U.member, `insert into storage.objects (bucket_id, name) values ('legal-documents', $1)`, [`${ORG}/${C1}/x.pdf`])
await expectDenied('paralegal cannot upload to KL-2', U.para, `insert into storage.objects (bucket_id, name) values ('legal-documents', $1)`, [p2])
await expectDenied('upload with org/case mismatch denied', U.otherOrgAdmin, `insert into storage.objects (bucket_id, name) values ('legal-documents', $1)`, [`${ORG2}/${C1}/x.pdf`])
await expectDenied('malformed path denied', U.admin, `insert into storage.objects (bucket_id, name) values ('legal-documents', 'not-a-uuid/x.pdf')`)
await expectDenied('nested path denied', U.admin, `insert into storage.objects (bucket_id, name) values ('legal-documents', $1)`, [`${ORG}/${C1}/a/b.pdf`])
await db.query(`insert into storage.objects (bucket_id, name) values ('legal-documents', $1)`, [p2])
await expectRows('viewer can read KL-1 file', U.member, `select * from storage.objects where bucket_id='legal-documents'`, 1)
await expectRows('admin reads both files', U.admin, `select * from storage.objects where bucket_id='legal-documents'`, 2)
await expectRows('outsider reads no files', U.outsider, `select * from storage.objects`, 0)
await expectRows('other-org admin reads no Knight files', U.otherOrgAdmin, `select * from storage.objects`, 0)
await expectDenied('editor cannot delete files', U.para, `delete from storage.objects where name=$1`, [p1])
await expectDenied('editor cannot overwrite/move files', U.para, `update storage.objects set name=$2 where name=$1`, [p1, p2])
await expectAllowed('org admin deletes a file', U.admin, `delete from storage.objects where name=$1`, [p1])

console.log('\nPhase 3: team administration')
const NEWBIE = '00000000-0000-0000-0000-00000000000c'
await db.query(`insert into auth.users (id, email) values ($1, 'newbie@test.dev')`, [NEWBIE])
const dept = await expectAllowed('admin creates a department', U.admin, `insert into public.departments (organization_id, name) values ('${ORG}','Lemon Law Team') returning id`)
const DEPT = dept?.rows[0]?.id
await expectRows('department creation was audited with the admin as actor', U.admin, `select * from public.activity_logs where action='department.created' and actor_id='${U.admin}'`, 1)
await expectAllowed('admin invites a new user into a department', U.admin, `insert into public.organization_members (organization_id,user_id,role,department_id) values ('${ORG}','${NEWBIE}','paralegal','${DEPT}')`)
await expectRows('invite was audited', U.admin, `select * from public.activity_logs where action='member.invited' and actor_id='${U.admin}' and details->>'user_id'='${NEWBIE}'`, 1)
await expectRows('admin sees the invitee profile', U.admin, `select email from public.profiles where id='${NEWBIE}'`, 1)
await expectRows('non-admin colleague sees the invitee profile (directory)', U.atty, `select email from public.profiles where id='${NEWBIE}'`, 1)
await expectRows('new invitee reads the inviting org name', NEWBIE, 'select name from public.organizations', 1)
await expectRows('new invitee sees no other members', NEWBIE, 'select * from public.organization_members', 1)
await expectAllowed('admin suspends the paralegal', U.admin, `update public.organization_members set status='suspended' where user_id='${U.para}' and organization_id='${ORG}'`)
await expectRows('admin still sees the suspended member profile', U.admin, `select email from public.profiles where id='${U.para}'`, 1)
await expectRows('non-admin colleague no longer sees the suspended profile', U.atty, `select email from public.profiles where id='${U.para}'`, 0)
await expectRows('suspension was audited', U.admin, `select * from public.activity_logs where action='member.status_changed' and details->>'to'='suspended' and details->>'user_id'='${U.para}' and actor_id='${U.admin}'`, 1)
await expectDenied('suspended member cannot reactivate themselves', U.para, `update public.organization_members set status='active' where user_id='${U.para}'`)
await expectAllowed('admin reactivates the paralegal', U.admin, `update public.organization_members set status='active' where user_id='${U.para}' and organization_id='${ORG}'`)
await expectAllowed('admin changes a role', U.admin, `update public.organization_members set role='attorney' where user_id='${NEWBIE}' and organization_id='${ORG}'`)
await expectRows('role change was audited', U.admin, `select * from public.activity_logs where action='member.role_changed' and details->>'to'='attorney' and details->>'user_id'='${NEWBIE}'`, 1)
await expectRows('members cannot read team audit entries', U.member, `select * from public.activity_logs where action like 'member.%' or action like 'department.%'`, 0)
await expectAllowed('admin gives the attorney access to KL-2', U.admin, `insert into public.case_members (organization_id, case_id, user_id, role) values ('${ORG}','${C2}','${U.atty}','viewer')`)
await expectRows('matter access grant was audited on the case', U.admin, `select * from public.activity_logs where action='case_member.added' and case_id='${C2}'`, 1)
await expectAllowed('admin removes the member (viewer on KL-1)', U.admin, `delete from public.organization_members where user_id='${U.member}' and organization_id='${ORG}'`)
const leftover = await db.query(`select count(*)::int n from public.case_members where user_id=$1 and organization_id=$2`, [U.member, ORG])
leftover.rows[0].n === 0 ? ok('removal cleared their matter assignments') : bad('case_members left behind', leftover.rows[0])
await expectRows('removed member sees no cases', U.member, 'select * from public.cases', 0)
await expectRows('removal was audited', U.admin, `select * from public.activity_logs where action='member.removed' and details->>'user_id'='${U.member}'`, 1)
await expectDenied('admin still cannot remove the owner', U.admin, `delete from public.organization_members where user_id='${U.owner}' and organization_id='${ORG}'`)
const tmpCase = await db.query(`insert into public.cases (organization_id, case_number, case_type) values ($1,'KL-DEL','Lemon Law') returning id`, [ORG])
await db.query(`insert into public.case_members (organization_id, case_id, user_id, role) values ($1,$2,$3,'viewer')`, [ORG, tmpCase.rows[0].id, U.atty])
await expectAllowed('deleting a case with members still cascades past the audit trigger', U.admin, `delete from public.cases where case_number='KL-DEL'`)
await expectAllowed('department delete clears member departments', U.admin, `delete from public.departments where id='${DEPT}'`)
const nd3 = await db.query(`select department_id from public.organization_members where user_id=$1`, [NEWBIE])
nd3.rows[0].department_id === null ? ok('member department set to null') : bad("department kept", nd3.rows[0])

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
