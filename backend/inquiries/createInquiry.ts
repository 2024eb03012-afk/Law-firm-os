type Params = {
  firstName: string
  lastName: string
  phone?: string
  email?: string
  consultationType: string
  message: string
  source?: string
}

export default async function createInquiry(req: { params: Params }) {
  const firstName = (req.params.firstName || '').trim()
  const lastName = (req.params.lastName || '').trim()
  const message = (req.params.message || '').trim()
  if (!firstName || !lastName || !message) return { error: 'First name, last name, and message are required' }
  const consultationType = req.params.consultationType === 'other_consultation' ? 'other_consultation' : 'lemon_law_review'
  const res = await retoolDb.query(
    `INSERT INTO website_inquiries (first_name, last_name, phone, email, consultation_type, message, source)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING id::text AS id, 'demo-org' AS organization_id, first_name, last_name, phone, email,
               consultation_type, message, status, source, notes, NULL AS assigned_to,
               converted_case_id::text AS converted_case_id, NULL AS created_by,
               created_at::text AS created_at, updated_at::text AS updated_at`,
    [
      firstName,
      lastName,
      req.params.phone?.trim() || null,
      req.params.email?.trim() || null,
      consultationType,
      message,
      req.params.source?.trim() || 'website_form',
    ],
  )
  return { row: res.data[0] }
}
