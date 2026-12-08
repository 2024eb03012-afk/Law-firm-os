// Workspace users (for Settings and role display).
export default async function listUsers() {
  const res = await retoolDb.query('SELECT id, name, email, role, title, active, created_at::text AS created_at FROM users ORDER BY id ASC')
  return { rows: res.data }
}
