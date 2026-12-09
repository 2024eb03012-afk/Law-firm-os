type Params = { id: string; status?: string; notes?: string | null; convertedCaseId?: string | null }

export default async function updateInquiry(req: { params: Params }) {
  const id = Number(req.params.id)
  if (!id) return { error: 'Inquiry ID is required' }
  const res = await retoolDb.query(
    `UPDATE website_inquiries
        SET status = COALESCE($2, status),
            notes = CASE WHEN $3::boolean THEN $4 ELSE notes END,
            converted_case_id = COALESCE($5, converted_case_id),
            updated_at = NOW()
      WHERE id = $1
      RETURNING id::text AS id, 'demo-org' AS organization_id, first_name, last_name, phone, email,
                consultation_type, message, status, source, notes, NULL AS assigned_to,
                converted_case_id::text AS converted_case_id, NULL AS created_by,
                created_at::text AS created_at, updated_at::text AS updated_at`,
    [
      id,
      req.params.status ?? null,
      req.params.notes !== undefined,
      req.params.notes?.trim() || null,
      req.params.convertedCaseId ? Number(req.params.convertedCaseId) : null,
    ],
  )
  return { row: res.data[0] }
}
