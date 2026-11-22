'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { MessageSquarePlus, MessageCircle, Link2, Unlink, Check, BookOpen } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { updateWritingProject, linkConversation, unlinkConversation } from '@/db/writing-projects'
import type { WritingProjectData } from '@/hooks/use-writing-project'
import type { WritingProjectPatch } from '@/lib/sixu/article-context-model'
import useChatStore from '@/stores/chat'
import { useSidebarStore } from '@/stores/sidebar'
import { usePluginUiStore } from '@/lib/plugins/ui-registry'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import emitter from '@/lib/emitter'

const stages = [{ id: 'idea', title: '构思' }, { id: 'outline', title: '整理大纲' }, { id: 'draft', title: '写初稿' }, { id: 'review', title: '修改' }] as const
// Unsaved form edits survive switching articles; confirmed values live in SQLite.
const pendingBriefs = new Map<string, WritingProjectPatch>()

export function ArticleProject({ data }: { data: WritingProjectData }) {
  const id = useId()
  const [draft, setDraft] = useState<WritingProjectPatch>(() => pendingBriefs.get(data.project.id) ?? { goal: data.project.goal, audience: data.project.audience, outline: data.project.outline, stage: data.project.stage })
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const [picked, setPicked] = useState<number[]>([])
  const excerpts = data.sources.filter(item => item.sourceId?.startsWith('sixu-excerpt:'))
  const selected = picked.flatMap(id => excerpts.filter(item => item.id === id))
  const currentId = useChatStore(state => state.currentConversationId)
  const temporary = useChatStore(state => state.isTemporaryConversation)
  const loading = useChatStore(state => state.loading)
  const allConversations = useChatStore(state => state.conversations)
  const current = allConversations.find(item => item.id === currentId)
  const currentLinked = data.conversations.some(item => item.id === currentId)
  const changed = (key: keyof WritingProjectPatch, value: string) => { setDraft(current => { const next = { ...current, [key]: value }; pendingBriefs.set(data.project.id, next); return next }); setSaved(false) }
  async function perform(action: () => Promise<void>, failure: string) {
    if (running.current) return
    running.current = true; setBusy(true); setError('')
    try { await action(); emitter.emit('sixu-project-updated') }
    catch { if (mounted.current) setError(failure) }
    finally { running.current = false; if (mounted.current) setBusy(false) }
  }
  function showDiscussion() {
    if (!mounted.current) return
    usePluginUiStore.getState().setActiveRightView(null)
    useSidebarStore.getState().setWorkspaceMode('split')
  }
  return <div className="sixu-article-project">
    <div className="sixu-project-heading"><span className="sixu-eyebrow">本文工作台</span><h2>把这篇文章，慢慢写清楚。</h2><p>说明、素材与讨论留在一起，下次打开接着写。</p></div>
    <form className="sixu-project-brief" onSubmit={event => { event.preventDefault(); void perform(async () => {
      await updateWritingProject(data.project.id, draft)
      // Typing can continue while the previous save is in flight. Only mark
      // that submitted revision saved, never a newer edit.
      const latest = pendingBriefs.get(data.project.id)
      if (!latest || latest === draft) { pendingBriefs.delete(data.project.id); if (mounted.current) setSaved(true) }
    }, '保存失败，输入仍保留在这里，请重试。') }}>
      <div className="sixu-stage-picker" role="group" aria-label="创作阶段">{stages.map(stage => <button type="button" key={stage.id} aria-pressed={draft.stage === stage.id} onClick={() => changed('stage', stage.id)}>{stage.title}</button>)}</div>
      <label htmlFor={`${id}-goal`}>这篇文章想说清楚什么？</label><textarea id={`${id}-goal`} value={draft.goal} onChange={event => changed('goal', event.target.value)} placeholder="一个核心观点，或一个值得追问的问题" rows={3} />
      <label htmlFor={`${id}-audience`}>写给谁看</label><input id={`${id}-audience`} value={draft.audience} onChange={event => changed('audience', event.target.value)} placeholder="可以留空，沿用你的写作偏好" />
      <label htmlFor={`${id}-outline`}>已确认的大纲与决定</label><textarea id={`${id}-outline`} value={draft.outline} onChange={event => changed('outline', event.target.value)} placeholder="把讨论中确定的结构留在这里。暂时不确定也没关系。" rows={6} />
      {excerpts.length > 0 && <details><summary>从摘录整理提纲</summary>
        <p className="text-xs text-muted-foreground">按希望写作的顺序勾选。</p>
        {excerpts.map(item => <label key={item.id} className="flex items-start gap-2">
          <input type="checkbox" checked={picked.includes(item.id)} onChange={event => {
            const checked = event.target.checked
            setPicked(ids => checked ? [...ids, item.id] : ids.filter(id => id !== item.id))
          }} />
          <span>{picked.includes(item.id) && (picked.indexOf(item.id) + 1) + '. '}{item.content} · {item.desc}</span>
        </label>)}
        <Button type="button" variant="outline" disabled={!selected.length} onClick={() => {
          const additions = selected.map(item => '- ' + item.content + '（' + item.desc + '）').join('\n')
          changed('outline', [draft.outline, additions].filter(Boolean).join('\n\n'))
          setPicked([])
        }}>追加到提纲草稿</Button>
      </details>}
      <div className="sixu-project-save"><Button disabled={busy} type="submit">{saved ? <Check /> : null}{saved ? '已保存' : '保存创作说明'}</Button><small role="status">{pendingBriefs.has(data.project.id) ? '有未保存的修改，关闭软件前请保存。' : '保存后可作为本文讨论的上下文。'}</small></div>
    </form>
    <section className="sixu-project-discussions" aria-labelledby={`${id}-discussions`}><div className="sixu-section-title"><h3 id={`${id}-discussions`}>相关讨论</h3><Button size="sm" variant="ghost" onClick={() => useWritingWorkspace.getState().setSection('sources')}><BookOpen />{data.sources.length} 份本文素材</Button></div>
      <div className="sixu-project-actions"><Button variant="outline" disabled={busy || loading} onClick={() => void perform(async () => {
        await useChatStore.getState().startNewConversation()
        if (!mounted.current) return
        const emptyMessages = useChatStore.getState().chats
        const title = data.project.documentPath.split('/').pop()?.replace(/\.(md|markdown)$/i, '') || '本文'
        const conversationId = await useChatStore.getState().createConversation(`${title.slice(0,40)} · 讨论`)
        const conversation = useChatStore.getState().conversations.find(item => item.id === conversationId)
        if (!conversation) throw new Error('Conversation not ready')
        await linkConversation(data.project.id, conversation.syncId)
        if (!mounted.current || useChatStore.getState().currentConversationId !== conversationId || useChatStore.getState().chats !== emptyMessages) return
        await useChatStore.getState().switchConversation(conversationId)
        showDiscussion()
      }, '新建讨论未完成，请重试或关联已有讨论。')}><MessageSquarePlus />新建本文讨论</Button>
      {current && !temporary && !currentLinked && <Button variant="ghost" disabled={busy || loading} onClick={() => void perform(() => linkConversation(data.project.id, current.syncId), '关联未完成，请重试。')}><Link2 />关联当前讨论</Button>}</div>
      {data.conversations.length === 0 ? <p className="sixu-muted">还没有关联讨论。你可以新开一次，或把当前讨论留到这篇文章里。</p> : <div className="sixu-project-conversation-list">{data.conversations.map(item => <div key={item.syncId} data-current={item.id === currentId}><button disabled={busy || loading} onClick={() => void perform(async () => { await useChatStore.getState().switchConversation(item.id); showDiscussion() }, '讨论打开失败，请重试。')}><MessageCircle /><span><strong>{item.title}</strong><small>{item.messageCount} 条消息{item.id === currentId ? ' · 当前讨论' : ''}</small></span></button><button className="sixu-icon-button" disabled={busy || loading} aria-label={`解除关联：${item.title}`} title="仅解除与本文的关联，保留讨论" onClick={() => void perform(() => unlinkConversation(data.project.id, item.syncId), '解除关联失败，请重试。')}><Unlink /></button></div>)}</div>}
    </section>
    {error && <p role="alert" className="sixu-inline-error">{error}</p>}
  </div>
}
