'use client'

import { useId, useRef, useState } from 'react'
import { ArrowRight, MessageSquarePlus, MessageSquareText, Pencil, PenLine } from 'lucide-react'
import { Button } from '@/components/ui/button'
import useChatStore from '@/stores/chat'
import { useSidebarStore } from '@/stores/sidebar'
import { usePluginUiStore } from '@/lib/plugins/ui-registry'
import { loadWritingProfile } from '@/lib/sixu/profile'
import { buildWritingPrompt, formatWritingProfile } from '@/lib/sixu/writing'
import emitter from '@/lib/emitter'
import { ConversationRenameDialog } from './conversation-rename-dialog'

/** The home chooses a starting point; the conversation owns the writing workflow. */
export function WritingHome() {
  const sectionId = useId()
  const conversations = useChatStore(state => state.conversations)
  const switchConversation = useChatStore(state => state.switchConversation)
  const startNewConversation = useChatStore(state => state.startNewConversation)
  const loading = useChatStore(state => state.loading)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [renameTarget, setRenameTarget] = useState<{ id: number; title: string } | null>(null)
  const starting = useRef(false)
  const recentConversations = conversations
    .filter(conversation => conversation.messageCount > 0)
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, 3)

  function showConversation() {
    usePluginUiStore.getState().setActiveRightView(null)
    useSidebarStore.getState().setWorkspaceMode('conversation')
  }

  async function beginConversation() {
    if (starting.current) return
    starting.current = true
    setBusy(true)
    setMessage('')
    try {
      await startNewConversation()
      showConversation()
    } catch {
      setMessage('新对话暂时未能打开，请重试。')
    } finally {
      starting.current = false
      setBusy(false)
    }
  }

  async function prepare(kind: 'interview' | 'topic') {
    setBusy(true)
    setMessage('')
    try {
      const profile = await loadWritingProfile()
      const prompt = kind === 'interview'
        ? buildWritingPrompt('interview', '', profile)
        : `我已有一个想讨论的题目。请先让我说明题目、观点和已有材料，一次只问一个问题，先讨论，不生成大纲或正文。\n\n${formatWritingProfile(profile)}`
      showConversation()
      // Uses the same insertion contract as the in-conversation writing actions:
      // preserve the current draft and wait for the user to send it.
      emitter.emit('sixu-writing-prompt', prompt)
    } catch {
      setMessage('暂时无法读取写作偏好，请重试。输入内容没有改变。')
    } finally {
      setBusy(false)
    }
  }

  async function continueConversation(id: number) {
    setBusy(true)
    setMessage('')
    try {
      await switchConversation(id)
      showConversation()
    } catch {
      setMessage('对话暂时未能打开，请重试。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-10 text-left">
      <section aria-labelledby={`${sectionId}-start`} className="space-y-4">
        <div className="space-y-2">
          <h2 id={`${sectionId}-start`} className="text-xl font-semibold tracking-tight">创作讨论</h2>

        </div>
        <div className="flex flex-wrap gap-3">
          <Button size="lg" className="h-auto min-h-10 whitespace-normal px-4 py-2.5" disabled={busy || loading} onClick={() => void beginConversation()}>
            <MessageSquarePlus />新建对话
          </Button>
          <Button variant="outline" size="lg" className="h-auto min-h-10 whitespace-normal px-4 py-2.5" disabled={busy || loading} onClick={() => void prepare('interview')}>
            <MessageSquareText />聊聊最近的想法
          </Button>
          <Button variant="outline" size="lg" className="h-auto min-h-10 whitespace-normal px-4 py-2.5" disabled={busy || loading} onClick={() => void prepare('topic')}>
            <PenLine />已有题目，开始讨论
          </Button>
        </div>

      </section>
      {recentConversations.length > 0 && <section aria-labelledby={`${sectionId}-continue`} className="space-y-3">
        <h2 id={`${sectionId}-continue`} className="text-sm font-medium">最近讨论</h2>
        <div className="divide-y border-y">
          {recentConversations.map(conversation => <div key={conversation.id} className="flex items-center gap-2">
            <Button variant="ghost" disabled={busy || loading} onClick={() => void continueConversation(conversation.id)} className="h-auto min-h-12 min-w-0 flex-1 justify-between gap-3 rounded-none px-1 py-3 text-left">
              <span className="min-w-0 truncate font-normal">继续：{conversation.title}</span>
              <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
            </Button>
            <Button variant="ghost" size="icon" disabled={busy || loading} aria-label={`重命名对话：${conversation.title}`} title="重命名对话" onClick={() => setRenameTarget(conversation)}><Pencil className="size-4" /></Button>
          </div>)}
        </div>
      </section>}
      {message && <p role="status" className="text-sm text-destructive">{message}</p>}
      {renameTarget && <ConversationRenameDialog key={renameTarget.id} conversation={renameTarget} onClose={() => setRenameTarget(null)} />}
    </div>
  )
}
