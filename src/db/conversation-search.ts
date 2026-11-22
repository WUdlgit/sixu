import { getDb } from './index'
import type { Conversation } from './conversations'

export type ConversationSearchResult = Conversation & {
  matchedMessageId?: number | null
  matchedPassage?: string | null
}

export async function searchSavedConversations(query: string): Promise<ConversationSearchResult[]> {
  const db = await getDb()
  return db.select<ConversationSearchResult[]>(`select c.*, m.id as matchedMessageId,
    case when m.id is not null then substr(m.content,
      max(1, instr(lower(m.content), lower($1)) - 28), 120) end as matchedPassage
    from conversations c left join chats m on m.id = (
      select hit.id from chats hit where hit.conversationId = c.id
        and instr(lower(coalesce(hit.content, '')), lower($1)) > 0
      order by hit.createdAt desc, hit.id desc limit 1
    )
    where c.messageCount > 0 and (instr(lower(c.title), lower($1)) > 0 or m.id is not null)
    order by c.isPinned desc, c.updatedAt desc limit 30`, [query.trim().slice(0, 300)])
}
