'use client'

import { createPortal } from 'react-dom'
import { useEffect, useId, type ReactNode } from 'react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { FileText, ListTree, MessageCircle, Link2, ChevronDown, ArrowLeft } from 'lucide-react'
import useArticleStore from '@/stores/article'
import { useSidebarStore } from '@/stores/sidebar'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import { useEditorOutlineStore } from '@/stores/editor-outline'
import { usePluginUiStore } from '@/lib/plugins/ui-registry'
import { Outline } from '@/app/core/main/editor/markdown/outline'
import { Button } from '@/components/ui/button'
import emitter, { type Events } from '@/lib/emitter'
import useSettingStore from '@/stores/setting'
import { WritingHome } from './writing-home'
import type { Mark } from '@/db/marks'
import { AnswerInsertion } from './answer-insertion'
import { ChapterPlan } from './chapter-plan'
import { ReferenceReader } from './reference-reader'
import { SourceLibrary } from './source-library'
import { ArticleProject } from './article-project'
import { ResumeCard } from './resume-card'
import { useWritingProject } from '@/hooks/use-writing-project'
import useChatStore from '@/stores/chat'

export function DocumentWorkspace({ children, headerSlot }: { children: ReactNode; headerSlot: HTMLElement | null }) {
  const id = useId()
  const section = useWritingWorkspace(state => state.section)
  const setSection = useWritingWorkspace(state => state.setSection)
  const tab = useArticleStore(state => state.openTabs.find(item => item.id === state.activeTabId))
  const outline = useEditorOutlineStore(state => state.active)
  const hasDocument = Boolean(tab && !tab.isFolder && (!tab.kind || tab.kind === 'file') && /\.(md|markdown)$/i.test(tab.path))
  const { data, loading, error, refresh } = useWritingProject()
  const focus = useWritingWorkspace(state => state.chapterFocus)
  const reference = useWritingWorkspace(state => state.reference)
  const owner = useWritingWorkspace(state => state.referenceOwner)
  const panelOpen = !!data && owner === data.project.id
  function closeReference() {
    useWritingWorkspace.getState().setReferenceOwner(null)
    if (outline && !outline.editor.isDestroyed && outline.editor.view.dom.getClientRects().length) {
      outline.editor.view.focus()
    }
  }
  function readReference(mark: Mark, findQuote?: string, offset?: number) {
    if (!data) return
    useWritingWorkspace.getState().readReference(data.project.id, mark, findQuote, offset)
  }
  const reading = panelOpen && reference && reference.owner === data?.project.id ? reference.mark : null
  useEffect(() => {
    function openReference(request: Events['sixu-open-reference']) {
      if (!data || !tab || tab.path !== request.path
        || useArticleStore.getState().activeFilePath !== request.path
        || useSettingStore.getState().workspacePath !== request.workspace) return
      useWritingWorkspace.getState().readReference(data.project.id, request.mark, request.findQuote, request.offset)
      setSection('draft')
      useWritingWorkspace.getState().setSurface('document')
      request.accept()
    }
    emitter.on('sixu-open-reference', openReference)
    return () => emitter.off('sixu-open-reference', openReference)
  }, [data, tab, setSection])
  const currentConversation = useChatStore(state => state.currentConversationId)
  const temporary = useChatStore(state => state.isTemporaryConversation)
  const contextEnabled = !temporary && data?.conversations.some(item => item.id === currentConversation)
  const actions = <nav className="sixu-document-actions" aria-label="创作内容">
      {section !== 'draft' && <button type="button" className="sixu-doc-return" aria-label="回到正文" onClick={() => setSection('draft')}><ArrowLeft />正文</button>}
      {section === 'draft' && data && tab && <AnswerInsertion key={data.project.id} path={tab.path} />}
      {section === 'draft' && data && <Button size="sm" variant="ghost" aria-pressed={panelOpen} onClick={() => {
        if (panelOpen) closeReference()
        else useWritingWorkspace.getState().setReferenceOwner(data.project.id)
      }}>参考资料</Button>}
      <DropdownMenu><DropdownMenuTrigger asChild><button type="button" className="sixu-context-status" data-enabled={Boolean(contextEnabled)} title="查看创作说明、大纲与素材；关联讨论会包含所在项目的共享素材"><Link2 />{contextEnabled ? '本文上下文已启用' : '文章上下文'}<ChevronDown /></button></DropdownMenuTrigger><DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => setSection('overview')}><FileText />创作说明与关联讨论</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setSection('outline')}><ListTree />章节提纲与正文标题</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setSection('sources')}><Link2 />本文素材</DropdownMenuItem>
      </DropdownMenuContent></DropdownMenu>
    </nav>
  return <div className="sixu-document-workspace">
    {headerSlot && createPortal(actions, headerSlot)}
    {section === 'draft' && data && <ResumeCard key={data.project.id} data={data} reading={reading}
      onRead={readReference} />}
    {error && <div className="sixu-inline-error" role="alert">{error}<button onClick={refresh}>重试</button></div>}
    <div className="sixu-draft-with-reference" hidden={section !== 'draft'}>
    <div id={`${id}-panel-draft`} role="region" aria-label="文章正文" className="sixu-live-editor" hidden={section !== 'draft'}>{children}</div>
      {section === 'draft' && data && focus?.owner === data.project.id && <aside className="sixu-reference-reader" aria-label="本节写作资料"><ChapterPlan key={focus.id} data={data} focusId={focus.id}/></aside>}
      {panelOpen && data && <aside key={data.project.id} className="sixu-reference-reader sixu-reference-picker" aria-label="挑选参考资料" hidden={!!reading}>
        <header><strong>参考资料</strong><Button size="sm" variant="ghost" onClick={closeReference}>收起</Button></header>
        <SourceLibrary data={data} picker onReadAlongside={readReference} />
      </aside>}
      {reading && data && <ReferenceReader key={JSON.stringify([data.project.id, reading.id])} mark={reading} sources={data.sources}
        projectId={data.project.id} articlePath={tab?.path} findQuote={reference?.findQuote} offset={reference?.offset} onChange={readReference}
        onBack={() => useWritingWorkspace.getState().setReferenceOwner(data.project.id)} onClose={closeReference} />}
    </div>
    <section id={`${id}-panel-overview`} role="region" aria-label="创作说明" className="sixu-document-view" hidden={section !== 'overview'}>
      <div className="sixu-view-heading"><h1>{hasDocument ? '创作说明' : '从一个想法开始'}</h1><p>{hasDocument ? tab?.name.replace(/\.(md|markdown)$/i,'') : '先打开或创建一篇文章。'}</p></div>
      {hasDocument ? data ? <ArticleProject key={data.project.id} data={data} /> : <p role="status" className="sixu-muted">{loading ? '正在读取本文工作台…' : '本文工作台暂不可用，请重试。'}</p> : <WritingHome />}
    </section>
    <section id={`${id}-panel-outline`} role="region" aria-label="文章大纲" className="sixu-document-view sixu-outline-view" hidden={section !== 'outline'}>
      {section === 'outline' && data && <ChapterPlan key={data.project.id} data={data} />}
      <div className="sixu-outline-headings-card">
        <div className="sixu-outline-headings-bar">
          <div className="sixu-view-heading"><ListTree /><h1>正文标题</h1><p>来自当前正文标题，点击后回到对应段落。</p></div>
          <Button variant="outline" size="sm" onClick={() => {
            usePluginUiStore.getState().setActiveRightView(null)
            useSidebarStore.getState().setWorkspaceMode('split')
            emitter.emit('sixu-writing-prompt','请和我讨论当前文章的结构。先指出一个值得澄清的问题，不直接改写正文。')
          }}><MessageCircle />讨论文章结构</Button>
        </div>
        {outline && !outline.editor.isDestroyed ? <Outline editor={outline.editor} documentKey={outline.documentKey} isOpen variant="sidebar" onHeadingSelect={() => setSection('draft')} /> : <div className="sixu-empty-view"><ListTree /><h2>先打开一篇文章</h2><p>正文中的标题会出现在这里。添加一级或二级标题，逐步组织文章。</p><Button variant="outline" onClick={() => setSection('draft')}>回到正文</Button></div>}
      </div>
    </section>
    <section id={`${id}-panel-sources`} role="region" aria-label="本文素材" className="sixu-document-view" hidden={section !== 'sources'}>{section === 'sources' && <SourceLibrary key={data?.project.id || "library"} data={data} onReadAlongside={data ? (mark, findQuote, offset) => {
      readReference(mark, findQuote, offset)
      setSection('draft')
    } : undefined} />}</section>
  </div>
}
