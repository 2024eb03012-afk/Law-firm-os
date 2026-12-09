export default async function listInquiries() {
  const res = await retoolDb.query(
    `SELECT id::text AS id, 'demo-org' AS organization_id, first_name, last_name, phone, email,
            consultation_type, message, status, source, notes, NULL AS assigned_to,
            converted_case_id::text AS converted_case_id, NULL AS created_by,
            created_at::text AS created_at, updated_at::text AS updated_at
       FROM website_inquiries
       ORDER BY created_at DESC
       LIMIT 200`,
  )
  return { rows: res.data }
}
