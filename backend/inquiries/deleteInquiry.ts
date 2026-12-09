type Params = { id: string }

export default async function deleteInquiry(req: { params: Params }) {
  const id = Number(req.params.id)
  if (!id) return { error: 'Inquiry ID is required' }
  await retoolDb.query('DELETE FROM website_inquiries WHERE id = $1', [id])
  return { ok: true }
}
