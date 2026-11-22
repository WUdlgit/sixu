'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { SidebarSearch } from '@/app/core/main/sidebar-search'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import { usePluginUiStore } from '@/lib/plugins/ui-registry'
import { useSidebarStore } from '@/stores/sidebar'
import useChatStore from '@/stores/chat'
import { searchSavedConversations, type ConversationSearchResult } from '@/db/conversation-search'
import { findSourcePassage } from '@/lib/sixu/source-match'
import { getMarkById } from '@/db/marks'
import useArticleStore from '@/stores/article'
import useSettingStore from '@/stores/setting'
import emitter from '@/lib/emitter'

export function GlobalSearch() {
  const open=useWritingWorkspace(state=>state.searchOpen)
  useEffect(() => {
    function openSearch(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || !event.shiftKey
        || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f'
        || document.querySelector('[aria-modal="true"], dialog[open]')) return
      event.preventDefault()
      useWritingWorkspace.getState().setSearchOpen(true)
    }
    window.addEventListener('keydown', openSearch)
    return () => window.removeEventListener('keydown', openSearch)
  }, [])
  return open?<SearchDialog />:null
}
function SearchDialog() {
  const articlePath = useArticleStore(state => state.activeFilePath)
  const workspace = useSettingStore(state => state.workspacePath)
  const surface = useWritingWorkspace(state => state.surface)
  const [alongside, setAlongside] = useState(surface === 'document')
  const [referenceNotice, setReferenceNotice] = useState('')
  const contentRef = useRef<HTMLDivElement>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  async function readAlongside(id: number, stillCurrent: () => boolean, keyword = '') {
    const isCurrent = () => mounted.current && stillCurrent()
      && useArticleStore.getState().activeFilePath === articlePath
      && useSettingStore.getState().workspacePath === workspace
    try {
      const mark = await getMarkById(id)
      if (!isCurrent()) return
      if (!mark || mark.deleted) throw new Error('Source unavailable')
      let accepted = false
      const match = findSourcePassage(mark, keyword)
      emitter.emit('sixu-open-reference', { path: articlePath, workspace, mark, findQuote: match?.[0], offset: match?.index, accept: () => { accepted = true } })
      if (accepted) close()
      else setReferenceNotice('文章尚未准备好，请稍后重试。')
    } catch { if (isCurrent()) setReferenceNotice('素材读取失败，请重试。') }
  }
  const [query,setQuery]=useState('')
  const [rows,setRows]=useState<ConversationSearchResult[]>([])
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const [searching,setSearching]=useState(true)
  const chatLoading=useChatStore(state=>state.loading)
  const close=useCallback(()=>useWritingWorkspace.getState().setSearchOpen(false),[])
  useEffect(()=>{
    let active=true
    setSearching(true)
    setRows([])
    setError('')
    const timer=setTimeout(()=>{
      if(!query.trim()){setRows(useChatStore.getState().conversations.filter(item=>item.messageCount>0).slice(0,8));setSearching(false);return}
      void searchSavedConversations(query)
        .then(results=>{if(active){setRows(results);setError('')}})
        .catch(()=>{if(active)setError('讨论搜索读取失败，请修改关键词重试。')})
        .finally(()=>{if(active)setSearching(false)})
    },180)
    return ()=>{active=false;clearTimeout(timer)}
  },[query])
  async function navigate(item: ConversationSearchResult) {
    if (busy || chatLoading) return
    setBusy(true)
    try {
      await useChatStore.getState().switchConversation(item.id)
      const current = useChatStore.getState()
      if (!mounted.current || current.currentConversationId !== item.id) return
      const target = current.chats.find(row => row.id === item.matchedMessageId)
      useWritingWorkspace.setState({ messageJump: target ? { conversationId: item.id, messageId: target.id } : null })
      const besideArticle = alongside && /\.(md|markdown)$/i.test(articlePath)
        && useArticleStore.getState().activeFilePath === articlePath && useSettingStore.getState().workspacePath === workspace
      if (besideArticle) useWritingWorkspace.getState().setSurface('document')
      usePluginUiStore.getState().setActiveRightView(null)
      useSidebarStore.getState().setWorkspaceMode(besideArticle ? 'split' : 'conversation')
      close()
    } catch {
      if (mounted.current) setError('讨论暂时无法打开，请重试。')
    } finally {
      if (mounted.current) setBusy(false)
    }
  }
  return <Dialog open onOpenChange={value=>{if(!value&&!busy)close()}}><DialogContent ref={contentRef} onOpenAutoFocus={event => {
    const input = contentRef.current?.querySelector<HTMLInputElement>('input[role="combobox"]')
    if (input) { event.preventDefault(); input.focus() }
  }} className="sixu-global-search sm:max-w-3xl"><DialogHeader><DialogTitle>搜索创作内容</DialogTitle><DialogDescription>查找文章、素材与讨论。讨论支持标题和消息正文匹配。</DialogDescription></DialogHeader><div className="sixu-global-search-content">{/\.(md|markdown)$/i.test(articlePath) && <label className="flex items-center gap-2 py-2 text-sm">
    <input type="checkbox" checked={alongside} onChange={event => {setAlongside(event.target.checked);setReferenceNotice('')}} />
    素材与讨论在《{articlePath.split(/[\\/]/).pop()}》旁打开
  </label>}{referenceNotice && <p role="alert">{referenceNotice}</p>}<SidebarSearch onReferenceSelect={alongside && /\.(md|markdown)$/i.test(articlePath) ? readAlongside : undefined} activeTab="files" onQueryChange={setQuery} onNavigate={close}><p className="sixu-muted p-3">输入关键词，搜索文章、素材和画布。</p></SidebarSearch><section className="sixu-search-conversations"><h3>{query?'匹配的讨论':'最近讨论'}</h3>{error&&<p role="alert">{error}</p>}{rows.map(item=><button type="button" key={item.id} disabled={busy||chatLoading} onClick={()=>void navigate(item)}><strong>{item.title}</strong>{item.matchedPassage && <span className="line-clamp-2 text-left text-xs">{item.matchedPassage}</span>}<small>{item.messageCount} 条消息 · {new Date(item.updatedAt).toLocaleDateString()}</small></button>)}{searching&&<p className="sixu-muted">正在搜索讨论…</p>}{query&&!searching&&!rows.length&&!error&&<p className="sixu-muted">没有匹配的讨论。</p>}</section></div></DialogContent></Dialog>
}
