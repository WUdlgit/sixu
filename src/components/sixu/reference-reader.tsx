'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { Mark } from '@/db/marks'
import { getExcerptOriginal, listArticleExcerptsForSource, type SourceExcerpt, linkSource, saveArticleExcerpt, saveArticleHighlightExcerpt } from '@/db/writing-projects'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { useSidebarStore } from '@/stores/sidebar'
import { usePluginUiStore } from '@/lib/plugins/ui-registry'
import emitter from '@/lib/emitter'
import { addHighlight, addHighlightToChapter, listHighlights, removeHighlight, type SourceHighlight } from '@/db/source-highlights'
import { locateAnchor } from '@/lib/sixu/text-anchor'
import { useChapters } from '@/hooks/use-chapters'
import { Button } from '@/components/ui/button'
import { sourceTitle, sourceUrl } from './source-library'

export function ReferenceReader({ projectId, articlePath, mark, sources, findQuote, offset, onChange, onBack, onClose }: {
  projectId: string
  articlePath?: string
  mark: Mark
  sources: Mark[]
  findQuote?: string
  offset?: number
  onChange: (mark: Mark, findQuote?: string, offset?: number) => void
  onBack?: () => void
  onClose: () => void
}) {
  const body = useRef<HTMLDivElement>(null)
  const active = useRef(true)
  const pending = useRef(false)
  const savedOffset = useRef<number | undefined>(undefined)
  const [quote, setQuote] = useState('')
  const insertion = useRef<((text: string) => boolean) | null>(null)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    active.current = true
    function capture() {
      const selection = window.getSelection()
      if (!selection || !body.current?.contains(selection.anchorNode) || !body.current.contains(selection.focusNode)) return
      if (!selection.rangeCount) return
      const prefix = selection.getRangeAt(0).cloneRange()
      prefix.selectNodeContents(body.current)
      const range = selection.getRangeAt(0)
      prefix.setEnd(range.startContainer, range.startOffset)
      savedOffset.current = prefix.toString().length
      const selected = selection.toString()
      insertion.current = null
      if (selected.trim() && articlePath) {
        emitter.emit('sixu-capture-insertion', { filePath: articlePath, resolve: apply => { insertion.current = apply } })
      }
      setQuote(selected)
      setMessage('')
    }
    document.addEventListener('selectionchange', capture)
    return () => { active.current = false; document.removeEventListener('selectionchange', capture) }
  }, [articlePath])

  const text = mark.content || mark.desc || mark.url || ''
  const matches = useMemo(() => {
    const positions: number[] = []
    if (findQuote) {
      for (let i = text.indexOf(findQuote); i >= 0; i = text.indexOf(findQuote, i + 1)) positions.push(i)
    }
    return positions
  }, [text, findQuote])
  const [manualMatch, setManualMatch] = useState<{ quote?: string; offset?: number; index: number } | null>(null)
  const matchIndex = manualMatch && manualMatch.quote === findQuote && manualMatch.offset === offset
    && manualMatch.index < matches.length ? manualMatch.index : Math.max(0, matches.indexOf(offset ?? -1))
  function locateExcerpt(item: SourceExcerpt) {
    setManualMatch(null)
    setQuote('')
    insertion.current = null
    if (item.content === findQuote && (item.excerptOffset ?? undefined) === offset && !manualMatch) {
      highlight.current?.scrollIntoView({ block: 'nearest' })
    }
    onChange(mark, item.content, item.excerptOffset ?? undefined)
  }
  const match = matches[matchIndex] ?? -1
  const highlight = useRef<HTMLElement>(null)
  useEffect(() => { highlight.current?.scrollIntoView({ block: 'nearest' }) }, [match, findQuote])

  const [highlights, setHighlights] = useState<SourceHighlight[]>([])
  const [revision, setRevision] = useState(0)
  const [readError, setReadError] = useState(false)
  const chapters = useChapters(projectId)
  const [chapterId, setChapterId] = useState('')
  const target = chapters.rows?.find(chapter => chapter.id === chapterId) ?? chapters.rows?.[0]
  useEffect(() => {
    let current = true
    void listHighlights(mark.id).then(rows => {
      if (current) { setHighlights(rows); setReadError(false) }
    }).catch(() => { if (current) setReadError(true) })
    return () => { current = false }
  }, [mark.id, revision])
  const located = useMemo(() => highlights.map(row => ({ row, start: locateAnchor(text, row) })), [text, highlights])
  // Split on boundaries so overlapping annotations never duplicate source text or change selection offsets.
  const segments = useMemo(() => {
    const boundaries = new Map<number, number>([[0, 0], [text.length, 0]])
    function interval(start: number, end: number) {
      boundaries.set(start, (boundaries.get(start) ?? 0) + 1)
      boundaries.set(end, (boundaries.get(end) ?? 0) - 1)
    }
    for (const {row, start} of located) if (start !== null) interval(start, start + row.quote.length)
    if (findQuote && match >= 0) interval(match, match + findQuote.length)
    const points = [...boundaries.keys()].sort((a,b) => a-b)
    let depth = 0
    return points.slice(0,-1).map((start,index) => {
      depth += boundaries.get(start)!
      const part = text.slice(start, points[index+1])
      return depth ? <mark key={start} data-offset={start} ref={start === match ? highlight : undefined}>{part}</mark> : part
    })
  }, [text, located, findQuote, match])

  async function changeHighlight(action: () => Promise<unknown>, success: string) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      await action()
      if (active.current) { setRevision(value => value+1); setMessage(success) }
    } catch { if (active.current) setMessage('高亮操作失败，请核对素材后重试。') }
    finally { pending.current = false; if (active.current) setBusy(false) }
  }

  function citeHighlight(passage: string) {
    let inserted = false
    if (articlePath) emitter.emit('sixu-capture-insertion', { filePath: articlePath, resolve: apply => {
      inserted = apply([passage, '——' + sourceTitle(mark), sourceUrl(mark)].filter(Boolean).join('\n'))
    } })
    setMessage(inserted ? '已将高亮和出处插入正文。' : '请先在正文中定位插入位置。')
  }

  function prepareDiscussion(kind: 'structure' | 'interview') {
    const passage = quote.trim() || text.trim()
    if (!passage) return
    const instruction = kind === 'structure'
      ? '请拆解这段素材的开头、论证顺序和结尾，分别指出原文依据，最后列出我写自己的文章时可以借鉴的结构。'
      : '以这段素材为讨论起点，一次只问我一个问题，帮我找出自己的经历、证据和不同观点。先等我回答。'
    const source = [sourceTitle(mark), sourceUrl(mark), passage.slice(0, 12000)].filter(Boolean).join('\n')
    usePluginUiStore.getState().setActiveRightView(null)
    useSidebarStore.getState().setWorkspaceMode('split')
    emitter.emit('sixu-writing-prompt', [instruction, source, passage.length > 12000 ? '（节选前 12000 字）' : ''].filter(Boolean).join('\n\n'))
  }

  async function act(original: boolean, role?: 'supporting' | 'opposing') {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setMessage('')
    try {
      if (original) {
        const parent = await getExcerptOriginal(mark.sourceId!)
        if (active.current && parent) onChange(parent, mark.content, parent.excerptOffset ?? undefined)
        else if (active.current) setMessage('原素材已移除或暂不可用。')
      } else {
        const excerptId = await saveArticleExcerpt(projectId, mark, quote, sourceTitle(mark), sourceUrl(mark) || '', savedOffset.current)
        emitter.emit('sixu-project-updated')
        if (active.current && role) emitter.emit('sixu-resume-excerpt', { projectId, excerptId, role })
        if (active.current) { setQuote(''); setMessage('摘录已加入本文素材。') }
      }
    } catch {
      if (active.current) setMessage(original ? '原素材读取失败，请重试。' : '摘录未保存，请核对原文后重试。')
    } finally {
      pending.current = false
      if (active.current) setBusy(false)
    }
  }
  const [showExcerpts, setShowExcerpts] = useState(false)
  const [excerptRevision, setExcerptRevision] = useState(0)
  const [scope, setScope] = useState<'article' | 'library'>('article')
  const excerptKey = JSON.stringify([projectId, mark.id, scope])
  const [snapshot, setSnapshot] = useState<{ key: string; rows: SourceExcerpt[] } | null>(null)
  const [failedKey, setFailedKey] = useState<string | null>(null)
  const excerpts = snapshot?.key === excerptKey ? snapshot.rows : null
  const excerptError = failedKey === excerptKey
  useEffect(() => {
    if (!showExcerpts) return
    let current = true
    const refresh = () => setExcerptRevision(value => value + 1)
    emitter.on('sixu-project-updated', refresh)
    setFailedKey(null)
    void listArticleExcerptsForSource(projectId, mark.id, scope)
      .then(rows => { if (current) setSnapshot({ key: excerptKey, rows }) })
      .catch(() => { if (current) setFailedKey(excerptKey) })
    return () => { current = false; emitter.off('sixu-project-updated', refresh) }
  }, [showExcerpts, excerptRevision, projectId, mark.id, scope, excerptKey])

  const options = sources.some(item => item.id === mark.id) ? sources : [mark, ...sources]
  return <aside className="sixu-reference-reader" aria-label="对照素材">
    <header className="sixu-reference-header">{onBack && <Button size="sm" variant="ghost" onClick={onBack}>返回列表</Button>}<select aria-label="切换参考资料" value={mark.id} className="sixu-reference-select"
      onChange={event => { const next = options.find(item => item.id === Number(event.target.value)); if (next) onChange(next) }}>
      {options.map(item => <option key={item.id} value={item.id}>{sourceTitle(item)}</option>)}
    </select><Button variant="ghost" size="sm" onClick={onClose}>收起</Button></header>
    {!sources.some(item => item.id === mark.id) && <div className="sixu-reference-banner"><Button variant="outline" size="sm" disabled={busy} onClick={async () => {
      if (pending.current) return
      pending.current = true
      setBusy(true)
      try {
        await linkSource(projectId, mark.id)
        emitter.emit('sixu-project-updated')
        if (active.current) setMessage('已加入本文素材。')
      } catch { if (active.current) setMessage('关联失败，请重试。') }
      finally { pending.current = false; if (active.current) setBusy(false) }
    }}>加入本文素材</Button></div>}
    {mark.sourceId?.startsWith('sixu-excerpt:') && <div className="sixu-reference-excerpt-origin"><small>{mark.desc}</small><Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(true)}>查看原素材</Button><Button size="sm" variant="ghost" onClick={async () => {
      try {
        await writeText([mark.content, mark.desc, sourceUrl(mark)].filter(Boolean).join('\n'))
        if (active.current) setMessage('已复制引文和出处。')
      } catch { if (active.current) setMessage('复制失败，请重试。') }
    }}>复制引文</Button></div>}
    {findQuote && <div className="sixu-reference-match-bar" role="status">{matches.length ? `原文匹配 ${matchIndex + 1} / ${matches.length}` : '原文已变化，未找到相同引文。'}
      {matches.length > 1 && <Button variant="ghost" size="sm" onClick={() => setManualMatch({ quote: findQuote, offset, index: (matchIndex + 1) % matches.length })}>下一处</Button>}</div>}
    <div ref={body} className="sixu-reference-text" tabIndex={0}>{text ? segments : '暂无文字内容'}</div>
    {quote.trim() && <div className="sixu-reference-selection-actions"><Button size="sm" variant="outline" disabled={busy}
      onMouseDown={event => event.preventDefault()} onClick={() => {
        const start = savedOffset.current
        if (start === undefined || text.slice(start,start+quote.length) !== quote) return
        void changeHighlight(() => addHighlight(mark.id,text,start,start+quote.length), '已收藏高亮。')
      }}>高亮收藏</Button><Button size="sm" variant="outline" disabled={busy} title="选中上方原文后保存" onClick={() => void act(false)}>存为摘录</Button>
      {quote.trim() && insertion.current && <Button size="sm" variant="outline"
        onMouseDown={event => event.preventDefault()} onClick={() => {
          const title = sourceTitle(mark)
          const url = sourceUrl(mark)
          const citation = [quote, '——' + title, url].filter(Boolean).join('\n')
          const inserted = insertion.current?.(citation)
          insertion.current = null
          setMessage(inserted ? '已将选段和出处插入正文。' : '正文位置已变化，请重新定位光标并选择原文。')
          if (inserted) setQuote('')
        }}>引用到正文</Button>}
      {quote.trim() && <details className="sixu-reference-resume-menu"><summary>把选段带到续写便签</summary>
        <div>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(false, 'supporting')}>用作支持材料</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void act(false, 'opposing')}>用作质疑材料</Button>
        </div>
      </details>}</div>}
    {readError && <p className="sixu-inline-error" role="alert">高亮读取失败。<button onClick={() => setRevision(value => value+1)}>重读高亮</button></p>}
    {located.length > 0 && <details className="sixu-reference-panel"><summary>素材高亮（{located.length}）</summary>
      <div className="sixu-reference-highlights-body">
      {chapters.error && <p className="sixu-inline-error" role="alert">{chapters.error}<button onClick={chapters.retry}>重读提纲</button></p>}
      {chapters.rows && <label className="sixu-reference-chapter-target">目标章节 <select value={target?.id ?? ''} onChange={e => setChapterId(e.target.value)}>
        {!target && <option value="">新建「素材摘记」</option>}
        {chapters.rows.map(chapter => <option key={chapter.id} value={chapter.id}>{chapter.title}</option>)}
      </select></label>}
      <ul className="sixu-reference-highlight-list">{located.map(({row,start}) => <li key={row.id} className="sixu-reference-highlight-item">
        {start === null ? <><blockquote className="sixu-chapter-quote">{row.quote}</blockquote><small className="sixu-muted">原文位置已变化</small></>
          : <button className="sixu-highlight-jump" title="在原文中定位" onClick={() => body.current?.querySelector(`mark[data-offset="${start}"]`)?.scrollIntoView({block:'center'})}>{row.quote}</button>}
        <div className="sixu-chapter-item-actions"><button onMouseDown={e => e.preventDefault()} onClick={() => citeHighlight(row.quote)}>引用到正文</button>
        <button disabled={busy} onClick={() => void changeHighlight(async () => {
          await saveArticleHighlightExcerpt(projectId, mark.id, row.id)
          emitter.emit('sixu-project-updated')
        }, '摘录已加入本文素材。')}>存为摘录</button>
        <button disabled={!chapters.rows || chapters.busy} onClick={() => void chapters.save(
          () => addHighlightToChapter(projectId,target?.id ?? null,mark.id,row.id), () => setMessage('已放入章节提纲。')
        )}>放入章节提纲</button>
        <button disabled={busy} onClick={() => void changeHighlight(() => removeHighlight(mark.id,row.id),'已移除高亮。')}>移除高亮</button></div>
      </li>)}</ul>
      </div></details>}
    <details className="sixu-reference-panel sixu-reference-tools"><summary>素材工具</summary>
    <div className="sixu-reference-tools-body">
    {text.trim() && <details><summary>用素材讨论</summary>
      <div className="sixu-reference-discuss-actions">
        <small>{quote.trim() ? '使用选中片段' : '使用当前素材'}</small>
        <Button size="sm" variant="ghost" onClick={() => prepareDiscussion('structure')}>拆解结构</Button>
        <Button size="sm" variant="ghost" onClick={() => prepareDiscussion('interview')}>围绕素材访谈</Button>
      </div>
    </details>}
    <details onToggle={event => setShowExcerpts(event.currentTarget.open)}>
      <summary>这份素材的摘录</summary>
      <div className="sixu-reference-excerpts-body">
      {showExcerpts && <label>查看范围 <select value={scope} onChange={event => {
        setScope(event.target.value as 'article' | 'library')
      }}><option value="article">本文已关联</option><option value="library">整个素材库</option></select></label>}
      {showExcerpts && excerptError && <p className="sixu-inline-error" role="alert">摘录读取失败。{excerpts?.length ? '以下为上次读取的摘录。' : ''}<Button size="sm" variant="ghost" onClick={() => setExcerptRevision(value => value + 1)}>重试</Button></p>}
      {showExcerpts && (excerpts === null ? !excerptError && <small className="sixu-muted" role="status">正在读取…</small>
        : excerpts.length === 0 ? !excerptError && <small className="sixu-muted">{scope === 'article' ? '本文还没有关联这里的摘录。可切换到整个素材库查看。' : '素材库里还没有这份原文的摘录。'}</small>
        : <ul className="max-h-40 overflow-auto">{excerpts.map(item => <li key={item.id}>
          <button className="line-clamp-2 w-full border-b py-2 text-left text-sm" onClick={() => onChange(item)}>{item.content}</button>
          {item.content && <button type="button" className="text-xs underline" onClick={() => locateExcerpt(item)}>在原文中定位</button>}
        </li>)}</ul>)}
      </div>
    </details>
    </div>
    </details>
    {message && <small className="sixu-reference-status" role="status">{message}</small>}
  </aside>
}
