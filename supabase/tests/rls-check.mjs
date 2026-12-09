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
-- Vault and pg_net stand-ins: http_post records the request instead of sending it.
create schema vault; create table vault.decrypted_secrets (name text primary key, decrypted_secret text);
create schema net; create table net.calls (url text, headers jsonb, body jsonb);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}',
                              timeout_milliseconds int default 5000) returns bigint language sql as $$
  insert into net.calls values (url, headers, body) returning 1::bigint $$;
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
const ag = await expectAllowed('admin configures an agent', U.admin, `insert into public.agents (organization_id, key, name, system_prompt, enabled) values ('${ORG}','custom_review','Custom Review Agent','Review the matter.', true) returning id`)
const AG = ag?.rows[0].id
const off = await db.query(`insert into public.agents (organization_id, key, name, system_prompt, enabled) values ($1,'custom_drafting','Drafting','x',false) returning id`, [ORG])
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
await expectAllowed('IT admin configures a Knight MCP tool', U.itAdmin, `update public.mcp_tools set required_permission='ai.use', enabled=true where organization_id='${ORG}' and server_id is null and name='search_cases' returning id`)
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

console.log('\nPhase 11a: core pages')
const n1 = await expectAllowed('attorney creates a case without a number', U.atty, `insert into public.cases (organization_id, case_type, case_number) values ('${ORG}','Lemon Law', '') returning case_number, intake_date`)
const n2 = await expectAllowed('second case gets the next number', U.atty, `insert into public.cases (organization_id, case_type, case_number) values ('${ORG}','Lemon Law', '') returning id, case_number`)
const yr = new Date().getUTCFullYear()
const num1 = n1?.rows[0]?.case_number, num2 = n2?.rows[0]?.case_number
num1 === `KL-${yr}-0001` && num2 === `KL-${yr}-0002` ? ok('case numbers are sequential per organization and year') : bad('unexpected case numbers', { num1, num2 })
n1?.rows[0]?.intake_date ? ok('intake date defaults to today') : bad('intake date missing')
const n3 = await expectAllowed('other organization numbers independently', U.otherOrgAdmin, `insert into public.cases (organization_id, case_type, case_number) values ('${ORG2}','Lemon Law', '') returning case_number`)
n3?.rows[0]?.case_number === `KL-${yr}-0001` ? ok('numbering is per organization') : bad('shared counter', n3?.rows[0])
await expectDenied('nobody can read the case number counters', U.owner, 'select * from private.case_number_counters')
const NC = n2?.rows[0]?.id
await expectRows('case creation was audited with the attorney as actor', U.admin, `select * from public.activity_logs where action='case.created' and case_id='${NC}' and actor_id='${U.atty}'`, 1)

await expectRows('case_list shows the attorney only their matters', U.atty, `select * from public.case_list where organization_id='${ORG}' and id not in (select case_id from public.case_members where user_id='${U.atty}') and lead_attorney_id is distinct from '${U.atty}'`, 0)
await expectRows('case_list shows outsiders nothing', U.outsider, 'select * from public.case_list', 0)
await expectRows('case_list hides other organizations from admins', U.admin, `select * from public.case_list where organization_id='${ORG2}'`, 0)
await expectDenied('anon cannot read case_list', null, 'select * from public.case_list')

await expectAllowed('attorney adds a vehicle', U.atty, `insert into public.vehicles (organization_id, case_id, year, make, model) values ('${ORG}','${NC}',2022,'Tesla','Model Y')`)
await expectRows('case_list carries the vehicle', U.atty, `select * from public.case_list where id='${NC}' and vehicle='2022 Tesla Model Y'`, 1)
await db.query(`update public.cases set updated_at = now() - interval '1 day' where id = $1`, [NC])
await expectAllowed('attorney adds a task on the matter', U.atty, `insert into public.tasks (organization_id, case_id, title, due_date) values ('${ORG}','${NC}','Request repair orders', current_date + 7)`)
const touched = await db.query(`select updated_at > now() - interval '1 hour' as fresh from public.cases where id=$1`, [NC])
touched.rows[0]?.fresh ? ok('task activity bumps the case updated_at') : bad('case not touched', touched.rows[0])
await expectAllowed('attorney adds a timeline event', U.atty, `insert into public.case_events (organization_id, case_id, event_date, event_type, title) values ('${ORG}','${NC}', current_date, 'repair_attempt','Second repair attempt')`)
await expectAllowed('attorney closes the task', U.atty, `update public.tasks set status='done' where case_id='${NC}'`)
await expectRows('task, event and vehicle changes are audited', U.admin, `select * from public.activity_logs where case_id='${NC}' and action in ('task.created','task.updated','event.created','vehicle.created')`, 4)
await expectAllowed('attorney changes the case status', U.atty, `update public.cases set status='active' where id='${NC}'`)
await expectRows('status change was audited with from/to', U.admin, `select * from public.activity_logs where case_id='${NC}' and action='case.updated' and details->>'to_status'='active' and details->>'from_status'='intake'`, 1)
await expectRows('a touch alone is not logged as a case update', U.admin, `select * from public.activity_logs where case_id='${NC}' and action='case.updated'`, 1)
await expectRows('the viewer-level paralegal cannot read the audit of a matter they are not on', U.para, `select * from public.activity_logs where case_id='${NC}'`, 0)
await expectAllowed('admin deletes the matter with its records', U.admin, `delete from public.cases where id='${NC}'`)
await expectRows('deletion was audited at organization level', U.admin, `select * from public.activity_logs where action='case.deleted' and entity_id='${NC}' and case_id is null`, 1)
await expectRows('matter records went with the case', U.admin, `select * from public.tasks where case_id='${NC}'`, 0)
await expectAllowed('explicit case numbers are still accepted', U.atty, `insert into public.cases (organization_id, case_type, case_number) values ('${ORG}','Lemon Law','  IMPORT-77  ') returning case_number`)
await expectRows('explicit numbers are trimmed', U.admin, `select * from public.cases where case_number='IMPORT-77'`, 1)

