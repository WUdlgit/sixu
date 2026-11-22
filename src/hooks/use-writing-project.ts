'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import useArticleStore from '@/stores/article'
import useSettingStore from '@/stores/setting'
import { getCurrentEditorWorkspaceRoot } from '@/lib/editor-deactivation'
import { getWritingArticleIdentity } from '@/lib/sixu/article-context-model'
import { getOrCreateWritingProject, listVisibleSources, listProjectConversations, type VisibleSource, type WritingProject } from '@/db/writing-projects'
import type { Mark } from '@/db/marks'
import { readResumeNote, type ResumeNote } from '@/db/writing-projects'
import type { Conversation } from '@/db/conversations'
import emitter from '@/lib/emitter'

export interface WritingProjectData { project: WritingProject; sources: Mark[]; visibleSources: VisibleSource[]; conversations: Conversation[]; resumeNote?: ResumeNote | null }

/** Results belong to one workspace and tab; late reads never fill another article. */
export function useWritingProject(enabled = true) {
  const tab = useArticleStore(state => state.openTabs.find(item => item.id === state.activeTabId))
  const workspacePath = useSettingStore(state => state.workspacePath)
  const owner = JSON.stringify([workspacePath, tab?.id, tab?.path, tab?.kind, tab?.isFolder])
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<{ owner: string; loading: boolean; error: string; data: WritingProjectData | null }>({ owner: '', loading: false, error: '', data: null })
  const currentOwner = useRef(owner)
  currentOwner.current = owner
  const refresh = useCallback(() => setRevision(value => value + 1), [])
  useEffect(() => {
    if (!enabled) return
    let active = true
    setState(previous => ({ owner, loading: true, error: '', data: previous.owner === owner ? previous.data : null }))
    void (async () => {
      if (!tab || tab.isFolder || (tab.kind && tab.kind !== 'file') || !/\.(md|markdown)$/i.test(tab.path)) return null
      const root = await getCurrentEditorWorkspaceRoot()
      const identity = getWritingArticleIdentity(root, tab)
      if (!identity || !active) return null
      const project = await getOrCreateWritingProject(identity)
      const [visibleSources, conversations, resumeNote] = await Promise.all([listVisibleSources({ projectId: project.id }), listProjectConversations(project.id), readResumeNote(project.id)])
      return { project, visibleSources, sources: visibleSources.filter(source => source.directlyLinked), conversations, resumeNote }
    })().then(data => {
      if (active) setState({ owner, data, loading: false, error: '' })
    }).catch(() => {
      if (active) setState({ owner, data: null, loading: false, error: '本文资料读取失败。请重试，已有内容没有被清空。' })
    })
    return () => { active = false }
  // Identity strings avoid reloading when unrelated tab properties change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, owner, revision])
  useEffect(() => {
    emitter.on('sixu-project-updated', refresh)
    return () => emitter.off('sixu-project-updated', refresh)
  }, [refresh])
  const data = state.owner === owner ? state.data : null
  return { data, loading: state.owner !== owner || state.loading, error: state.owner === owner ? state.error : '', refresh,
    isCurrent: () => currentOwner.current === owner,
  }
}
