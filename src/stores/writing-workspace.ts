import type { Mark } from '@/db/marks'
import { create } from 'zustand'

export type DocumentSection = 'overview' | 'draft' | 'outline' | 'sources'
export type WorkspaceSurface = 'library' | 'document' | 'chat'

/** View state only; documents and sessions retain their existing identities. */
export const useWritingWorkspace = create<{
  chapterFocus: {owner: string; id: string} | null
  focusChapter: (owner: string, id: string) => void
  messageJump: { conversationId: number; messageId: number } | null
  surface: WorkspaceSurface
  setSurface: (surface: WorkspaceSurface) => void
  /** On-demand drawer for legacy secondary tools (files, canvases, plugin sidebar views). */
  toolDrawer: string | null
  openToolDrawer: (tool: string) => void
  closeToolDrawer: () => void
  libraryTab: 'articles' | 'sources'
  setLibraryTab: (tab: 'articles' | 'sources') => void
  collectionPath: string
  setCollectionPath: (path: string) => void
  newArticleLocation: string | null
  requestNewArticle: (folder?: string) => void
  closeNewArticle: () => void
  reference: { owner: string; mark: Mark; findQuote?: string; offset?: number } | null
  readReference: (owner: string, mark: Mark, findQuote?: string, offset?: number) => void
  referenceOwner: string | null
  setReferenceOwner: (owner: string | null) => void
  discussionOpen: boolean
  setDiscussionOpen: (open: boolean) => void
  section: DocumentSection
  setSection: (section: DocumentSection) => void
  historyOpen: boolean
  setHistoryOpen: (open: boolean) => void
  searchOpen: boolean
  setSearchOpen: (open: boolean) => void
}>(set => ({
  chapterFocus: null, focusChapter: (owner,id) => set({ chapterFocus:{owner,id}, surface:"document", section:"draft", reference:null, referenceOwner:null, discussionOpen:false }),
  messageJump: null,
  surface: 'library', setSurface: surface => set({ surface }),
  toolDrawer: null,
  openToolDrawer: tool => set({ toolDrawer: tool }),
  closeToolDrawer: () => set({ toolDrawer: null }),
  libraryTab: 'articles', setLibraryTab: libraryTab => set({ libraryTab, surface: 'library' }),
  collectionPath: '', setCollectionPath: collectionPath => set({ collectionPath, libraryTab: 'articles', surface: 'library' }),
  newArticleLocation: null, requestNewArticle: (folder = '') => set({ newArticleLocation: folder }), closeNewArticle: () => set({ newArticleLocation: null }),
  reference: null, readReference: (owner, mark, findQuote, offset) => set({ chapterFocus:null, reference: { owner, mark, findQuote, offset }, referenceOwner: owner, discussionOpen: false }),
  referenceOwner: null, setReferenceOwner: referenceOwner => set({ chapterFocus:null, referenceOwner, reference: null, discussionOpen: false }),
  discussionOpen: false, setDiscussionOpen: discussionOpen => set(state => ({ discussionOpen, chapterFocus: discussionOpen ? null : state.chapterFocus, reference: discussionOpen ? null : state.reference, referenceOwner: discussionOpen ? null : state.referenceOwner })),
  section: 'draft', setSection: section => set({ section }), historyOpen: false, setHistoryOpen: historyOpen => set({ historyOpen }),
  searchOpen: false, setSearchOpen: searchOpen => set({ searchOpen }),
}))
