'use client'

import { useEffect, useRef } from 'react'
import dynamic from 'next/dynamic'
import useArticleStore from '@/stores/article'
import useSettingStore from '@/stores/setting'
import useMarkStore from '@/stores/mark'
import useCanvasStore from '@/stores/canvas'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import emitter, { type Events } from '@/lib/emitter'
import { editorPathIsSameOrDescendant, editorPathsReferToSameFile } from '@/lib/editor-deactivation'
import { TabContentErrorBoundary } from '@/components/tab-content-error-boundary'
import { MdEditor } from './markdown/md-editor-wrapper'
import { ImageEditor } from './image/image-editor'
import { WritingWelcome } from '@/components/sixu/writing-welcome'
import { UnsupportedFile } from './unsupported-file'
import { getRecordIdFromTabPath } from '../mark/mark-record-tab'
import { getCanvasIdFromTabPath } from '../canvas/canvas-tab'
import { focusEditorWindowForPath } from '@/lib/editor-windows'
import { parsePluginEditorTabPath } from '@/lib/plugins/editor-tab'

const FolderView = dynamic(() => import('./folder').then(module => module.FolderView))
const MarkDetailPanel = dynamic(() => import('../mark/mark-detail-panel').then(module => module.MarkDetailPanel))
const PluginViewSurface = dynamic(() => import('@/components/plugins/plugin-view-surface').then(module => module.PluginViewSurface))
const CanvasEditor = dynamic(
  () => import('../canvas/canvas-editor').then(module => module.CanvasEditor),
  { ssr: false },
)

const MARKDOWN_EXTENSIONS = new Set(['md', 'markdown', 'txt'])
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'svg'])

