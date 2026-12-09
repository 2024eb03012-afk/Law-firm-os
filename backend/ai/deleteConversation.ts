type Params = { conversationId: number }

export default async function deleteConversation(req: { params: Params }) {
  const conversationId = Number(req.params.conversationId)
  if (!conversationId) return { error: 'Conversation ID is required' }
  await retoolDb.query('DELETE FROM conversations WHERE id = $1', [conversationId])
  return { ok: true }
}