console.log('\nPhase 6: agent catalog')
const p6BUILT_IN = ['client_intake', 'document_processing', 'case_intelligence', 'legal_research', 'document_drafting', 'client_communication', 'case_review']
const p6InList = p6BUILT_IN.map((k) => `'${k}'`).join(',')
await expectRows('the seven built-in agents are installed and enabled', U.admin, `select * from public.agents where organization_id='${ORG}' and key in (${p6InList}) and enabled`, 7)
await expectRows('every organization gets its own copy', U.otherOrgAdmin, `select * from public.agents where organization_id='${ORG2}' and key in (${p6InList})`, 7)
await expectRows('members cannot see another organization\'s agents', U.atty, `select * from public.agents where organization_id='${ORG2}'`, 0)
await expectDenied('agents can only use tools from the catalog', U.admin, `update public.agents set tools = array['run_sql'] where organization_id='${ORG}' and key='case_review'`)
await expectDenied('paralegal cannot change an agent\'s instructions', U.para, `update public.agents set system_prompt='x' where organization_id='${ORG}' and key='case_review'`)
const p6AgentId = async (key) => (await db.query(`select id from public.agents where organization_id=$1 and key=$2`, [ORG, key])).rows[0].id
const A_CI = await p6AgentId('case_intelligence'), A_COMM = await p6AgentId('client_communication'), A_DRAFT = await p6AgentId('document_drafting')
await expectDenied('oversized run input is rejected', U.atty, `insert into public.agent_executions (organization_id, agent_id, case_id, idempotency_key, input) values ('${ORG}','${A_CI}','${C1}','p6-big-000001', jsonb_build_object('focus', repeat('x', 200000)))`)

console.log('\nPhase 6: worker functions are not reachable from the API')
for (const call of [`private.agent_claim('x', 300, 2)`, `private.agent_checkpoint(gen_random_uuid(), 'x', '{}', 1, 300)`,
  `private.agent_yield(gen_random_uuid(), 'x', '{}', 1)`, `private.agent_fail(gen_random_uuid(), 'x', 'e', true)`,
  `private.agent_complete(gen_random_uuid(), 'x', '{}', '{}', null)`, 'private.kick_agent_worker()', `private.install_default_agents('${ORG}')`]) {
  await expectDenied(`owner cannot call ${call.split('(')[0]}`, U.owner, `select ${call}`)
}
await expectDenied('anon cannot p6Claim runs', null, `select private.agent_claim('x', 300, 2)`)
await expectDenied('users cannot read Vault', U.owner, 'select * from vault.decrypted_secrets')

console.log('\nPhase 6: durable queue')
await db.query(`insert into vault.decrypted_secrets values ('agent_worker_url','https://example.test/functions/v1/agent-worker'), ('agent_worker_secret', $1)`, ['s'.repeat(48)])
const p6Claim = (w) => db.query(`select id, status, lease_owner, attempt from private.agent_claim($1, 300, 5)`, [w])
const p6RunRow = async (id) => (await db.query('select * from public.agent_executions where id=$1', [id])).rows[0]
const p6R1 = await expectAllowed('attorney starts a Case Intelligence run', U.atty, `insert into public.agent_executions (organization_id, agent_id, case_id, idempotency_key, input) values ('${ORG}','${A_CI}','${C1}','p6-run-000001','{"focus":"repairs"}') returning id`)
const R1 = p6R1?.rows[0].id
const p6Kick = await db.query(`select * from net.calls where headers->>'x-knight-worker-secret' = $1`, ['s'.repeat(48)])
p6Kick.rows.length >= 1 ? ok('a new run wakes the worker with the shared secret') : bad('worker was not woken')
const p6C1 = await p6Claim('w1')
p6C1.rows.length === 1 && p6C1.rows[0].id === R1 && p6C1.rows[0].status === 'running' ? ok('worker claims the queued run') : bad('p6Claim', p6C1.rows)
;(await p6Claim('w2')).rows.length === 0 ? ok('a leased run is not claimed twice') : bad('double p6Claim')
const p6CpOther = await db.query(`select private.agent_checkpoint($1, 'w2', '{"v":1}', 1, 300) as ok`, [R1])
p6CpOther.rows[0].ok === false ? ok('a worker without the lease cannot checkpoint') : bad('foreign checkpoint')
const p6CpOwn = await db.query(`select private.agent_checkpoint($1, 'w1', '{"v":1,"turns":1}', 1, 300) as ok`, [R1])
p6CpOwn.rows[0].ok === true && (await p6RunRow(R1)).state.turns === 1 ? ok('the lease holder checkpoints state') : bad('checkpoint')
await expectDenied('the requester cannot advance a running run', U.atty, `update public.agent_executions set status='succeeded' where id='${R1}'`)
const p6F1 = await db.query(`select private.agent_fail($1, 'w1', 'AI provider rate limit reached', true) as s`, [R1])
const p6AfterFail = await p6RunRow(R1)
p6F1.rows[0].s === 'queued' && p6AfterFail.attempt === 1 && new Date(p6AfterFail.next_attempt_at) > new Date() ? ok('a retryable failure is requeued with backoff') : bad('retry', p6AfterFail)
;(await p6Claim('w1')).rows.length === 0 ? ok('the run waits out its backoff') : bad('backoff ignored')
await db.query(`update public.agent_executions set next_attempt_at = now() - interval '1 second' where id=$1`, [R1])
const p6C3 = await p6Claim('w3')
p6C3.rows[0]?.attempt === 1 && (await p6RunRow(R1)).state.turns === 1 ? ok('the retry resumes from the saved state') : bad('resume', p6C3.rows)
await db.query(`update public.agent_executions set lease_expires_at = now() - interval '1 second' where id=$1`, [R1])
const p6C4 = await p6Claim('w4')
p6C4.rows[0]?.id === R1 && p6C4.rows[0].attempt === 2 && p6C4.rows[0].lease_owner === 'w4' ? ok('a run whose worker died is recovered and counted as an attempt') : bad('recovery', p6C4.rows)
await db.query(`update public.agent_executions set lease_expires_at = now() - interval '1 second' where id=$1`, [R1])
await p6Claim('w5')
const p6Dead = await p6RunRow(R1)
p6Dead.status === 'failed' && p6Dead.attempt === 3 && /too many times/.test(p6Dead.error) ? ok('after max attempts the run fails for good') : bad('p6Dead letter', p6Dead)
await expectRows('run start and failure are in the activity log', U.admin, `select * from public.activity_logs where entity_id='${R1}' and action in ('agent.run_requested','agent.run_failed')`, 2)