export function EditorLayout() {
  const path = useArticleStore(state => state.activeFilePath)
  const tab = useArticleStore(state => state.openTabs.find(item => item.id === state.activeTabId))
  const request = useArticleStore(state => state.pendingFileTabOpenRequest)
  const workspacePath = useSettingStore(state => state.workspacePath)
  const surface = useWritingWorkspace(state => state.surface)
  const tabContentsRef = useRef<Record<string, string>>({})
  const tabContentsWorkspacePathRef = useRef(workspacePath)
  if (tabContentsWorkspacePathRef.current !== workspacePath) {
    tabContentsWorkspacePathRef.current = workspacePath
    tabContentsRef.current = {}
  }

  // File opens publish a path. Legacy tool launchers still publish a tab ID.
  useEffect(() => useArticleStore.subscribe((next, previous) => {
    if (next.activeTabId === previous.activeTabId || next.activeFilePath !== previous.activeFilePath) return
    const target = next.openTabs.find(item => item.id === next.activeTabId)
    if (!target) return
    const nextPath = !target.kind || target.kind === 'file' ? target.path : ''
    if (nextPath !== next.activeFilePath) void next.setActiveFilePath(nextPath, true, { createIfMissing: false })
  }), [])

  useEffect(() => {
    const state = useArticleStore.getState()
    if (!path || path !== state.activeFilePath) return
    let disposed = false
    const isCurrent = () => !disposed && useArticleStore.getState().activeFilePath === path
    async function alignSelection() {
      if (tab?.path !== path) {
        const owned = await focusEditorWindowForPath(path, { shouldFocus: isCurrent }).catch(() => false)
        if (!isCurrent()) return
        if (owned) {
          await state.setActiveFilePath(tab?.path || '', true, { createIfMissing: false })
          return
        }
        const name = path.split(/[\\/]/).pop() || path
        await state.addTab({ id: crypto.randomUUID(), path, name: request?.name || name, kind: 'file',
          isFolder: request?.isFolder ?? !name.includes('.') }, { deactivationAlreadyPrepared: true })
      }
      if (request?.path === path) state.consumeFileTabOpenRequest(request.id)
    }
    void alignSelection()
    return () => { disposed = true }
  }, [path, tab, request])

  const canvasId = !path && tab ? getCanvasIdFromTabPath(tab.path) : null
  const markId = !path && tab ? getRecordIdFromTabPath(tab.path) : null
  useEffect(() => { useCanvasStore.getState().setActiveCanvasId(canvasId) }, [canvasId])
  useEffect(() => { useMarkStore.getState().setActiveMarkId(markId) }, [markId])

  useEffect(() => {
    const handleFileContentUpdated = (event: Events['editor-file-content-updated']) => {
      tabContentsRef.current[event.path] = event.content
      const previewTab = useArticleStore.getState().openTabs.find(tab => (
        tab.path === event.path && tab.preview
      ))
      if (previewTab) {
        void useArticleStore.getState().setTabDisposition(previewTab.id, 'regular')
      }
      queueMicrotask(() => emitter.emit('sync-content-updated', event))
    }
    const handleFilePathChanged = (event: Events['editor-file-path-changed']) => {
      const content = event.content ?? tabContentsRef.current[event.oldPath]
      delete tabContentsRef.current[event.oldPath]
      if (typeof content === 'string') tabContentsRef.current[event.newPath] = content
    }
    const handleNavigationPathMoved = (event: Events['editor-navigation-path-moved']) => {
      const movedContents: Array<[string, string]> = []
      for (const [path, content] of Object.entries(tabContentsRef.current)) {
        const nextPath = path === event.oldPath
          ? event.newPath
          : path.startsWith(`${event.oldPath}/`)
            ? `${event.newPath}${path.slice(event.oldPath.length)}`
            : path
        if (nextPath === path) continue
        delete tabContentsRef.current[path]
        movedContents.push([nextPath, content])
      }
      for (const [path, content] of movedContents) {
        tabContentsRef.current[path] = content
      }
    }
    const handleNavigationPathDeleted = (event: Events['editor-navigation-path-deleted']) => {
      for (const path of Object.keys(tabContentsRef.current)) {
        const deleted = event.isFolder
          ? editorPathIsSameOrDescendant(path, event.path, event.workspaceRoot)
          : editorPathsReferToSameFile(path, event.path, event.workspaceRoot)
        if (deleted) delete tabContentsRef.current[path]
      }
    }
    const invalidateInactive = (event: Events['sync-content-updated']) => {
      if (event.path !== useArticleStore.getState().activeFilePath) delete tabContentsRef.current[event.path]
    }
    emitter.on('sync-content-updated', invalidateInactive)
    emitter.on('editor-file-content-updated', handleFileContentUpdated)
    emitter.on('editor-file-path-changed', handleFilePathChanged)
    emitter.on('editor-navigation-path-moved', handleNavigationPathMoved)
    emitter.on('editor-navigation-path-deleted', handleNavigationPathDeleted)
    return () => {
      emitter.off('sync-content-updated', invalidateInactive)
      emitter.off('editor-file-content-updated', handleFileContentUpdated)
      emitter.off('editor-file-path-changed', handleFilePathChanged)
      emitter.off('editor-navigation-path-moved', handleNavigationPathMoved)
      emitter.off('editor-navigation-path-deleted', handleNavigationPathDeleted)
    }
  }, [])

  const draftVisible = useWritingWorkspace(state => state.section === 'draft')
  const active = surface === 'document'
  const extension = path.split('.').pop()?.toLowerCase() || ''
  const plugin = !path && tab ? parsePluginEditorTabPath(tab.path) : null
  const back = () => useWritingWorkspace.getState().setLibraryTab('articles')
  let content
  if (path && tab?.path !== path) return null
  if (path && tab?.isFolder) content = <FolderView folderPath={path} />
  else if (path && MARKDOWN_EXTENSIONS.has(extension)) content = <MdEditor filePath={path} tabContentsRef={tabContentsRef} isActive />
  else if (path && IMAGE_EXTENSIONS.has(extension)) content = <ImageEditor filePath={path} isActive={active} />
  else if (path) content = <UnsupportedFile filePath={path} />
  else if (canvasId) content = <CanvasEditor canvasId={canvasId} isActive={active} />
  else if (markId !== null) content = <MarkDetailPanel markId={markId} onClose={back} isActive={active} />
  else if (plugin) content = <PluginViewSurface viewKey={`${plugin.pluginId}:${plugin.viewId}`} active={active} fill />
  else content = <WritingWelcome enableShortcuts={active && draftVisible} />
  return <TabContentErrorBoundary key={JSON.stringify([workspacePath, path || tab?.id])} tabName={tab?.name || '创作空间'} onClose={back}>
    <div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">{content}</div>
  </TabContentErrorBoundary>
}
