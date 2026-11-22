'use client'

import { useRef, useState } from 'react'
import { MessageSquarePlus, Pencil, Search, Pin, Trash2 } from 'lucide-react'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import useChatStore from '@/stores/chat'
import { useSidebarStore } from '@/stores/sidebar'
import { usePluginUiStore } from '@/lib/plugins/ui-registry'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import { ConversationRenameDialog } from './conversation-rename-dialog'

export function ConversationHistory() {
  const open = useWritingWorkspace(state => state.historyOpen)
  const setOpen = useWritingWorkspace(state => state.setHistoryOpen)
  const conversations = useChatStore(state => state.conversations)
  const currentId = useChatStore(state => state.currentConversationId)
  const loading = useChatStore(state => state.loading)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const running = useRef(false)
  const [rename, setRename] = useState<{ id: number; title: string } | null>(null)
  const rows = conversations.filter(item => item.messageCount > 0 && item.title.toLocaleLowerCase().includes(query.toLocaleLowerCase())).slice().sort((a,b) => Number(b.isPinned) - Number(a.isPinned) || b.updatedAt - a.updatedAt)
  async function navigate(id?: number) {
    if (running.current || loading) return
    running.current = true; setBusy(true); setError('')
    try {
      if (id === undefined) await useChatStore.getState().startNewConversation()
      else await useChatStore.getState().switchConversation(id)
      usePluginUiStore.getState().setActiveRightView(null)
      useSidebarStore.getState().setWorkspaceMode('conversation')
      setOpen(false)
    } catch { setError('对话暂时未能打开，请重试。') }
    finally { running.current = false; setBusy(false) }
  }
  async function remove(id: number) {
    if (running.current || loading) return
    running.current = true; setBusy(true); setError('')
    try { await useChatStore.getState().deleteConversation(id) }
    catch { setError('暂时未能删除对话，请重试。') }
    finally { running.current = false; setBusy(false) }
  }
  return <>
    <Dialog open={open} onOpenChange={value => { if (!busy) { setOpen(value); setError('') } }}>
      <DialogContent className="sixu-history-dialog sm:max-w-xl"><DialogHeader><DialogTitle>讨论记录</DialogTitle><DialogDescription>继续之前的讨论，或为一个新的想法开启对话。</DialogDescription></DialogHeader>
        <label className="sixu-source-search"><Search /><input aria-label="搜索讨论记录" placeholder="搜索讨论记录…" value={query} onChange={event => setQuery(event.target.value)} /></label>
        {error && <p role="alert" className="sixu-inline-error">{error}</p>}
        <div className="sixu-history-list">{rows.length === 0 ? <p className="sixu-muted">{query ? '没有匹配的讨论。' : '还没有已保存的讨论，发送消息后会自动保存。'}</p> : rows.map(item => <div key={item.id} className="sixu-history-row" data-current={item.id === currentId}>
          <button className="sixu-history-resume" disabled={busy || loading} onClick={() => void navigate(item.id)}><span>{item.isPinned ? <Pin /> : null}<strong>继续：{item.title}</strong></span><small>{item.messageCount} 条消息 · {new Date(item.updatedAt).toLocaleDateString()}{item.id === currentId ? ' · 当前讨论' : ''}</small></button>
          <button className="sixu-icon-button" disabled={busy || loading} aria-label={`重命名讨论：${item.title}`} onClick={() => setRename(item)}><Pencil /></button>
          <button className="sixu-icon-button" disabled={busy || loading} aria-label={`删除讨论：${item.title}`} onClick={() => void remove(item.id)}><Trash2 /></button>
        </div>)}</div>
        <Button disabled={busy || loading} onClick={() => void navigate()}><MessageSquarePlus />新建讨论</Button>
      </DialogContent>
    </Dialog>
    {rename && <ConversationRenameDialog key={rename.id} conversation={rename} onClose={() => setRename(null)} />}
  </>
}
