'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import type { WritingProjectData } from '@/hooks/use-writing-project'
import type { Mark } from '@/db/marks'
import { getChatsByConversation, type Chat } from '@/db/chats'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import { getExcerptOriginal, saveResumeNote, type ResumeNote } from '@/db/writing-projects'
import emitter, { type Events } from '@/lib/emitter'
import useChatStore from '@/stores/chat'
import { useSidebarStore } from '@/stores/sidebar'
import { usePluginUiStore } from '@/lib/plugins/ui-registry'
import { sourceTitle } from './source-library'

const empty: ResumeNote = { question: '', supporting: '', opposing: '', discussion: '' }
const roles = [['supporting', '支持材料'], ['opposing', '质疑材料']] as const
const drafts = new Map<string, ResumeNote>()

export function ResumeCard({ data, reading, onRead }: { data: WritingProjectData; reading: Mark | null; onRead: (mark: Mark, quote?: string, offset?: number) => void }) {
  const id = data.project.id
  const note = data.resumeNote
  const [draft, setDraft] = useState<ResumeNote | null>(() => drafts.get(id) ?? null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const currentChat = useChatStore(state => state.currentConversationId)
  const linkedChat = data.conversations.find(item => item.id === currentChat)
  const currentSource = data.sources.find(item => item.sourceId && item.id === reading?.id)
  const loadingChat = useChatStore(state => state.loading)
  const discussion = data.conversations.find(item => item.syncId === note?.discussion)
  const selectedDiscussion = data.conversations.find(item => item.syncId === draft?.discussion)
  const [messages, setMessages] = useState<Chat[]>([])
  const [messageError, setMessageError] = useState(false)
  const [revision, setRevision] = useState(0)
  const selectedId = selectedDiscussion?.id
  useEffect(() => {
    let current = true
    setMessages([])
    setMessageError(false)
    if (selectedId != null) void getChatsByConversation(selectedId).then(rows => {
      if (current) setMessages(rows.filter(row => row.syncId && row.content?.trim()))
    }).catch(() => { if (current) setMessageError(true) })
    return () => { current = false }
  }, [selectedId, revision])
  async function openSource(mark: Mark) {
    setError('')
    if (!mark.sourceId?.startsWith('sixu-excerpt:')) { onRead(mark); return }
    setBusy(true)
    try {
      const original = await getExcerptOriginal(mark.sourceId)
      if (!mounted.current) return
      if (original) onRead(original, mark.content, original.excerptOffset ?? undefined)
      else { onRead(mark); setError('原素材已移除，已打开保存的摘录。') }
    } catch { if (mounted.current) setError('原素材读取失败，请重试。') }
    finally { if (mounted.current) setBusy(false) }
  }
  function edit(next: ResumeNote) {
    drafts.set(id, next)
    setDraft(next)
    setError('')
  }
  useEffect(() => {
    const receive = (request: Events['sixu-resume-excerpt']) => {
      if (request.projectId !== id) return
      const previous = drafts.get(id) ?? note ?? { ...empty, discussion: linkedChat?.syncId ?? '' }
      const next = { ...previous, [request.role]: request.excerptId }
      drafts.set(id, next)
      setDraft(next)
      setError('')
    }
    emitter.on('sixu-resume-excerpt', receive)
    return () => emitter.off('sixu-resume-excerpt', receive)
  }, [id, note, linkedChat?.syncId])
  function close() {
    drafts.delete(id)
    setDraft(null)
    setError('')
  }
  async function persist(next: ResumeNote | null) {
    setBusy(true)
    setError('')
    try {
      await saveResumeNote(id, next)
      drafts.delete(id)
      if (mounted.current) close()
      emitter.emit('sixu-project-updated')
    } catch { if (mounted.current) setError('便签保存失败，请重试。') }
    finally { if (mounted.current) setBusy(false) }
  }
  async function openDiscussion() {
    if (!discussion) return
    setBusy(true)
    setError('')
    try {
      await useChatStore.getState().switchConversation(discussion.id)
      const state = useChatStore.getState()
      if (!mounted.current || state.currentConversationId !== discussion.id) return
      const target = note?.messageSyncId && state.chats.find(row => row.syncId === note.messageSyncId)
      useWritingWorkspace.setState({ messageJump: target ? { conversationId: discussion.id, messageId: target.id } : null })
      if (note?.messageSyncId && !target) setError('原消息已移除，已打开所在讨论。')
      usePluginUiStore.getState().setActiveRightView(null)
      useSidebarStore.getState().setWorkspaceMode('split')
    } catch { if (mounted.current) setError('讨论打开失败，请重试。') }
    finally { if (mounted.current) setBusy(false) }
  }
  return <aside aria-label="续写便签" className="sixu-resume-bar max-h-[45%] shrink-0 overflow-auto border-b px-4 py-1 text-sm">
    {draft ? <form className="sixu-resume-form" onSubmit={event => { event.preventDefault(); if (busy || !draft.question.trim()) return; void persist({ ...draft, question: draft.question.trim() }) }}>
      <fieldset disabled={busy} className="grid gap-2">
        <label>下次从哪里接着想？<textarea autoFocus required rows={2} value={draft.question}
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }
          }}
          placeholder="下次先核对第三段的访谈原话……"
          onChange={event => edit({ ...draft, question: event.target.value })} /></label>
        {currentSource?.sourceId && <div className="flex flex-wrap items-center gap-2">
          <span>正在读 · {sourceTitle(currentSource)}</span>
          {roles.map(([key, label]) => <Button key={key} type="button" size="sm" variant="outline"
            aria-pressed={draft[key] === currentSource.sourceId}
            onClick={() => edit({ ...draft, [key]: currentSource.sourceId! })}>{draft[key] === currentSource.sourceId ? '已选为' : '用作'}{label}</Button>)}
        </div>}
        {(data.sources.length > 0 || data.conversations.length > 0 || draft.supporting || draft.opposing || draft.discussion) && <details>
          <summary className="cursor-pointer">关联素材与讨论{[draft.supporting, draft.opposing, draft.discussion].filter(Boolean).length > 0 ? '（已选）' : ''}</summary>
        {roles.map(([key, label]) => <label key={key}>{label}
          <select value={draft[key]} onChange={event => edit({ ...draft, [key]: event.target.value })}>
            <option value="">不指定</option>
            {draft[key] && !data.sources.some(item => item.sourceId === draft[key]) && <option value={draft[key]}>素材已移出本文</option>}
            {data.sources.filter(item => item.sourceId).map(item => <option key={item.id} value={item.sourceId!}>{sourceTitle(item)}</option>)}
          </select></label>)}
        <label>相关讨论<select value={draft.discussion} onChange={event => edit({ ...draft, discussion: event.target.value, messageSyncId: undefined })}>
          <option value="">不指定</option>
          {draft.discussion && !data.conversations.some(item => item.syncId === draft.discussion) && <option value={draft.discussion}>讨论已解除关联</option>}
          {data.conversations.map(item => <option key={item.syncId} value={item.syncId}>{item.title}</option>)}
        </select></label>
        {selectedDiscussion && <label>回到哪条消息<select value={draft.messageSyncId ?? ''} onChange={event => edit({ ...draft, messageSyncId: event.target.value || undefined })}>
          <option value="">打开整场讨论</option>
          {draft.messageSyncId && !messages.some(row => row.syncId === draft.messageSyncId) && <option value={draft.messageSyncId}>已记录的消息</option>}
          {messages.filter(row => row.conversationId === selectedId).map(row => <option key={row.syncId} value={row.syncId}>{row.role === 'user' ? '我' : '助手'} · {row.content?.slice(0, 100)}</option>)}
        </select></label>}
        {messageError && <button type="button" onClick={() => setRevision(value => value + 1)}>消息读取失败，重试</button>}
        </details>}
        <div className="flex flex-wrap gap-2"><Button size="sm" disabled={!draft.question.trim()}>保存便签</Button>
          <Button size="sm" type="button" variant="ghost" onClick={close}>取消</Button></div>
      </fieldset>
    </form> : note ? <div className="sixu-resume-saved">
      <span className="text-xs text-muted-foreground">接着写</span>
      <p className="whitespace-pre-wrap break-words">{note.question}</p>
      {roles.map(([key, label]) => {
        if (!note[key]) return null
        const mark = data.sources.find(item => item.sourceId === note[key])
        return <div key={key}>{label} · {mark ? <button className="underline" disabled={busy} onClick={() => void openSource(mark)}>{mark.sourceId?.startsWith('sixu-excerpt:') ? `回到原文 · ${mark.content?.slice(0, 72)}` : sourceTitle(mark)}</button> : '素材已移出本文'}</div>
      })}
      {note.discussion && <div>相关讨论 · {discussion ? <button className="underline" disabled={busy || loadingChat} onClick={() => void openDiscussion()}>{note.messageSyncId ? '回到消息 · ' : ''}{discussion.title}</button> : '讨论已解除关联'}</div>}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => edit(note)}>编辑便签</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void persist(null)}>标记已解决</Button>
    </div> : <button className="py-1 text-muted-foreground" onClick={() => edit({ ...empty, discussion: linkedChat?.syncId ?? '' })}>＋ 留一条续写便签</button>}
    {error && <p role="alert">{error}</p>}
  </aside>
}