const p6R2 = await expectAllowed('attorney starts a second run', U.atty, `insert into public.agent_executions (organization_id, agent_id, case_id, idempotency_key) values ('${ORG}','${A_CI}','${C1}','p6-run-000002') returning id`)
const R2 = p6R2?.rows[0].id
await p6Claim('w6')
const p6Y = await db.query(`select private.agent_yield($1, 'w6', '{"v":1,"turns":3}', 3) as ok`, [R2])
const p6Yielded = await p6RunRow(R2)
p6Y.rows[0].ok && p6Yielded.status === 'queued' && p6Yielded.attempt === 0 && p6Yielded.lease_owner === null ? ok('a run out of time is handed back without using an attempt') : bad('yield', p6Yielded)
;(await p6Claim('w7')).rows.some((r) => r.id === R2) ? ok('the handed-back run is picked up on the next pass') : bad('p6Yielded run not reclaimed')
const p6Nf = await db.query(`select private.agent_fail($1, 'w7', 'The answer was longer than this agent''s output limit', false) as s`, [R2])
p6Nf.rows[0].s === 'failed' ? ok('a permanent error fails immediately') : bad('permanent error', p6Nf.rows[0])

console.log('\nPhase 6: drafts always go through approval')
// what the worker's finalize does, step by step: the draft is written as the requester, then the run is completed
async function p6FinishWithDraft(agent, key, worker, insertSql) {
  const r = await as(U.atty, () => db.query(`insert into public.agent_executions (organization_id, agent_id, case_id, idempotency_key, input) values ($1,$2,$3,$4,'{}') returning id`, [ORG, agent, C1, key]))
  const run = r.rows[0].id
  await p6Claim(worker)
  const draft = await as(U.atty, () => db.query(insertSql))
  const approval = draft.rows[0].approval_id
  await db.query(`update public.approvals set requested_via='agent' where id=$1`, [approval])
  const done = await db.query(`select private.agent_complete($1, $2, '{"result":{}}', '{"v":1}', $3) as ok`, [run, worker, approval])
  return { run, approval, draftId: draft.rows[0].id, ok: done.rows[0].ok }
}
const p6M1 = await p6FinishWithDraft(A_COMM, 'p6-comm-00001', 'w8', `insert into public.communications (organization_id, case_id, channel, subject, body, status, ai_generated) values ('${ORG}','${C1}','email','Repair update','Fictional body','pending_approval',true) returning id, approval_id`)
p6M1.ok && p6M1.approval && (await p6RunRow(p6M1.run)).status === 'waiting_approval' ? ok('a drafted message leaves the run waiting for approval') : bad('waiting_approval', p6M1)
await expectRows('the approval records the requester and that an agent drafted it', U.admin, `select * from public.approvals where id='${p6M1.approval}' and requested_by='${U.atty}' and requested_via='agent' and kind='communication'`, 1)
await expectDenied('the requester cannot approve their own agent draft', U.atty, `update public.approvals set status='approved' where id='${p6M1.approval}'`)
await expectDenied('a paralegal without approvals.decide cannot approve it', U.para, `update public.approvals set status='approved' where id='${p6M1.approval}'`)
await expectAllowed('an admin approves the drafted message', U.admin, `update public.approvals set status='approved' where id='${p6M1.approval}'`)
await expectRows('approval finishes the run and records the decision', U.atty, `select * from public.agent_executions where id='${p6M1.run}' and status='succeeded' and state->'decision'->>'status'='approved' and finished_at is not null`, 1)
await expectRows('the message is approved, not sent', U.atty, `select * from public.communications where id='${p6M1.draftId}' and status='approved' and sent_at is null`, 1)

const p6D1 = await p6FinishWithDraft(A_DRAFT, 'p6-draft-0001', 'w9', `insert into public.documents (organization_id, case_id, kind, title, source, content, status, ai_generated) values ('${ORG}','${C1}','draft','Demand letter (draft)','ai','AI-GENERATED DRAFT','pending_approval',true) returning id, approval_id`)
await expectAllowed('an admin rejects the drafted document', U.admin, `update public.approvals set status='rejected', decision_note='Needs the repair dates' where id='${p6D1.approval}'`)
await expectRows('rejection cancels the run', U.atty, `select * from public.agent_executions where id='${p6D1.run}' and status='cancelled' and state->'decision'->>'note'='Needs the repair dates'`, 1)
await expectRows('the rejected document is marked rejected', U.atty, `select * from public.documents where id='${p6D1.draftId}' and status='rejected'`, 1)

const p6M2 = await p6FinishWithDraft(A_COMM, 'p6-comm-00002', 'w10', `insert into public.communications (organization_id, case_id, channel, subject, body, status, ai_generated) values ('${ORG}','${C1}','email','Second update','Fictional body','pending_approval',true) returning id, approval_id`)
await expectAllowed('the requester cancels a run that waits for approval', U.atty, `update public.agent_executions set status='cancelled' where id='${p6M2.run}'`)
await expectRows('cancelling withdraws its approval request', U.admin, `select * from public.approvals where id='${p6M2.approval}' and status='cancelled'`, 1)
await expectRows('and returns the message to draft', U.atty, `select * from public.communications where id='${p6M2.draftId}' and status='draft' and approval_id is null`, 1)
const p6Late = await db.query(`select private.agent_complete($1, 'w10', '{}', '{}', null) as ok`, [p6M2.run])
p6Late.rows[0].ok === false ? ok('a worker cannot complete a run that was cancelled') : bad('completed a cancelled run')
await expectRows('outsiders see none of these runs', U.outsider, `select * from public.agent_executions where organization_id='${ORG}'`, 0)

