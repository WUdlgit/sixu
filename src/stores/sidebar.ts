import { Store } from '@tauri-apps/plugin-store'
import { create } from 'zustand'
import { useWritingWorkspace } from './writing-workspace'


export interface SidebarState {
  setWorkspaceMode: (mode: 'conversation' | 'split') => void
  fileSidebarVisible: boolean
  toggleFileSidebar: () => Promise<void>
  showFileSidebar: () => Promise<void>
  noteSidebarVisible: boolean
  toggleNoteSidebar: () => Promise<void>
  showNoteSidebar: () => Promise<void>
  leftSidebarVisible: boolean
  sidebarSearchFocusRequest: number
  articleCreationRequest: number
  revealArticleCreation: () => void
  requestSidebarSearchFocus: () => Promise<void>
  toggleLeftSidebar: () => Promise<void>
  toggleCenterPanel: () => Promise<void>
  showCenterPanel: () => Promise<void>
  toggleRightSidebar: () => Promise<void>
  leftSidebarTab: string
  setLeftSidebarTab: (tab: string) => Promise<void>
  initSidebarState: () => Promise<void>
}

export const BUILT_IN_LEFT_SIDEBAR_TABS = ['files', 'notes', 'canvases', 'outline'] as const
export type BuiltInLeftSidebarTab = typeof BUILT_IN_LEFT_SIDEBAR_TABS[number]

const builtInLeftSidebarTabs = new Set<string>(BUILT_IN_LEFT_SIDEBAR_TABS)
const PLUGIN_ID_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/
const SAFE_PLUGIN_VIEW_ID_PATTERN = /^[^\u0000-\u001f\u007f]{3,220}$/

export function isBuiltInLeftSidebarTab(tab: string): tab is BuiltInLeftSidebarTab {
  return builtInLeftSidebarTabs.has(tab)
}

function normalizeLeftSidebarTab(value: unknown): string {
  if (typeof value !== 'string') return 'files'
  if (isBuiltInLeftSidebarTab(value)) return value
  const separator = value.indexOf(':')
  if (separator < 0) return 'files'
  const pluginId = value.slice(0, separator)
  const viewId = value.slice(separator + 1)
  return pluginId.length <= 160
    && PLUGIN_ID_PATTERN.test(pluginId)
    && SAFE_PLUGIN_VIEW_ID_PATTERN.test(viewId)
    ? value
    : 'files'
}

// 从 localStorage 获取初始状态
const getInitialState = () => {
  if (typeof window === 'undefined') return { left: true, tab: 'files' }
  
  const leftState = localStorage.getItem('leftSidebarVisible')
  const leftTab = localStorage.getItem('leftSidebarTab')
  const normalizedLeftTab = normalizeLeftSidebarTab(leftTab)
  if (leftTab !== null && leftTab !== normalizedLeftTab) {
    localStorage.setItem('leftSidebarTab', normalizedLeftTab)
  }
  
  return {
    left: leftState !== null ? leftState === 'true' : true,
    tab: normalizedLeftTab,
  }
}

const initialState = getInitialState()

