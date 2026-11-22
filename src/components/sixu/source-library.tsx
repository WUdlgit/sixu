'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { BookOpen, Check, ExternalLink, FileText, ImageIcon, LayoutGrid, Link2, List, Plus, Search, Unlink } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { findMarksContaining, getMarkById, getMarkPreviews, type Mark } from '@/db/marks'
import { type VisibleSource, linkSources, linkSource, unlinkSource, linkCollectionSource, unlinkCollectionSource } from '@/db/writing-projects'
import type { WritingProjectData } from '@/hooks/use-writing-project'
import { getMarkListItemContent } from '@/app/core/main/mark/mark-list-item-content'
import { useSidebarStore } from '@/stores/sidebar'
import { usePluginUiStore } from '@/lib/plugins/ui-registry'
import emitter from '@/lib/emitter'
import useChatStore from '@/stores/chat'
import useSettingStore from '@/stores/setting'
import { findSourcePassage, findTextPassage } from '@/lib/sixu/source-match'
import { sourceComparisonDraft } from '@/lib/sixu/source-comparison'
import { useLibraryView } from '@/hooks/use-library-view'

const types = [{ id: 'all', title: '全部类型' }, { id: 'text', title: '文字' }, { id: 'excerpt', title: '摘录' }, { id: 'link', title: '链接' }, { id: 'file', title: '文件' }, { id: 'image', title: '图片' }] as const
type SourceType = typeof types[number]['id']

export function sourceUrl(mark: Mark | null): string | null {
  if (!mark?.url) return null
  try {
    const url = new URL(mark.url)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null
  } catch { return null }
}

export function sourceTitle(mark: Mark) {
  return (getMarkListItemContent(mark).title || mark.desc || '未命名素材').slice(0, 140)
}

function sourceType(mark: Mark): SourceType {
  if (mark.sourceId?.startsWith('sixu-excerpt:')) return 'excerpt'
  return mark.type === 'scan' ? 'image' : mark.type === 'link' || mark.type === 'file' || mark.type === 'image' ? mark.type : 'text'
}

function revealPreviewMatch(element: HTMLElement | null) {
  if (!element) return
  const reader = element.parentElement
  if (reader) reader.scrollTop += element.getBoundingClientRect().top - reader.getBoundingClientRect().top - reader.clientHeight / 3
}