console.log('\nPhase 11b: document review')
const rd = await expectAllowed('attorney adds a document (review spoof ignored)', U.atty, `insert into public.documents (organization_id, case_id, title, status, review_status, reviewed_by) values ('${ORG}','${C1}','Repair order RO-1','uploaded','reviewed','${U.admin}') returning id, review_status, reviewed_by`)
const RD = rd?.rows[0].id
rd?.rows[0].review_status === 'pending' && rd.rows[0].reviewed_by === null ? ok('new documents start unreviewed') : bad('review spoof', rd?.rows[0])
await expectAllowed('attorney marks it reviewed', U.atty, `update public.documents set review_status='reviewed', reviewed_by='${U.admin}' where id='${RD}'`)
await expectRows('the database records who reviewed it and when', U.atty, `select * from public.documents where id='${RD}' and reviewed_by='${U.atty}' and reviewed_at is not null`, 1)
await expectDenied('a viewer cannot change review status', U.member, `update public.documents set review_status='flagged' where id='${RD}'`)
await expectDenied('an outsider cannot change review status', U.outsider, `update public.documents set review_status='flagged' where id='${RD}'`)
await expectDenied('only known review values are accepted', U.atty, `update public.documents set review_status='approved' where id='${RD}'`)
await expectAllowed('attorney sets it back to pending', U.atty, `update public.documents set review_status='pending' where id='${RD}'`)
await expectRows('pending clears the review time', U.atty, `select * from public.documents where id='${RD}' and reviewed_at is null`, 1)
await expectRows('review changes are in the activity log', U.admin, `select * from public.activity_logs where entity_id='${RD}' and action in ('document.reviewed','document.pending')`, 2)
await expectRows('agent contracts are current for existing organizations', U.admin, `select * from public.agents where organization_id='${ORG}' and key='case_intelligence' and output_schema->'properties' ? 'case_overview'`, 1)

console.log('\nPhase 7: MCP server and client')
await expectRows('every organization gets the ten Knight tools', U.itAdmin, `select * from public.mcp_tools where organization_id='${ORG}' and server_id is null`, 10)
await expectRows('tools that write start disabled', U.itAdmin, `select * from public.mcp_tools where organization_id='${ORG}' and server_id is null and name in ('create_task','update_task','draft_client_email','create_document_draft') and not enabled`, 4)
await expectRows('the email tool is high risk and needs approval', U.itAdmin, `select * from public.mcp_tools where organization_id='${ORG}' and name='draft_client_email' and risk_level='high' and requires_approval and required_permission='communications.draft'`, 1)
await expectRows('another organization gets its own copy', U.otherOrgAdmin, `select * from public.mcp_tools where organization_id='${ORG2}' and server_id is null`, 10)
await expectRows('members cannot see another organization\'s tools', U.para, `select * from public.mcp_tools where organization_id='${ORG2}'`, 0)
await expectDenied('paralegal cannot approve an MCP client', U.para, `insert into public.mcp_clients (organization_id, client_id, name, enabled) values ('${ORG}','client-a','Claude',true)`)
const p7c = await expectAllowed('IT admin approves an MCP client (approver spoof ignored)', U.itAdmin, `insert into public.mcp_clients (organization_id, client_id, name, enabled, approved_by) values ('${ORG}','client-a','Claude',true,'${U.owner}') returning id, approved_by, approved_at, created_by`)
p7c && p7c.rows[0].approved_by === U.itAdmin && p7c.rows[0].approved_at && p7c.rows[0].created_by === U.itAdmin ? ok('approver and creator recorded as the caller') : bad('approver spoofed', p7c?.rows[0])
await expectDenied('an approved entry cannot be re-pointed to another client', U.itAdmin, `update public.mcp_clients set client_id='client-b' where id='${p7c?.rows[0].id}'`)
await expectAllowed('IT admin turns the client off', U.itAdmin, `update public.mcp_clients set enabled=false where id='${p7c?.rows[0].id}'`)
await expectRows('turning it off clears the approval', U.itAdmin, `select * from public.mcp_clients where id='${p7c?.rows[0].id}' and approved_by is null and approved_at is null`, 1)
await expectRows('attorney (mcp.use) can see approved clients', U.atty, `select * from public.mcp_clients where organization_id='${ORG}'`, 1)
await expectRows('a member without MCP access cannot', U.member, `select * from public.mcp_clients`, 0)
await expectRows('another organization cannot', U.otherOrgAdmin, `select * from public.mcp_clients where organization_id='${ORG}'`, 0)
await expectDenied('attorney cannot change client approvals', U.atty, `update public.mcp_clients set enabled=true where id='${p7c?.rows[0].id}'`)
await expectRows('client approvals are in the activity log', U.admin, `select * from public.activity_logs where entity_id='${p7c?.rows[0].id}' and action like 'mcp_clients.%'`, 2)
await expectDenied('users cannot store MCP server tokens', U.itAdmin, `select private.set_mcp_server_secret('${ms?.rows[0].id}', 'a-token-value')`)
await expectDenied('users cannot reinstall tools', U.itAdmin, `select private.install_knight_mcp_tools('${ORG}')`)
await expectDenied('users cannot read MCP server secret references', U.itAdmin, 'select * from private.mcp_server_secrets')
await expectDenied('users cannot record a call as another OAuth client', U.atty, `insert into public.mcp_tool_calls (organization_id, tool_name, source, status, oauth_client_id) values ('${ORG}','search_cases','external_client','succeeded','client-a')`)