export const useSidebarStore = create<SidebarState>((set, get) => ({
  setWorkspaceMode: (mode) => {
    const workspace = useWritingWorkspace.getState()
    if (mode === 'conversation') {
      workspace.setSurface('chat')
    } else {
      if (workspace.surface === 'chat') workspace.setSurface('document')
      workspace.setDiscussionOpen(true)
    }
  },
  fileSidebarVisible: true,
  toggleFileSidebar: async () => {
    set((state) => ({
      fileSidebarVisible: !state.fileSidebarVisible
    }))
    const store = await Store.load('store.json')
    store.set('fileSidebarVisible', !store.get('fileSidebarVisible'))
  },
  showFileSidebar: async () => {
    set({ fileSidebarVisible: true })
    const store = await Store.load('store.json')
    store.set('fileSidebarVisible', true)
  },
  noteSidebarVisible: true,
  toggleNoteSidebar: async () => {
    set((state) => ({
      noteSidebarVisible: !state.noteSidebarVisible
    }))
    const store = await Store.load('store.json')
    store.set('noteSidebarVisible', !store.get('noteSidebarVisible'))
  },
  showNoteSidebar: async () => {
    set({ noteSidebarVisible: true })
    const store = await Store.load('store.json')
    store.set('noteSidebarVisible', true)
  },
  leftSidebarVisible: initialState.left,
  sidebarSearchFocusRequest: 0,
  articleCreationRequest: 0,
  revealArticleCreation: () => {
    const workspace = useWritingWorkspace.getState()
    workspace.setDiscussionOpen(false)
    workspace.setSection('draft')
    // Inline naming lives in the on-demand file drawer rather than a permanent double sidebar.
    workspace.openToolDrawer('files')
    set(state => ({
      leftSidebarTab: 'files',
      articleCreationRequest: state.articleCreationRequest + 1,
    }))
  },
  requestSidebarSearchFocus: async () => {
    const workspace = useWritingWorkspace.getState()
    const activeDrawer = workspace.toolDrawer
    // When no secondary tool drawer is open, Cmd/Ctrl+F opens the unified search dialog.
    if (!activeDrawer) {
      workspace.setSearchOpen(true)
      return
    }
    const leftSidebarTab = activeDrawer === 'outline' ? 'files' : activeDrawer
    workspace.openToolDrawer(leftSidebarTab)
    set((state) => ({
      leftSidebarTab,
      sidebarSearchFocusRequest: state.sidebarSearchFocusRequest + 1,
    }))
    localStorage.setItem('leftSidebarTab', leftSidebarTab)
    const store = await Store.load('store.json')
    await store.set('leftSidebarTab', leftSidebarTab)
    await store.save()
  },
  toggleLeftSidebar: async () => {
    const { leftSidebarVisible } = get()
    const newState = !leftSidebarVisible
    set({ leftSidebarVisible: newState })
    localStorage.setItem('leftSidebarVisible', String(newState))
    const store = await Store.load('store.json')
    await store.set('leftSidebarVisible', newState)
    await store.save()
  },
  showCenterPanel: async () => {
    useWritingWorkspace.getState().setSurface('document')
  },
  toggleCenterPanel: async () => {
    const workspace = useWritingWorkspace.getState()
    if (workspace.surface === 'chat') {
      workspace.setSurface('document')
      workspace.setDiscussionOpen(true)
    } else if (workspace.discussionOpen) {
      workspace.setSurface('chat')
    }
  },
  toggleRightSidebar: async () => {
    const workspace = useWritingWorkspace.getState()
    if (workspace.surface !== 'chat') workspace.setDiscussionOpen(!workspace.discussionOpen)
  },
  leftSidebarTab: initialState.tab,
  setLeftSidebarTab: async (tab: string) => {
    const normalizedTab = normalizeLeftSidebarTab(tab)
    set({ leftSidebarTab: normalizedTab })
    localStorage.setItem('leftSidebarTab', normalizedTab)
    const store = await Store.load('store.json')
    await store.set('leftSidebarTab', normalizedTab)
    await store.save()
  },
  initSidebarState: async () => {
    const store = await Store.load('store.json')
    const leftState = await store.get<boolean>('leftSidebarVisible')
    const storedLeftTab = await store.get<unknown>('leftSidebarTab')
    
    if (leftState !== null && leftState !== undefined) {
      set({ leftSidebarVisible: leftState })
      localStorage.setItem('leftSidebarVisible', String(leftState))
    }
    if (storedLeftTab !== null && storedLeftTab !== undefined) {
      const leftTab = normalizeLeftSidebarTab(storedLeftTab)
      set({ leftSidebarTab: leftTab })
      localStorage.setItem('leftSidebarTab', leftTab)
      if (storedLeftTab !== leftTab) {
        await store.set('leftSidebarTab', leftTab)
        await store.save()
      }
    }
  },
}))
