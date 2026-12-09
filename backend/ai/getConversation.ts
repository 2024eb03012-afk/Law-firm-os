type Params = { conversationId: number }

export default async function getConversation(req: { params: Params }) {
  const conversationId = Number(req.params.conversationId)
  if (!conversationId) return { error: 'Conversation ID is required' }
  const convRes = await retoolDb.query('SELECT id, case_id, title, created_at FROM conversations WHERE id = $1', [conversationId])
  const conversation = convRes.data[0]
  if (!conversation) return { error: 'Conversation not found' }
  const msgsRes = await retoolDb.query(
    'SELECT id, role, content, sources, created_at FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC',
    [conversationId],
  )
  return { conversation, messages: msgsRes.data }
}