console.log('\nPhase 8: Salesforce')
await expectRows('paralegals can read Salesforce records by default', U.para, `select * from public.role_permissions where organization_id='${ORG}' and role='paralegal' and permission in ('crm.view','crm.request_update')`, 2)
await expectRows('members cannot by default', U.member, `select * from public.role_permissions where organization_id='${ORG}' and role='member' and permission like 'crm.%'`, 0)
await expectRows('new organizations get the CRM defaults too', U.otherOrgAdmin, `select * from public.role_permissions where organization_id='${ORG2}' and permission='crm.view'`, 4)
const p8c = await db.query(`insert into public.integration_connections (organization_id, integration_key, status, config) values ($1,'salesforce','connected','{"login_url":"https://acme.my.salesforce.com"}') returning id`, [ORG])
const SFC = p8c.rows[0].id
await expectDenied('connection config cannot hold a secret', U.itAdmin, `update public.integration_connections set config='{"client_secret":"x"}' where id='${SFC}'`)
await expectDenied('users cannot store integration credentials', U.itAdmin, `select private.set_integration_secret('${SFC}', '{"client_id":"a","client_secret":"b"}')`)
await expectDenied('users cannot read OAuth state or PKCE verifiers', U.itAdmin, 'select * from private.integration_oauth_states')
await expectDenied('users cannot claim update jobs', U.itAdmin, 'select * from private.crm_claim_updates(5)')
await expectDenied('users cannot open a Salesforce write approval themselves', U.para, `insert into public.approvals (organization_id, kind, title, payload) values ('${ORG}','salesforce_write','Update Contact','{"object":"Contact"}')`)
await expectDenied('nor disguise one as another kind', U.para, `insert into public.approvals (organization_id, kind, title, entity_type) values ('${ORG}','filing','x','crm_update')`)
await expectDenied('users cannot write update jobs directly', U.para, `insert into public.crm_updates (organization_id, object_name, record_id, changes) values ('${ORG}','Contact','a0D30000001n7PiEAI','{"Email":{"from":null,"to":"x@y.z"}}')`)
await expectDenied('users cannot write the integration log', U.para, `insert into public.integration_logs (organization_id, integration_key, action, status) values ('${ORG}','salesforce','list','succeeded')`)

// What the salesforce function does for a proposal (as the server).
async function p8Propose(label) {
  const u = await db.query(`insert into public.crm_updates (organization_id, connection_id, object_name, record_id, record_label, changes, requested_by)
    values ($1,$2,'Contact','a0D30000001n7PiEAI',$3,'{"Email":{"from":"old@example.com","to":"new@example.com"}}',$4) returning id`, [ORG, SFC, label, U.para])
  const a = await db.query(`insert into public.approvals (organization_id, kind, title, entity_type, entity_id, payload, risk_level, requested_by, requested_via)
    values ($1,'salesforce_write',$2,'crm_update',$3,'{"object":"Contact"}','high',$4,'integration') returning id`, [ORG, `Update Salesforce Contact: ${label}`, u.rows[0].id, U.para])
  await db.query(`update public.crm_updates set approval_id=$1 where id=$2`, [a.rows[0].id, u.rows[0].id])
  return { upd: u.rows[0].id, appr: a.rows[0].id }
}
const p8a = await p8Propose('Jane Fictional')
await expectRows('the requester sees their proposed update', U.para, `select * from public.crm_updates where id='${p8a.upd}' and status='pending_approval'`, 1)
await expectRows('a member without access does not', U.member, `select * from public.crm_updates`, 0)
await expectRows('another organization does not', U.otherOrgAdmin, `select * from public.crm_updates where organization_id='${ORG}'`, 0)
await expectDenied('the requester cannot approve their own Salesforce update', U.para, `update public.approvals set status='approved' where id='${p8a.appr}'`)
await expectDenied('the approval payload cannot be edited', U.atty, `update public.approvals set payload='{"object":"Lead"}' where id='${p8a.appr}'`)
await db.query('delete from net.calls')
await expectAllowed('an attorney approves it', U.atty, `update public.approvals set status='approved' where id='${p8a.appr}'`)
await expectRows('approval queues the update for the worker', U.para, `select * from public.crm_updates where id='${p8a.upd}' and status='queued' and next_attempt_at is not null`, 1)
const p8k = await db.query('select count(*)::int n from net.calls')
p8k.rows[0].n >= 1 ? ok('approval wakes the worker') : bad('worker not woken')
const p8claim = await db.query('select * from private.crm_claim_updates(5)')
p8claim.rows.length === 1 && p8claim.rows[0].status === 'applying' && p8claim.rows[0].attempts === 1 ? ok('the worker claims it with a lease') : bad('claim', p8claim.rows)
const p8again = await db.query('select * from private.crm_claim_updates(5)')
p8again.rows.length === 0 ? ok('a leased update is not claimed twice') : bad('double claim')
const p8b = await p8Propose('John Fictional')
await expectAllowed('an attorney rejects another', U.atty, `update public.approvals set status='rejected' where id='${p8b.appr}'`)
await expectRows('rejection closes it without writing', U.para, `select * from public.crm_updates where id='${p8b.upd}' and status='rejected'`, 1)
const p8d = await p8Propose('Ana Fictional')
await expectAllowed('the requester withdraws a third', U.para, `update public.approvals set status='cancelled' where id='${p8d.appr}'`)
await expectRows('withdrawal cancels it', U.para, `select * from public.crm_updates where id='${p8d.upd}' and status='cancelled'`, 1)
await db.query(`insert into public.integration_logs (organization_id, connection_id, integration_key, user_id, action, status) values ($1,$2,'salesforce',$3,'search','succeeded'), ($1,$2,'salesforce',$4,'list','succeeded')`, [ORG, SFC, U.para, U.atty])
await expectRows('members see only their own Salesforce calls', U.para, `select * from public.integration_logs where organization_id='${ORG}'`, 1)
await expectRows('integration managers see all of them', U.itAdmin, `select * from public.integration_logs where organization_id='${ORG}'`, 2)
await expectRows('another organization sees none', U.otherOrgAdmin, `select * from public.integration_logs where organization_id='${ORG}'`, 0)
await db.query(`update public.integration_connections set last_health_check_at = now() - interval '1 hour' where id=$1`, [SFC])
await db.query('delete from public.agent_executions where status in (\'queued\',\'running\')').catch(() => {})
await db.query(`update public.crm_updates set status='applied', lease_expires_at=null where id=$1`, [p8a.upd])
await db.query('delete from net.calls')
await db.query('select private.kick_agent_worker_if_due()')
const p8h = await db.query('select count(*)::int n from net.calls')
p8h.rows[0].n === 1 ? ok('a stale health check wakes the worker') : bad('health check not due', p8h.rows[0])

