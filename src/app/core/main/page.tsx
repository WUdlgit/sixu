'use client'

import dynamic from 'next/dynamic'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { Store } from '@tauri-apps/plugin-store'
import { LeftSidebar } from './left-sidebar'
import { EditorLayout } from './editor/editor-layout'
import { PluginRightSidebar } from '@/components/plugins/plugin-right-sidebar'
import { WorkspaceHeader } from '@/components/sixu/workspace-header'
import { DocumentWorkspace } from '@/components/sixu/document-workspace'
import { useSidebarStore } from '@/stores/sidebar'
import { useWorkspacePanels } from '@/hooks/use-workspace-panels'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import useArticleStore from '@/stores/article'
import { restoreEditorWindows } from '@/lib/editor-windows'
import { DocumentEditorTools } from './main-status-bar'
import { useWorkspaceWidths } from '@/hooks/use-workspace-widths'
import { WorkspaceResizeHandle } from '@/components/sixu/workspace-resize-handle'
import { WorkspaceLibrary } from '@/components/sixu/workspace-library'
import { NewArticleDialog } from '@/components/sixu/new-article-dialog'
import { GlobalSearch } from '@/components/sixu/global-search'
import { ToolsDrawer } from '@/components/sixu/tools-drawer'
import { WorkspaceFileRuntime } from '@/components/sixu/workspace-file-runtime'
import './workspace.css'

function Page() {
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null)
  const panels = useWorkspacePanels()
  const widths = useWorkspaceWidths(panels.left, panels.center && panels.right)
  const surface = useWritingWorkspace(state => state.surface)
  const documentTabId = useArticleStore(state => {
    const tab = state.openTabs.find(item => item.id === state.activeTabId)
    return tab && tab.kind !== 'blank' && tab.path ? tab.id : ''
  })
  const previousDocumentTab = useRef(documentTabId)
  useEffect(() => {
    if (documentTabId && previousDocumentTab.current !== documentTabId) {
      useWritingWorkspace.getState().setSurface('document')
      useWritingWorkspace.getState().setSection('draft')
    }
    previousDocumentTab.current = documentTabId
  }, [documentTabId])
  useEffect(() => {
    void restoreEditorWindows()
    void useSidebarStore.getState().initSidebarState()
    async function saveCurrentPage() {
      const store = await Store.load('store.json')
      await store.set('currentPage', '/core/main')
      await store.save()
    }
    void saveCurrentPage()
  }, [])

  // Modes only change visibility: editor and composer remain mounted.
  return <div className="sixu-workspace" data-surface={surface} data-left={panels.left} data-center={panels.center} data-right={panels.right}
    style={{ '--sixu-sidebar-width': `${widths.sidebar}px`, '--sixu-discussion-width': `${widths.discussion}px` } as CSSProperties}>
    <button className="sixu-navigation-dismiss" aria-label="收起项目导航" hidden={!panels.left} onClick={() => void useSidebarStore.getState().toggleLeftSidebar()} />
    <aside id="sixu-workspace-navigation" className="sixu-navigation" aria-label="工作区导航" data-expanded={panels.left}>
      <LeftSidebar collapsed={!panels.left} />
      {panels.left && <WorkspaceResizeHandle className="sixu-sidebar-resizer" label="调整侧栏宽度" controls="sixu-workspace-navigation"
        size={widths.sidebar} min={widths.sidebarMin} max={widths.sidebarMax} onResize={width => widths.resize('sidebar', width)} onCommit={widths.commit} onReset={() => widths.reset('sidebar')} />}
    </aside>
    <div className="sixu-main-shell">
      <WorkspaceHeader documentActionsRef={setHeaderSlot} />
      <div className="sixu-workspace-content">
        <section className="sixu-document-panel" aria-label="文章工作区" hidden={!panels.center}>
          <div className="sixu-document-host" hidden={surface === 'library'}><DocumentWorkspace headerSlot={headerSlot}><EditorLayout /><DocumentEditorTools /></DocumentWorkspace></div>
          {surface === 'library' && <WorkspaceLibrary />}
        </section>
        <aside id="sixu-workspace-discussion" className="sixu-discussion-panel" aria-label="写作讨论" hidden={!panels.right}>
          {panels.center && panels.right && <WorkspaceResizeHandle className="sixu-discussion-resizer" label="调整讨论区宽度" controls="sixu-workspace-discussion"
            size={widths.discussion} min={widths.discussionMin} max={widths.discussionMax} reverse onResize={width => widths.resize('discussion', width)} onCommit={widths.commit} onReset={() => widths.reset('discussion')} />}
          <PluginRightSidebar />
        </aside>
      </div>
      <WorkspaceFileRuntime />
      <ToolsDrawer />
      <NewArticleDialog />
      <GlobalSearch />
    </div>
  </div>
}

export default dynamic(() => Promise.resolve(Page), { ssr: false })
