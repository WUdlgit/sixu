'use client'

import { Search } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { PluginViewSurface, PluginViewToolbar } from '@/components/plugins/plugin-view-surface'
import { resolvePluginViewTitle } from '@/app/core/setting/plugins/plugin-display'
import { isPluginDisplayVisible } from '@/lib/plugins/display-preferences'
import { isPluginEnabledInWorkspace } from '@/lib/plugins/internal-types'
import { usePluginLocalization } from '@/lib/plugins/localization'
import { usePluginStore } from '@/stores/plugins'
import { useEditorOutlineStore } from '@/stores/editor-outline'
import { isBuiltInLeftSidebarTab, useSidebarStore } from '@/stores/sidebar'
import useSettingStore from '@/stores/setting'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import { FileSidebar } from '@/app/core/main/file'
import { FileActions } from '@/app/core/main/file/file-actions'
import { CanvasActions, CanvasSidebar } from '@/app/core/main/canvas/canvas-sidebar'
import { Outline } from '@/app/core/main/editor/markdown/outline'
import { SidebarSearch } from '@/app/core/main/sidebar-search'

/** 按需挂载的二级工具抽屉，关闭即卸载，避免常驻隐藏双层侧栏。 */
export function ToolsDrawer() {
  const activeTool = useWritingWorkspace(state => state.toolDrawer)
  if (!activeTool) return null
  return <ToolsDrawerContent activeTool={activeTool} />
}

function ToolsDrawerContent({ activeTool }: { activeTool: string }) {
  const closeToolDrawer = useWritingWorkspace(state => state.closeToolDrawer)
  const outlinePlacement = useSettingStore(state => state.outlinePlacement)
  const outlineEditor = useEditorOutlineStore(state => state.active)
  const t = useTranslations()
  const locale = useLocale()
  const displaySettings = usePluginStore(state => state.deviceSettings)
  const installed = usePluginStore(state => state.installed)
  usePluginLocalization(installed, locale)
  const workspaceId = usePluginStore(state => state.currentWorkspaceId)
  const workspaceStates = usePluginStore(state => state.workspaceStates)

  const pluginTab = installed.flatMap((plugin) => {
    const state = workspaceId ? workspaceStates[workspaceId]?.[plugin.manifest.id] : undefined
    if (!isPluginEnabledInWorkspace(plugin, state)) return []
    return (plugin.manifest.contributes.views ?? [])
      .filter((view) => view.location === 'left-sidebar' && isPluginDisplayVisible(displaySettings, plugin.manifest.id, view.location))
      .map((view) => ({
        id: `${plugin.manifest.id}:${view.id}`,
        title: resolvePluginViewTitle(plugin, view, locale, state?.settings),
      }))
  }).find((tab) => tab.id === activeTool)

  const isFiles = activeTool === 'files'
  const isCanvases = activeTool === 'canvases'
  const isOutline = activeTool === 'outline' && outlinePlacement === 'sidebar'

  const title = isFiles ? '文件管理'
    : isCanvases ? '画布'
    : isOutline ? t('navigation.outline')
    : pluginTab?.title || '工具'

  const searchTab = isBuiltInLeftSidebarTab(activeTool) && activeTool !== 'outline' && activeTool !== 'notes'
    ? activeTool
    : 'files'

  return (
    <Sheet open onOpenChange={(open) => { if (!open) closeToolDrawer() }}>
      <SheetContent side="left" className="w-[340px] max-w-[92vw] gap-0 p-0 sm:max-w-[360px]">
        <SheetHeader className="border-b px-4 py-3 pr-11">
          <div className="flex items-center justify-between gap-2">
            <SheetTitle className="text-base">{title}</SheetTitle>
            <div className="flex items-center gap-1">
              {(isFiles || isCanvases) && (
                <button
                  type="button"
                  className="sixu-icon-button"
                  aria-label="搜索当前列表"
                  title="搜索当前列表"
                  onClick={() => void useSidebarStore.getState().requestSidebarSearchFocus()}
                >
                  <Search />
                </button>
              )}
              {pluginTab ? <PluginViewToolbar viewKey={pluginTab.id} />
                : isFiles ? <FileActions />
                : isCanvases ? <CanvasActions />
                : null}
            </div>
          </div>
          <SheetDescription className="sr-only">{title}</SheetDescription>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {pluginTab ? (
            <div className="min-h-0 flex-1 overflow-y-auto">
              <PluginViewSurface key={pluginTab.id} viewKey={pluginTab.id} toolbarInHeader />
            </div>
          ) : isOutline ? (
            outlineEditor && !outlineEditor.editor.isDestroyed ? (
              <Outline
                key={outlineEditor.documentKey}
                editor={outlineEditor.editor}
                documentKey={outlineEditor.documentKey}
                isOpen
                variant="sidebar"
              />
            ) : (
              <Empty>
                <EmptyHeader>
                  <EmptyTitle>{t('navigation.outline')}</EmptyTitle>
                  <EmptyDescription>{t('editor.outline.sidebarEmpty')}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )
          ) : (
            <SidebarSearch activeTab={searchTab} onNavigate={closeToolDrawer}>
              <div className="min-h-0 flex-1 overflow-hidden">
                {isCanvases ? <CanvasSidebar /> : <FileSidebar />}
              </div>
            </SidebarSearch>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