console.log('\nGmail integration')
await expectRows('paralegals may send email by default', U.para, `select * from public.role_permissions where organization_id='${ORG}' and role='paralegal' and permission='email.send'`, 1)
await expectRows('plain members may not', U.member, `select * from public.role_permissions where organization_id='${ORG}' and role='member' and permission='email.send'`, 0)
await expectDenied('users cannot create a Gmail connection directly', U.para, `insert into public.email_connections (organization_id, user_id, email_address, status) values ('${ORG}','${U.para}','para@gmail.example','connected')`)
const gc = await db.query(`insert into public.email_connections (organization_id, user_id, email_address, google_subject, scopes, status, connected_at)
  values ($1,$2,'para.gmail@example.com','g-123','{openid,email,https://www.googleapis.com/auth/gmail.send}','connected',now()) returning id`, [ORG, U.para])
const GC = gc.rows[0].id
await db.query(`insert into private.email_connection_tokens (connection_id, refresh_token) values ($1,'v1:abcd1234:iv:ciphertext')`, [GC])
await expectDenied('users cannot change their connection (status/email)', U.para, `update public.email_connections set email_address='ceo@example.com' where id='${GC}'`)
await expectDenied('users cannot read encrypted refresh tokens', U.para, 'select * from private.email_connection_tokens')
await expectDenied('nor OAuth states, PKCE verifiers or nonces', U.para, 'select * from private.gmail_oauth_states')
await expectDenied('users cannot claim sends', U.para, 'select * from private.email_claim_sends(5)')
await expectDenied('users cannot write the email log', U.para, `insert into public.email_logs (organization_id, user_id, event, status) values ('${ORG}','${U.para}','send','succeeded')`)
await expectRows('members see their own Gmail connection', U.para, `select * from public.email_connections where id='${GC}'`, 1)
await expectRows("other members do not see someone else's", U.atty, `select * from public.email_connections where id='${GC}'`, 0)
await expectRows('integration admins see the organization connections', U.itAdmin, `select * from public.email_connections where id='${GC}'`, 1)
await expectRows('another organization does not', U.otherOrgAdmin, `select * from public.email_connections`, 0)

const gdoc = await db.query(`insert into public.documents (organization_id, case_id, title, file_name, mime_type, size_bytes, storage_bucket, storage_path)
  values ($1,$2,'Repair order','repair-order.pdf','application/pdf',2048,'legal-documents',$3) returning id`, [ORG, C1, `${ORG}/${C1}/gmail-ro.pdf`])
const GDOC = gdoc.rows[0].id
const gdoc2 = await db.query(`insert into public.documents (organization_id, case_id, title, file_name, size_bytes, storage_bucket, storage_path)
  values ($1,$2,'Other case file','memo.pdf',100,'legal-documents',$3) returning id`, [ORG, C2, `${ORG}/${C2}/gmail-memo.pdf`])
const ge = await expectAllowed('paralegal composes a Gmail email (server fields spoofed)', U.para,
  `insert into public.communications (case_id, subject, body, to_address, cc_address, bcc_address, send_via, from_address, sender_connection_id, external_message_id, sent_at, attachments, idempotency_key)
   values ('${C1}','Service records','Please send your records','client@example.com','co@example.com','file@example.com','gmail','ceo@example.com','${GC}','forged-id',now(),'[{"document_id":"${GDOC}"}]','compose-0000000000000001')
   returning id, from_address, sender_connection_id, external_message_id, sent_at, attachments`)
const GM = ge?.rows[0]
GM && GM.from_address === null && GM.sender_connection_id === null && GM.external_message_id === null && GM.sent_at === null
  ? ok('sender, Gmail id and sent time cannot be set by the client') : bad('spoofed server fields kept', GM)
GM && GM.attachments.length === 1 && GM.attachments[0].storage_path === `${ORG}/${C1}/gmail-ro.pdf` && GM.attachments[0].size_bytes === 2048
  ? ok('attachments are fixed as snapshots of case documents') : bad('attachment snapshot', GM?.attachments)
await expectDenied('a double-submitted compose is rejected (idempotency key)', U.para,
  `insert into public.communications (case_id, subject, to_address, send_via, idempotency_key) values ('${C1}','Service records','client@example.com','gmail','compose-0000000000000001')`)
await expectDenied('attachments from another case are refused', U.para,
  `insert into public.communications (case_id, subject, to_address, send_via, attachments) values ('${C1}','x','client@example.com','gmail','[{"document_id":"${gdoc2.rows[0].id}"}]')`)
await expectDenied('documents without a stored file cannot be attached', U.para,
  `insert into public.communications (case_id, subject, to_address, send_via, attachments) values ('${C1}','x','client@example.com','gmail','["${D1}"]')`)
await expectDenied('Gmail messages must be outbound email', U.para,
  `insert into public.communications (case_id, subject, to_address, send_via, channel) values ('${C1}','x','+15550100','gmail','sms')`)
