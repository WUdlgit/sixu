'use client'

import useChatStore from '@/stores/chat'
import { MessageSquareDashed } from 'lucide-react'

export default function ChatEmpty() {
  const temporary = useChatStore(state => state.isTemporaryConversation)
  return <div className="sixu-eden-chat-empty">
    {temporary ? <MessageSquareDashed className="size-12 text-muted-foreground" /> : <div className="sixu-eden-chat-orb" aria-hidden="true" />}
    <h2>{temporary ? '临时讨论' : '让想法，在这里长出来。'}</h2>
    <p>{temporary ? '这次讨论不会保存到历史记录。' : '带来一个想法，聊出值得写下的东西。'}</p>
  </div>
}