export function SourceLibrary({ data, initialScope, collection, picker = false, onReadAlongside }: { picker?: boolean; onReadAlongside?: (mark: Mark, findQuote?: string, offset?: number) => boolean | void; data: WritingProjectData | null; initialScope?: 'article' | 'all'; collection?: { root: string; path: string; sources: VisibleSource[]; refresh: () => void } }) {
  const [marks, setMarks] = useState<Mark[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const navigation = useLibraryView(`${picker ? 'reference' : 'sources'}:${initialScope || 'article'}:${collection ? collection.root + ':' + collection.path : data?.project.id || 'global'}`, !loading, marks.length, { scope: initialScope || (collection || data ? 'article' : 'all') })
  const { query, scope, view } = navigation.value
  const type = navigation.value.type as SourceType
  const setQuery = (query: string) => navigation.update({ query })
  const setScope = (scope: 'article' | 'all') => navigation.update({ scope })
  const setType = (type: SourceType) => navigation.update({ type })
  const setView = (view: 'grid' | 'list') => navigation.update({ view })
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const resultsRef = useRef<HTMLDivElement | null>(null)
  const previewOpener = useRef<HTMLButtonElement | null>(null)
  const [preview, setPreview] = useState<Mark | null>(null)
  const [busy, setBusy] = useState(false)
  const [revision, setRevision] = useState(0)
  const running = useRef(false)
  const mounted = useRef(true)
  const linked = useMemo(() => new Set((collection?.sources.filter(source => source.directlyLinked) || data?.sources || []).map(mark => mark.id)), [collection?.sources, data?.sources])
  const previewBody = preview?.content || preview?.desc || ''
  const previewMatch = preview && previewBody ? findSourcePassage(preview, query) : null
  const url = sourceUrl(preview)
  const globalLibrary = initialScope === 'all'
  const canLink = Boolean(collection || data)
  const targetLabel = collection ? '项目' : '本文'

  useEffect(() => {
    mounted.current = true
    const refresh = () => setRevision(value => value + 1)
    emitter.on('plugin-records-changed', refresh)
    return () => { mounted.current = false; emitter.off('plugin-records-changed', refresh) }
  }, [])
  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    void getMarkPreviews().then(rows => { if (active) setMarks(rows) })
      .catch(() => { if (active) setError('素材库读取失败，请重试。已有素材和关联没有被清空。') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [revision])

  async function perform(action: () => Promise<void>, failure: string) {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try { await action() }
    catch { if (mounted.current) setError(failure) }
    finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }
  function changeLink(mark: Mark) {
    if (!collection && !data) return
    const remove = linked.has(mark.id)
    void perform(async () => {
      if (collection) {
        await (remove ? unlinkCollectionSource : linkCollectionSource)(collection.root, collection.path, mark.id)
        collection.refresh()
      } else if (data) await (remove ? unlinkSource : linkSource)(data.project.id, mark.id)
      emitter.emit('sixu-project-updated')
    }, '素材关联更新失败，请重试。原素材不会被删除。')
  }
  function openBeside(mark: Mark) {
    const match = findSourcePassage(mark, query)
    if (onReadAlongside?.(mark, match?.[0], match?.index) === false) {
      setError('文章尚未准备好，请稍后重试。')
    } else {
      previewOpener.current = null
      setPreview(null)
    }
  }
  function read(mark: Mark, beside = false) {
    void perform(async () => {
      const full = await getMarkById(mark.id)
      if (!full || full.deleted) throw new Error('Source unavailable')
      if (!mounted.current || ownerRef.current !== owner) return
      if (beside) openBeside(full)
      else setPreview(full)
    }, '暂时无法打开这份素材，可能已被移除。请刷新后重试。')
  }
  function addMaterial() {
    void perform(async () => {
      const sidebar = useSidebarStore.getState()
      if (!sidebar.leftSidebarVisible) await sidebar.toggleLeftSidebar()
      emitter.emit('sixu-capture-open')
    }, '素材采集入口暂时无法打开，请重试。')
  }
  function discuss(mark: Mark) {
    const content = mark.content?.trim() || mark.desc?.trim() || sourceUrl(mark)
    if (!content) { setError('这份素材暂时没有可带入讨论的文字，请先查看原文件。'); return false }
    previewOpener.current = null
    usePluginUiStore.getState().setActiveRightView(null)
    useSidebarStore.getState().setWorkspaceMode('split')
    emitter.emit('sixu-writing-prompt', `参考素材：${sourceTitle(mark)}\n${sourceUrl(mark) ? `原始来源：${sourceUrl(mark)}\n` : ''}${content.slice(0, 12000)}${content.length > 12000 ? '\n（仅带入前 12000 字）' : ''}\n\n请结合这份素材先和我讨论，不直接改动文章。`)
    setPreview(null)
    return true
  }
  const workspace = useSettingStore(state => state.workspacePath)
  const owner = JSON.stringify([workspace, collection?.path, data?.project.id, initialScope, scope])
  const ownerRef = useRef(owner)
  ownerRef.current = owner
  const [basket, setBasket] = useState<{owner: string; items: {id: number; title: string}[]} | null>(null)
  const picked = basket?.owner === owner ? basket.items : null
  const allowBatchLink = Boolean(data && !collection && scope === 'all')
  function toggleComparison(mark: Mark) {
    setBasket(previous => {
      if (!previous || previous.owner !== owner) return previous
      const items = previous.items
      if (items.some(item => item.id === mark.id)) return {owner, items: items.filter(item => item.id !== mark.id)}
      return allowBatchLink || items.length < 4 ? {owner, items: [...items, {id: mark.id, title: sourceTitle(mark)}]} : previous
    })
  }
  function addPicked() {
    if (!data || !picked?.length || !allowBatchLink) return
    void perform(async () => {
      await linkSources(data.project.id, picked.map(item => item.id))
      emitter.emit('sixu-project-updated')
      if (mounted.current && ownerRef.current === owner) {
        setBasket(null)
        setBatchNotice({ owner, text: `已将所选的 ${picked.length} 份素材关联到《${data.project.documentPath.split('/').pop()}》。` })
      }
    }, '未能关联所选素材，选择已保留。请检查素材后重试。')
  }
  const [batchNotice, setBatchNotice] = useState<{ owner: string; text: string } | null>(null)
  function discussSelection() {
    if (!picked?.length || picked.length > 4) return
    const conversation = useChatStore.getState().currentConversationId
    void perform(async () => {
      const full = await Promise.all(picked.map(item => getMarkById(item.id)))
      if (!mounted.current || ownerRef.current !== owner) return
      if (useChatStore.getState().currentConversationId !== conversation) throw new Error('Discussion changed')
      if (full.length === 1) {
        const mark = full[0]
        if (!mark || mark.deleted) throw new Error('Source unavailable')
        if (discuss(mark)) setBasket(null)
        return
      }
      const prompt = sourceComparisonDraft(full.map(mark => {
        if (!mark || mark.deleted) throw new Error('Source unavailable')
        return { title: sourceTitle(mark), url: sourceUrl(mark), content: mark.content || mark.desc || '' }
      }))
      usePluginUiStore.getState().setActiveRightView(null)
      useSidebarStore.getState().setWorkspaceMode('split')
      emitter.emit('sixu-writing-prompt', prompt)
      setBasket(null)
    }, '未能准备素材讨论。请确认当前讨论及所选素材的文字后重试。')
  }
  const visibleSources = collection?.sources ?? data?.visibleSources ?? data?.sources ?? []
  const inherited = useMemo(() => new Map((collection?.sources ?? data?.visibleSources ?? []).filter(source => source.inheritedFrom.length).map(source => [
    source.id,
    source.inheritedFrom.map(path => path || '工作区').join('、'),
  ])), [collection?.sources, data?.visibleSources])
  const rows = scope === 'article' && canLink ? visibleSources : marks
  const search = query.trim().toLocaleLowerCase()
  const [matches, setMatches] = useState<{ query: string; revision: number; snippets: Map<number, string>; failed: boolean } | null>(null)
  useEffect(() => {
    if (!search || (!picker && scope !== 'all')) return
    let active = true
    const timer = window.setTimeout(() => {
      void findMarksContaining(search).then(snippets => {
        if (active) setMatches({ query: search, revision, snippets, failed: false })
      }).catch(() => {
        if (active) setMatches({ query: search, revision, snippets: new Map(), failed: true })
      })
    }, 160)
    return () => { active = false; window.clearTimeout(timer) }
  }, [picker, scope, search, revision])

  const originLabels = useMemo(() => {
    const labels = new Map<number, string>()
    for (const row of rows) {
      if (row.deleted) continue
      const url = sourceUrl(row)
      const host = url ? new URL(url).hostname : ''
      labels.set(row.id, host)
    }
    return labels
  }, [rows])
  const domain = navigation.value.domain ?? '*'
  const sourceAge = navigation.value.sourceAge ?? 'all'
  const oldestDate = new Date()
  oldestDate.setHours(0, 0, 0, 0)
  if (sourceAge !== 'all') oldestDate.setDate(oldestDate.getDate() - Number(sourceAge) + 1)
  const hasFilters = Boolean(search || domain !== '*' || type !== 'all' || sourceAge !== 'all')
  const sourceSort = scope === 'all'
    ? navigation.value.allSourceSort ?? 'newest'
    : navigation.value.sourceSort ?? 'default'
  const currentMatches = (picker || scope === 'all') && search && matches?.query === search && matches.revision === revision ? matches : null
  const searching = (picker || scope === 'all') && Boolean(search) && !currentMatches
  const searchIncomplete = searching || currentMatches?.failed === true
  const searchResults = rows.filter(mark => !mark.deleted
    && (sourceAge === 'all' || mark.createdAt >= oldestDate.getTime())
    && (`${sourceTitle(mark)} ${mark.content || ''} ${mark.desc || ''} ${mark.url}`.toLocaleLowerCase().includes(search)
      || currentMatches?.snippets.has(mark.id)))
  const originCounts = new Map<string, number>()
  let allOriginCount = 0
  for (const mark of searchResults) {
    if (type !== 'all' && sourceType(mark) !== type) continue
    const host = originLabels.get(mark.id) ?? ''
    originCounts.set(host, (originCounts.get(host) ?? 0) + 1)
    allOriginCount++
  }
  const matchingRows = searchResults.filter(mark => domain === '*' || originLabels.get(mark.id) === domain)
  const typeCounts = new Map<SourceType, number>([['all', matchingRows.length]])
  for (const mark of matchingRows) {
    const kind = sourceType(mark)
    typeCounts.set(kind, (typeCounts.get(kind) ?? 0) + 1)
  }
  const filtered = type === 'all' ? matchingRows : matchingRows.filter(mark => sourceType(mark) === type)
  if (sourceSort === 'title') {
    filtered.sort((a, b) => sourceTitle(a).localeCompare(sourceTitle(b), 'zh-CN', { numeric: true }) || a.id - b.id)
  } else if (sourceSort !== 'default') {
    const direction = sourceSort === 'oldest' ? 1 : -1
    filtered.sort((a, b) => direction * (a.createdAt - b.createdAt || a.id - b.id))
  }
  const selectedIds = new Set(picked?.map(item => item.id))
  const hiddenSelectionCount = picked
    ? selectedIds.size - filtered.filter(mark => selectedIds.has(mark.id)).length
    : 0
  const waiting = loading && scope === 'all' && marks.length === 0

  if (picker) return <div className="sixu-reference-choices">
    <div className="sixu-library-scope" role="group" aria-label="参考范围">
      <button type="button" aria-pressed={scope === 'article'} onClick={() => setScope('article')}>本文素材</button>
      <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>整个素材库</button>
    </div>
    <input type="search" className="sixu-reference-query" aria-label="搜索参考素材" placeholder="搜索标题、出处或原句" value={query} onChange={event => setQuery(event.target.value)} />
    {(error || currentMatches?.failed) && <p role="alert">{error || '素材全文搜索失败。'} <button onClick={() => setRevision(value => value + 1)}>重试</button></p>}
    {(waiting || searching) && <small role="status">正在查找素材…</small>}
    {!filtered.length && !waiting && !searchIncomplete && !error && <p>{search ? '没有找到匹配的素材。' : scope === 'article' ? '本文还没有关联素材，可切到整个素材库挑选。' : '素材库里还没有素材。'}</p>}
    <div className="sixu-reference-results">{filtered.map(mark => {
      const passage = currentMatches?.snippets.get(mark.id) || mark.content || mark.desc || ''
      const hit = findTextPassage(passage, query)
      const host = originLabels.get(mark.id)
      const inheritedLabel = inherited.get(mark.id)
      return <button type="button" key={mark.id} disabled={busy} onClick={() => read(mark, true)}>
        <strong>{sourceTitle(mark)}</strong>
        <small>{[host || mark.desc || '本地素材', inheritedLabel ? `来自 ${inheritedLabel}` : ''].filter(Boolean).join(' · ')}</small>
        <span>{hit ? <>{passage.slice(Math.max(0, hit.index - 40), hit.index)}<mark>{hit[0]}</mark>{passage.slice(hit.index + hit[0].length, hit.index + hit[0].length + 90)}</> : passage.slice(0, 160)}</span>
      </button>
    })}</div>
  </div>

  return <div ref={navigation.anchor} className="sixu-library" tabIndex={globalLibrary ? 0 : undefined}
    aria-label={globalLibrary ? '素材库，可粘贴文字或网页链接' : undefined}
    onPaste={event => {
      if (!globalLibrary || event.defaultPrevented || event.clipboardData.files.length
        || !(event.target instanceof Element) || !event.currentTarget.contains(event.target)
        || event.target.closest('input, textarea, select, [contenteditable], [role="textbox"]')) return
      const pasted = event.clipboardData.getData('text/plain')
      if (!pasted.trim()) return
      event.preventDefault()
      const candidate = pasted.trim()
      if (/^https?:\/\/\S+$/i.test(candidate) && URL.canParse(candidate)) {
        emitter.emit('toolbar-shortcut-link', { prefillUrl: candidate })
      } else {
        emitter.emit('quickRecordTextHandler', { prefillText: pasted })
      }
    }}>
    <header className="sixu-library-heading"><div><h1>{globalLibrary ? '素材库' : `${targetLabel}素材`}</h1><p>{globalLibrary ? `${marks.length} 份参考资料 · 可在此粘贴文字或链接` : collection ? '本项目及子目录中的文章可以共用这些参考。' : '为当前文章挑选参考，原素材仍保留在素材库。'}</p></div><Button variant="outline" disabled={busy} onClick={addMaterial}><Plus />添加素材</Button></header>
    {globalLibrary && data && <p className="sixu-library-target">可加入当前文章：{data.project.documentPath}</p>}
    {!canLink && <p className="sixu-library-notice">先打开一篇已保存的文章，就能为它关联素材。</p>}
    {!globalLibrary && <div className="sixu-library-scope" role="group" aria-label="素材范围">
      <button type="button" disabled={!canLink} aria-pressed={scope === 'article'} onClick={() => setScope('article')}>{targetLabel}素材 <span>{visibleSources.length}</span></button>
      <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>全部素材 <span>{marks.length}</span></button>
    </div>}
    <div className="sixu-library-search-row"><label className="sixu-source-search"><Search /><input ref={searchInputRef} aria-label="搜索素材" placeholder="搜索素材、摘录或来源…" value={query} onChange={event => setQuery(event.target.value)}
      aria-keyshortcuts="ArrowDown" onKeyDown={event => {
        if (event.key !== 'ArrowDown' || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
          event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        const firstResult = resultsRef.current?.querySelector<HTMLButtonElement>('.sixu-library-preview:enabled')
        if (firstResult) {
          event.preventDefault()
          firstResult.focus()
        }
      }} /></label>
      <select aria-label="素材排序" className="max-w-32 rounded border bg-background px-2 py-1 text-sm"
        value={sourceSort} onChange={event => {
          const order = event.target.value as typeof sourceSort
          if (scope === 'article') navigation.update({ sourceSort: order })
          else if (order !== 'default') navigation.update({ allSourceSort: order })
        }}>
        {scope === 'article' && <option value="default">关联顺序</option>}
        <option value="newest">最近收藏</option><option value="oldest">最早收藏</option><option value="title">标题顺序</option>
      </select><Button variant="ghost" size="sm" disabled={loading || busy} onClick={() => setRevision(value => value + 1)}>刷新</Button></div>
    <label className="inline-flex items-center gap-2 text-sm">收藏时间
      <select value={sourceAge} onChange={event => navigation.update({ sourceAge: event.target.value as typeof sourceAge })}>
        <option value="all">全部时间</option><option value="7">近 7 天</option><option value="30">近 30 天</option>
      </select></label>
    {(originCounts.size > 1 || domain !== '*') && <label className="inline-flex items-center gap-2 text-sm">来源网站
      <select value={domain} className="max-w-64 rounded border bg-background px-2 py-1" onChange={e => navigation.update({domain: e.target.value})}>
        <option value="*">全部来源（{allOriginCount}）</option>
        {!originCounts.has(domain) && domain !== '*' && <option value={domain}>{domain || '无网页来源'}（0）</option>}
        {[...originCounts].sort(([a], [b]) => a.localeCompare(b)).map(([host, count]) =>
          <option key={host} value={host}>{host || '无网页来源'}（{count}）</option>)}
      </select></label>}
    {hasFilters && <Button variant="ghost" size="sm" onClick={() => {
      navigation.update({ query: '', type: 'all', domain: '*', sourceAge: 'all' })
      searchInputRef.current?.focus()
    }}>清除搜索和筛选</Button>}
    {searching
      ? <p role="status">正在搜索素材全文…</p>
      : currentMatches?.failed && <p role="alert">全文搜索失败，当前仅显示预览匹配。请点刷新重试。</p>}
    <div className="sixu-library-toolbar"><div className="sixu-library-types" role="group" aria-label="素材类型">{types.map(item => <button type="button" key={item.id} aria-pressed={type === item.id} onClick={() => setType(item.id)}>{item.title} <span className="tabular-nums">{typeCounts.get(item.id) ?? 0}</span></button>)}</div><div className="sixu-library-views" role="group" aria-label="素材浏览方式"><button type="button" aria-label="卡片视图" title="卡片视图" aria-pressed={view === 'grid'} onClick={() => setView('grid')}><LayoutGrid /></button><button type="button" aria-label="列表视图" title="列表视图" aria-pressed={view === 'list'} onClick={() => setView('list')}><List /></button></div></div>
    <div className="flex flex-wrap items-center gap-2">
      {picked ? <>
        <span role="status" className="text-sm">{`已选 ${selectedIds.size} 份`}{hiddenSelectionCount > 0 && `，其中 ${hiddenSelectionCount} 份不在当前列表`}</span>
        {picked.map(item => <Button size="sm" variant="outline" key={item.id} disabled={busy} aria-label={`移除：${item.title}`}
          onClick={() => setBasket({owner, items: picked.filter(source => source.id !== item.id)})}>
          <span className="max-w-40 truncate">{item.title}</span> ×</Button>)}
        {allowBatchLink && <Button size="sm" disabled={busy || !picked.length} onClick={addPicked}>加入本文（{picked.length}）</Button>}
        <Button size="sm" variant="outline" disabled={busy || !picked.length || picked.length > 4} onClick={discussSelection}>{picked.length === 1 ? '讨论这份素材' : '对照讨论（2–4 份）'}</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setBasket(null)}>取消</Button>
      </> : <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setBatchNotice(null); setBasket({owner, items: []}) }}>选择素材</Button>}
    </div>
    {error && <p role="alert" className="sixu-inline-error">{error}</p>}
    {batchNotice?.owner === owner && <p role="status">{batchNotice.text}</p>}
    {waiting ? <p role="status" className="sixu-muted">正在读取素材…</p> : searchIncomplete && !filtered.length ? null : <>
      <p className="sixu-library-count" role="status">{searchIncomplete && '预览匹配：'}{filtered.length} 份{scope === 'article' ? targetLabel : ''}素材</p>
      {filtered.length === 0 ? <div className="sixu-library-empty"><BookOpen /><h2>{hasFilters ? '没有匹配的素材' : scope === 'article' ? `给${collection ? '这个项目' : '这篇文章'}添一点参考` : '先收下一点灵感'}</h2><p>{hasFilters ? '试试其他关键词，或放宽筛选条件。' : scope === 'article' ? '从全部素材中挑选经历、摘录和参考链接。' : '一段想法、一个链接或一份文件，都可以成为写作的起点。'}</p>{hasFilters ? null : scope === 'article' ? <Button variant="outline" onClick={() => setScope('all')}>浏览全部素材</Button> : <Button variant="outline" disabled={busy} onClick={addMaterial}>去添加素材</Button>}</div>
        : <div className="sixu-library-items" ref={resultsRef} data-view={view} onKeyDown={event => {
          if (view !== 'list' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
            !(event.target instanceof HTMLButtonElement) || !event.target.matches('.sixu-library-preview')) return
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
          const cards = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.sixu-library-preview:enabled'))
          const index = cards.indexOf(event.target)
          if (index < 0) return
          event.preventDefault()
          if (event.key === 'ArrowUp' && index === 0) {
            searchInputRef.current?.focus()
            return
          }
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? cards.length - 1
            : event.key === 'ArrowDown' ? Math.min(index + 1, cards.length - 1) : Math.max(index - 1, 0)
          cards[next].focus()
        }}>{filtered.map(mark => {
          const summary = getMarkListItemContent(mark)
          const excerpt = (currentMatches?.snippets.get(mark.id) || summary.preview || mark.content || mark.desc || mark.url || '打开查看素材').slice(0, 450)
          const excerptMatch = findTextPassage(excerpt, query)
          const Icon = sourceType(mark) === 'image' ? ImageIcon : sourceType(mark) === 'link' ? Link2 : FileText
          const isLinked = linked.has(mark.id)
          const inheritedLabel = inherited.get(mark.id)
          return <article className="sixu-library-card" key={mark.id} data-linked={isLinked}>
            {picked && <label className="flex items-center gap-2 text-xs"><input type="checkbox"
              aria-label={`选择素材：${sourceTitle(mark)}`}
              checked={selectedIds.has(mark.id)}
              disabled={busy || (!allowBatchLink && picked.length >= 4 && !selectedIds.has(mark.id))}
              onChange={() => toggleComparison(mark)} />{allowBatchLink ? '选择这份素材' : '加入对照'}</label>}
            <button type="button" className="sixu-library-preview" disabled={busy} onClick={event => { previewOpener.current = event.currentTarget; read(mark) }}><span className="sixu-library-card-type"><Icon /><span>{types.find(item => item.id === sourceType(mark))?.title}</span>{inheritedLabel && <span className="sixu-library-inherited">来自 {inheritedLabel}</span>}{isLinked && <span className="sixu-library-linked"><Check />{targetLabel}已关联</span>}</span><strong>{sourceTitle(mark)}</strong><span className="sixu-library-excerpt">{excerptMatch ? <>
              {excerpt.slice(0, excerptMatch.index)}<mark>{excerptMatch[0]}</mark>{excerpt.slice(excerptMatch.index + excerptMatch[0].length)}
            </> : excerpt}</span></button>
            <footer><small>{new Date(mark.createdAt).toLocaleDateString()}</small>
              {onReadAlongside && <button type="button" className="sixu-library-link" disabled={busy}
                aria-label={`在正文旁打开：${sourceTitle(mark)}`} onClick={() => read(mark, true)}>对照正文</button>}<button type="button" className="sixu-library-link" disabled={busy || !canLink} onClick={() => changeLink(mark)} aria-label={`${isLinked ? `从${targetLabel}移出` : `加入${targetLabel}`}：${sourceTitle(mark)}`} title={isLinked ? `仅移出${targetLabel}，保留原素材` : canLink ? '与当前创作内容关联' : '先打开一篇文章'}>{isLinked ? <Unlink /> : <Plus />}{isLinked ? `移出${targetLabel}` : `加入${targetLabel}`}</button></footer>
          </article>
        })}</div>}
    </>}
    <Dialog open={Boolean(preview)} onOpenChange={open => { if (!open) setPreview(null) }}><DialogContent onCloseAutoFocus={event => {
      const opener = previewOpener.current
      if (opener?.isConnected) {
        event.preventDefault()
        opener.focus({ preventScroll: true })
      }
    }} className="sixu-source-dialog sm:max-w-2xl"><DialogHeader><DialogTitle>{preview ? sourceTitle(preview) : '素材预览'}</DialogTitle><DialogDescription>阅读原文后，再决定关联到创作内容或用于当前讨论。</DialogDescription></DialogHeader><div className="sixu-source-reading">{previewMatch ? <>
      {previewBody.slice(0, previewMatch.index)}<mark ref={revealPreviewMatch}>{previewMatch[0]}</mark>{previewBody.slice(previewMatch.index + previewMatch[0].length)}
    </> : previewBody || '这份素材暂无文字内容。'}</div>{url && <Button variant="ghost" className="sixu-source-origin" onClick={() => void perform(() => openUrl(url), '无法打开原始链接，请稍后重试。')} disabled={busy}><ExternalLink /><span className="truncate">{url}</span></Button>}<div className="sixu-project-actions">{preview && onReadAlongside && <Button variant="outline" onClick={() => { openBeside(preview) }}>对照正文</Button>}{preview && <Button variant="outline" disabled={busy || !canLink} onClick={() => changeLink(preview)}>{linked.has(preview.id) ? <Unlink /> : <Plus />}{linked.has(preview.id) ? `移出${targetLabel}` : `加入${targetLabel}`}</Button>}<Button disabled={busy} onClick={() => preview && discuss(preview)}><Link2 />用于本轮讨论</Button></div>{error && <p role="alert" className="sixu-inline-error">{error}</p>}<p className="text-xs text-muted-foreground">用于讨论只追加输入，等你确认后发送；不会自动关联到文章。</p></DialogContent></Dialog>
  </div>
}