await expectDenied("another case editor cannot change the author's Gmail email", U.atty, `update public.communications set to_address='attacker@example.com' where id='${GM?.id}'`)
await expectDenied("nor submit it from the author's mailbox", U.atty, `update public.communications set status='pending_approval' where id='${GM?.id}'`)
await expectDenied('a client cannot set status sent', U.para, `update public.communications set status='sent' where id='${GM?.id}'`)
const ie = await expectAllowed('an attorney without Gmail drafts an email', U.atty, `insert into public.communications (case_id, subject, to_address, send_via) values ('${C1}','Intro','client@example.com','gmail') returning id`)
await expectDenied('approval cannot be requested without a connected Gmail', U.atty, `update public.communications set status='pending_approval' where id='${ie?.rows[0].id}'`)

await db.query('delete from net.calls')
const gr = await expectAllowed('the author requests approval', U.para, `update public.communications set status='pending_approval' where id='${GM?.id}' returning approval_id, from_address, sender_connection_id`)
const GA = gr?.rows[0]?.approval_id
gr?.rows[0]?.from_address === 'para.gmail@example.com' && gr?.rows[0]?.sender_connection_id === GC
  ? ok("the sender is the author's own connected Gmail") : bad('sender', gr?.rows[0])
const gap = await db.query(`select kind, risk_level, payload from public.approvals where id=$1`, [GA])
const gp = gap.rows[0]
gp?.risk_level === 'high' && gp.payload.cc === 'co@example.com' && gp.payload.bcc === 'file@example.com' && gp.payload.from === 'para.gmail@example.com'
  && gp.payload.send_via === 'gmail' && gp.payload.attachments.length === 1 && gp.payload.attachments[0].file_name === 'repair-order.pdf'
  ? ok('the approval shows sender, Cc, Bcc and attachments, as high risk') : bad('approval payload', gp)
await expectDenied('Cc is locked while approval is pending', U.para, `update public.communications set cc_address='extra@example.com' where id='${GM?.id}'`)
await expectDenied('attachments are locked too', U.para, `update public.communications set attachments='[]' where id='${GM?.id}'`)
await expectDenied('the author cannot approve their own email', U.para, `update public.approvals set status='approved' where id='${GA}'`)
await expectDenied('a member without approvals.decide cannot approve', U.member, `update public.approvals set status='approved' where id='${GA}'`)
await expectAllowed('an attorney approves it', U.atty, `update public.approvals set status='approved' where id='${GA}'`)
await expectRows('approval queues the email for sending', U.para, `select * from public.communications where id='${GM?.id}' and status='approved' and next_attempt_at is not null`, 1)
const gk = await db.query('select count(*)::int n from net.calls')
gk.rows[0].n >= 1 ? ok('approval wakes the sender') : bad('worker not woken for email')
await expectDenied('the author cannot mark it sent', U.para, `update public.communications set status='sent' where id='${GM?.id}'`)
const gc1 = await db.query('select id, status, send_attempts from private.email_claim_sends(5)')
gc1.rows.length === 1 && gc1.rows[0].status === 'sending' && gc1.rows[0].send_attempts === 1 ? ok('the sender claims it once') : bad('claim', gc1.rows)
const gc2 = await db.query('select id from private.email_claim_sends(5)')
gc2.rows.length === 0 ? ok('a message being sent is not claimed twice') : bad('double claim', gc2.rows)
await expectDenied('a message being sent cannot be withdrawn', U.para, `update public.communications set status='draft' where id='${GM?.id}'`)
await db.query(`update public.communications set lease_expires_at = now() - interval '1 minute' where id=$1`, [GM?.id])
const gc3 = await db.query('select id from private.email_claim_sends(5)')
const gst = await db.query('select status, send_result_unknown from public.communications where id=$1', [GM?.id])
gc3.rows.length === 0 && gst.rows[0].status === 'failed' && gst.rows[0].send_result_unknown === true
  ? ok('a send with an unknown result is failed, never resent automatically') : bad('stale send', { claimed: gc3.rows, row: gst.rows[0] })
await expectAllowed('the author edits the failed email', U.para, `update public.communications set body='Please send your service records' where id='${GM?.id}'`)
await expectRows('editing needs a fresh approval', U.para, `select * from public.communications where id='${GM?.id}' and status='draft' and approval_id is null and send_result_unknown = false`, 1)

await db.query(`insert into public.email_logs (organization_id, user_id, connection_id, communication_id, event, status, gmail_message_id)
  values ($1,$2,$3,$4,'send','succeeded','18c0ffee'), ($1,$5,null,null,'connected','succeeded',null)`, [ORG, U.para, GC, GM?.id, U.atty])
await expectRows('members see only their own email log', U.para, `select * from public.email_logs where organization_id='${ORG}'`, 1)
await expectRows('integration admins see all of it', U.itAdmin, `select * from public.email_logs where organization_id='${ORG}'`, 2)
await expectRows('another organization sees none', U.otherOrgAdmin, `select * from public.email_logs where organization_id='${ORG}'`, 0)

console.log('\nPhase 12: owner self-approval & website inquiries RLS')
const oa = await expectAllowed('owner drafts an approval request', U.owner,
  `insert into public.approvals (organization_id, case_id, kind, title, risk_level) values ('${ORG}','${C1}','agent_action','Owner check','low') returning id`)
await expectAllowed('owner can approve own request', U.owner, `update public.approvals set status='approved' where id='${oa?.rows[0].id}'`)

const wi = await expectAllowed('org member creates website inquiry', U.para,
  `insert into public.website_inquiries (organization_id, first_name, last_name, phone, email, consultation_type, message)
   values ('${ORG}','Test','Lead','555-0199','lead@example.test','lemon_law_review','Check engine light recurring') returning id`)
