'use client'

import { useRef, useState } from 'react'
import { History, Plus, Pencil, Sparkles, MessageSquareDashed } from 'lucide-react'
import useChatStore from '@/stores/chat'
import { useSidebarStore } from '@/stores/sidebar'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import { ConversationRenameDialog } from '@/components/sixu/conversation-rename-dialog'
import { SaveAnswerPassage } from '@/components/sixu/save-answer-passage'
import { ConversationHistory } from '@/components/sixu/conversation-history'

export function ChatHeader() {
  const conversations = useChatStore(state => state.conversations)
  const currentId = useChatStore(state => state.currentConversationId)
  const temporary = useChatStore(state => state.isTemporaryConversation)
  const loading = useChatStore(state => state.loading)
  const [rename, setRename] = useState<{id:number;title:string} | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  const current = conversations.find(item => item.id === currentId)
  async function newConversation() {
    if (running.current || loading) return
    running.current = true; setBusy(true); setError('')
    try {
      await useChatStore.getState().startNewConversation()
      useSidebarStore.getState().setWorkspaceMode('conversation')
    } catch { setError('新讨论暂时未能打开，请重试。') }
    finally { running.current = false; setBusy(false) }
  }
  return <>
    <header className="sixu-chat-header">
      <div className="sixu-writing-partner"><span className="sixu-partner-icon"><Sparkles /></span><div><strong>写作伙伴</strong><small>和你一起把观点想清楚</small></div></div>
      <div className="sixu-chat-actions"><button className="sixu-icon-button" aria-label="查看讨论记录" title="讨论记录" onClick={() => useWritingWorkspace.getState().setHistoryOpen(true)}><History /></button><button className="sixu-icon-button" aria-label="新建讨论" title="新建讨论" disabled={loading || busy} onClick={() => void newConversation()}><Plus /></button></div>
    </header>
    <div className="sixu-chat-current"><button className="sixu-conversation-title" disabled={!current || temporary} title={current ? '修改讨论名称' : '发送第一条消息后自动保存讨论'} onClick={() => current && setRename(current)}><span>{temporary ? '临时讨论 · 不保存记录' : current?.title || '新的讨论'}</span>{current && !temporary && <Pencil />}</button><button className="sixu-icon-button" aria-label="开始不保存记录的临时讨论" title="临时讨论，不保存记录" disabled={loading || temporary} onClick={() => { useChatStore.getState().startTemporaryConversation(); useSidebarStore.getState().setWorkspaceMode('conversation') }}><MessageSquareDashed /></button></div>
    <SaveAnswerPassage key={currentId ?? (temporary ? 'temporary' : 'new')} conversationId={currentId} />
    {error && <p role="alert" className="sixu-inline-error">{error}</p>}
    <ConversationHistory />
    {rename && <ConversationRenameDialog key={rename.id} conversation={rename} onClose={() => setRename(null)} />}
  </>
}
