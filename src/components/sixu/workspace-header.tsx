'use client'

import { MessageCircle, PanelLeft, Moon, Sun, ArrowLeft, PanelRightClose, Search } from 'lucide-react'
import { useTheme } from 'next-themes'
import { useSidebarStore } from '@/stores/sidebar'
import { usePluginUiStore } from '@/lib/plugins/ui-registry'
import useArticleStore from '@/stores/article'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import { ArticleSaveStatus } from './article-save-status'
import { ArticleRevisionHistory } from './article-revision-history'

export function WorkspaceHeader({ documentActionsRef }: { documentActionsRef?: (node: HTMLDivElement | null) => void } = {}) {
  const expanded = useSidebarStore(state => state.leftSidebarVisible)
  const surface = useWritingWorkspace(state => state.surface)
  const discussionOpen = useWritingWorkspace(state => state.discussionOpen)
  const libraryTab = useWritingWorkspace(state => state.libraryTab)
  const activeTab = useArticleStore(state => state.openTabs.find(tab => tab.id === state.activeTabId))
  const { resolvedTheme, setTheme } = useTheme()
  return <header className="sixu-workspace-header" data-tauri-drag-region>
    <div className="sixu-breadcrumb">
      <button className="sixu-icon-button" aria-label={expanded ? '收起导航' : '打开导航'} aria-expanded={expanded} onClick={() => void useSidebarStore.getState().toggleLeftSidebar()}><PanelLeft /></button>
      {surface === 'document' && <button className="sixu-icon-button" aria-label="返回我的空间" onClick={() => useWritingWorkspace.getState().setLibraryTab('articles')}><ArrowLeft /></button>}
      <span className="sixu-current-title" hidden={surface === 'library'}>{surface === 'library' ? libraryTab === 'sources' ? '素材库' : '我的空间' : surface === 'chat' ? '讨论' : activeTab?.name.replace(/\.(md|markdown|txt)$/i, '') || '创作空间'}</span>
    </div>
    <div className="sixu-header-actions">
      <button type="button" className="sixu-icon-button" title="搜索文章、素材和讨论（Ctrl / ⌘ + Shift + F）" aria-keyshortcuts="Control+Shift+F Meta+Shift+F" aria-label="统一搜索" onClick={()=>useWritingWorkspace.getState().setSearchOpen(true)}><Search /></button>
      {surface === 'document' && <div ref={documentActionsRef} />}
      {surface === 'document' && <ArticleSaveStatus />}
      {surface === 'document' && <ArticleRevisionHistory />}
      {surface !== 'chat' && <button className="sixu-pane-toggle" aria-pressed={discussionOpen} onClick={() => {
        usePluginUiStore.getState().setActiveRightView(null)
        useWritingWorkspace.getState().setDiscussionOpen(!discussionOpen)
      }}>{discussionOpen ? <PanelRightClose /> : <MessageCircle />}<span>{discussionOpen ? '收起讨论' : '并排讨论'}</span></button>}
      <button className="sixu-icon-button" aria-label="切换深浅主题" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}><Sun className="dark:hidden" /><Moon className="hidden dark:block" /></button>
    </div>
  </header>
}