const WI1 = wi?.rows[0]?.id
await expectRows('org member reads own org website inquiries', U.atty, `select * from public.website_inquiries where id='${WI1}'`, 1)
await expectAllowed('org member updates inquiry CRM stage', U.para, `update public.website_inquiries set status='qualified', notes='Called client' where id='${WI1}'`)
await expectRows('outsider sees no website inquiries', U.outsider, `select * from public.website_inquiries where id='${WI1}'`, 0)
await expectRows('other org admin sees no website inquiries', U.otherOrgAdmin, `select * from public.website_inquiries where id='${WI1}'`, 0)
await expectDenied('other org admin cannot update website inquiry', U.otherOrgAdmin, `update public.website_inquiries set status='archived' where id='${WI1}'`)
await expectDenied('outsider cannot insert website inquiry into org', U.outsider,
  `insert into public.website_inquiries (organization_id, first_name, last_name, consultation_type, message) values ('${ORG}','Bad','Actor','other_consultation','Spam')`)

console.log('\nCompany Knowledge Base')
const kb = await db.query(`select public from storage.buckets where id='firm-knowledge'`)
kb.rows[0]?.public === false ? ok('knowledge bucket is private') : bad('knowledge bucket', kb.rows)
const kp = `${ORG}/policy-intake.pdf`
await expectAllowed('a knowledge manager uploads a file', U.admin, `insert into storage.objects (bucket_id, name) values ('firm-knowledge', $1)`, [kp])
await expectDenied('a paralegal (view only) cannot upload', U.para, `insert into storage.objects (bucket_id, name) values ('firm-knowledge', $1)`, [`${ORG}/x.pdf`])
await expectDenied('no upload into another organization', U.admin, `insert into storage.objects (bucket_id, name) values ('firm-knowledge', $1)`, [`${ORG2}/x.pdf`])
await expectDenied('nested or malformed paths are refused', U.admin, `insert into storage.objects (bucket_id, name) values ('firm-knowledge', $1)`, [`${ORG}/a/b.pdf`])
await expectRows('members with knowledge.view can read knowledge files', U.para, `select * from storage.objects where bucket_id='firm-knowledge'`, 1)
await expectRows('another organization cannot', U.otherOrgAdmin, `select * from storage.objects where bucket_id='firm-knowledge'`, 0)
await expectRows('outsiders cannot', U.outsider, `select * from storage.objects where bucket_id='firm-knowledge'`, 0)
await expectDenied('knowledge files cannot be overwritten or moved', U.admin, `update storage.objects set name=$2 where name=$1`, [kp, `${ORG}/swapped.pdf`])
await expectDenied('view-only members cannot delete knowledge files', U.para, `delete from storage.objects where name=$1`, [kp])

const kd1 = await expectAllowed('a knowledge manager adds a policy file entry', U.admin, `insert into public.documents (organization_id, title, kind, category, storage_bucket, storage_path, file_name, size_bytes, source)
  values ('${ORG}','Intake policy','knowledge','Firm policies','firm-knowledge','${kp}','policy-intake.pdf',1200,'upload') returning id`)
await expectAllowed('a knowledge manager writes a guideline as text', U.admin, `insert into public.documents (organization_id, title, kind, category, content, source)
  values ('${ORG}','Client call guideline','knowledge','Guidelines','Return client calls within one business day.','manual') returning id`)
await expectAllowed('a knowledge manager adds a link', U.admin, `insert into public.documents (organization_id, title, kind, content, source, source_url)
  values ('${ORG}','DMV lemon law page','knowledge','Text of the page','link','https://www.dmv.ca.gov/portal/lemon-law') returning id`)
await expectDenied('links must be http(s)', U.admin, `insert into public.documents (organization_id, title, kind, source, source_url) values ('${ORG}','x','knowledge','link','javascript:alert(1)')`)
await expectDenied('a paralegal cannot add knowledge', U.para, `insert into public.documents (organization_id, title, kind, content, source) values ('${ORG}','x','knowledge','y','manual')`)
await expectDenied('knowledge files cannot point at another organization', U.admin, `insert into public.documents (organization_id, title, kind, storage_bucket, storage_path) values ('${ORG}','x','knowledge','firm-knowledge','${ORG2}/x.pdf')`)
await expectDenied('knowledge files cannot belong to a case', U.admin, `insert into public.documents (organization_id, case_id, title, storage_bucket, storage_path) values ('${ORG}','${C1}','x','firm-knowledge','${ORG}/y.pdf')`)
await expectDenied('documents cannot name an unknown bucket (server reads files)', U.admin, `insert into public.documents (organization_id, title, kind, storage_bucket, storage_path) values ('${ORG}','x','knowledge','other-bucket','${ORG}/z.pdf')`)
await expectRows('every member with knowledge.view reads the knowledge base', U.para, `select * from public.documents where organization_id='${ORG}' and kind='knowledge' and case_id is null and source in ('manual','link')`, 2)
await expectRows('a removed member reads none of it', U.member, `select * from public.documents where organization_id='${ORG}' and kind='knowledge'`, 0)
await expectRows('another organization reads none of it', U.otherOrgAdmin, `select * from public.documents where organization_id='${ORG}' and kind='knowledge'`, 0)
await db.query(`insert into public.document_chunks (organization_id, document_id, case_id, chunk_index, content) values ($1,$2,null,0,'Intake policy text')`, [ORG, kd1?.rows[0].id])
await expectRows('AI search (as a member) can see knowledge chunks', U.para, `select * from public.document_chunks where document_id='${kd1?.rows[0].id}'`, 1)
await expectRows('another organization cannot', U.otherOrgAdmin, `select * from public.document_chunks where document_id='${kd1?.rows[0].id}'`, 0)
await expectDenied('view-only members cannot delete knowledge', U.para, `delete from public.documents where id=$1`, [kd1?.rows[0].id])
await expectAllowed('a knowledge manager removes an entry', U.admin, `delete from public.documents where id=$1`, [kd1?.rows[0].id])
await expectRows('its AI chunks go with it', U.admin, `select * from public.document_chunks where document_id='${kd1?.rows[0].id}'`, 0)

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
