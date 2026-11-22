'use client'

import { useEffect, useState } from 'react'
import { Files, ListTree, Palette, History, MoreHorizontal, MessageCircle, LayoutGrid, Plus, BookOpen, Sparkles, Folder } from 'lucide-react'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useLocale, useTranslations } from 'next-intl'
import { useSidebarStore } from '@/stores/sidebar'
import { CaptureTools } from '@/components/sixu/capture-tools'
import { WorkspaceMenu } from '@/components/sixu/workspace-menu'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import useArticleStore from '@/stores/article'
import { isPluginDisplayVisible } from '@/lib/plugins/display-preferences'
import { usePluginLocalization } from '@/lib/plugins/localization'
import { getPluginIcon } from '@/components/plugins/plugin-icon'
import { isPluginEnabledInWorkspace } from '@/lib/plugins/internal-types'
import { usePluginStore } from '@/stores/plugins'
import { resolvePluginViewTitle } from '@/app/core/setting/plugins/plugin-display'
import useSettingStore, { useSettingsHydrationStore } from '@/stores/setting'
import useChatStore from '@/stores/chat'
import emitter from '@/lib/emitter'
import { getWritingAssetsFolderName } from '@/lib/writing-assets-path'

export function LeftSidebar({ collapsed = false }: { collapsed?: boolean }) {
  const { leftSidebarTab, setLeftSidebarTab } = useSidebarStore()
  const historyOpen = useWritingWorkspace(state => state.historyOpen)
  const surface = useWritingWorkspace(state => state.surface)
  const toolDrawer = useWritingWorkspace(state => state.toolDrawer)
  const libraryTab = useWritingWorkspace(state => state.libraryTab)
  const collection = useWritingWorkspace(state => state.collectionPath)
  const rootFolders = useArticleStore(state => state.fileTree)
  const assetsPath = useSettingStore(state => state.assetsPath)
  const conversations = useChatStore(state => state.conversations)
  const currentConversationId = useChatStore(state => state.currentConversationId)
  const chatLoading = useChatStore(state => state.loading)
  const [navigationBusy, setNavigationBusy] = useState(false)
  const [navigationError, setNavigationError] = useState('')
  const outlinePlacement = useSettingStore(state => state.outlinePlacement)
  const settingsReady = useSettingsHydrationStore(state => state.status === 'ready')
  const t = useTranslations()
  const locale = useLocale()
  const pluginsInitialized = usePluginStore((state) => state.initialized)
  const displaySettings = usePluginStore(state => state.deviceSettings)
  const installed = usePluginStore((state) => state.installed)
  usePluginLocalization(installed, locale)
  const workspaceId = usePluginStore((state) => state.currentWorkspaceId)
  const workspaceStates = usePluginStore((state) => state.workspaceStates)

  const pluginTabs = installed.flatMap((plugin) => {
    const state = workspaceId ? workspaceStates[workspaceId]?.[plugin.manifest.id] : undefined
    const enabled = isPluginEnabledInWorkspace(plugin, state)
    return enabled ? (plugin.manifest.contributes.views ?? [])
      .filter((view) => view.location === 'left-sidebar' && isPluginDisplayVisible(displaySettings, plugin.manifest.id, view.location))
      .map((view) => ({ title: resolvePluginViewTitle(plugin, view, locale, state?.settings), icon: getPluginIcon(view.icon), id: `${plugin.manifest.id}:${view.id}` })) : []
  })

  const extraTabs = [
    { id: 'canvases', title: '画布', icon: Palette },
    ...(outlinePlacement === 'sidebar' ? [{ id: 'outline', title: t('navigation.outline'), icon: ListTree }] : []),
    ...pluginTabs,
  ]

  const allToolIds = new Set(['files', ...extraTabs.map(tab => tab.id)])
  const activeTabAvailable = allToolIds.has(leftSidebarTab)

  useEffect(() => {
    if (!settingsReady || !pluginsInitialized || activeTabAvailable) return
    void setLeftSidebarTab('files')
  }, [activeTabAvailable, pluginsInitialized, setLeftSidebarTab, settingsReady])

  function openTool(tab: string) {
    void setLeftSidebarTab(tab)
    useWritingWorkspace.getState().openToolDrawer(tab)
  }

  async function openDiscussion(id?: number) {
    if (navigationBusy || chatLoading) return
    setNavigationBusy(true); setNavigationError('')
    try {
      if (id === undefined) await useChatStore.getState().startNewConversation()
      else await useChatStore.getState().switchConversation(id)
      useSidebarStore.getState().setWorkspaceMode('conversation')
    } catch { setNavigationError('讨论暂时无法打开，请重试。') }
    finally { setNavigationBusy(false) }
  }

  return (
    <div className="sixu-sidebar-shell" data-collapsed={collapsed} data-surface={surface}>
      <nav className="sixu-navigation-rail" aria-label="功能导航">
        <div className="sixu-eden-brand">
          <strong><Sparkles />{surface === 'chat' ? '写作伙伴' : '思序'}</strong>
          <div role="group" aria-label="切换工作区">
            <button title="讨论" aria-label="讨论工作区" aria-pressed={surface === 'chat'} onClick={() => useWritingWorkspace.getState().setSurface('chat')}><MessageCircle /></button>
            <button title="我的空间" aria-label="创作工作区" aria-pressed={surface !== 'chat'} onClick={() => useWritingWorkspace.getState().setSurface('library')}><LayoutGrid /></button>
          </div>
        </div>
        {surface === 'chat' ? <>
          <button className="sixu-rail-button" aria-label="新讨论" title="新讨论" disabled={navigationBusy || chatLoading} onClick={() => void openDiscussion()}><Plus /><span>新讨论</span></button>
          <button className="sixu-rail-button" aria-label="全部讨论" title="全部讨论" aria-pressed={historyOpen} onClick={() => useWritingWorkspace.getState().setHistoryOpen(true)}><History /><span>全部讨论</span></button>
          <div className="sixu-eden-group-label">开始思考</div>
          {['找几个值得写的选题', '把想法聊清楚', '梳理文章结构'].map(prompt => (
            <button className="sixu-rail-button" aria-label={prompt} title={prompt} key={prompt} onClick={() => emitter.emit('sixu-writing-prompt', prompt)}><Sparkles /><span>{prompt}</span></button>
          ))}
          <div className="sixu-eden-group-label">最近讨论</div>
          {conversations.filter(item => item.messageCount > 0).slice().sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12).map(item => (
            <button key={item.id} disabled={navigationBusy || chatLoading} className="sixu-rail-button sixu-sidebar-conversation" aria-label={item.title} title={item.title} aria-pressed={currentConversationId === item.id} onClick={() => void openDiscussion(item.id)}><MessageCircle /><span title={item.title}>{item.title}</span></button>
          ))}
        </> : <>
          <button className="sixu-rail-button" aria-label="新建文章" title="新建文章" onClick={() => useWritingWorkspace.getState().requestNewArticle(collection)}><Plus /><span>新建文章</span></button>
          <button className="sixu-rail-button" aria-label="素材库" title="素材库" aria-pressed={surface === 'library' && libraryTab === 'sources'} onClick={() => useWritingWorkspace.getState().setLibraryTab('sources')}><BookOpen /><span>素材库</span></button>
          <button className="sixu-rail-button" aria-label="与 AI 讨论" title="与 AI 讨论" onClick={() => useWritingWorkspace.getState().setSurface('chat')}><MessageCircle /><span>与 AI 讨论</span></button>
        </>}
        {surface !== 'chat' && <>
          <div className="sixu-eden-group-label">创作空间</div>
          <button className="sixu-rail-button" aria-label="我的空间" title="我的空间" aria-pressed={surface === 'library' && libraryTab === 'articles' && !collection} onClick={() => useWritingWorkspace.getState().setCollectionPath('')}><LayoutGrid /><span>我的空间</span></button>
        </>}
        {surface !== 'chat' && rootFolders.filter(item => item.isDirectory && item.isLocale && item.name && !item.name.startsWith('.') && item.name !== getWritingAssetsFolderName(assetsPath)).map(item => (
          <button type="button" key={item.name} className="sixu-rail-button sixu-project-nav" title={item.name} aria-label={`项目：${item.name}`} aria-pressed={surface === 'library' && libraryTab === 'articles' && (collection === item.name || collection.startsWith(`${item.name}/`))} onClick={() => useWritingWorkspace.getState().setCollectionPath(item.name)}><Folder /><span>{item.name}</span></button>
        ))}
        <div className="sixu-sidebar-capture" hidden={surface === 'chat'}><CaptureTools /></div>
        <div className="sixu-secondary-tools">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" className="sixu-rail-button" aria-label="更多工具" title="更多工具" data-active={Boolean(toolDrawer)}><MoreHorizontal /><span>更多工具</span></button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="right" align="start" sideOffset={12} className="w-52 max-w-[calc(100vw-24px)]">
              <DropdownMenuLabel>更多工具</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => openTool('files')}><Files />文件管理</DropdownMenuItem>
              {extraTabs.map(tab => (
                <DropdownMenuItem key={tab.id} onSelect={() => openTool(tab.id)}><tab.icon />{tab.title}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {navigationError && <p role="alert" className="sixu-inline-error">{navigationError}</p>}
      </nav>
      <div className="sixu-sidebar-account"><WorkspaceMenu /></div>
    </div>
  )
}
