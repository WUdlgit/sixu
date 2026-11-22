'use client'

import { useSidebarStore } from '@/stores/sidebar'
import { resolveWorkspacePanels } from '@/lib/sixu/workspace-layout'
import { useWritingWorkspace } from '@/stores/writing-workspace'

export function useWorkspacePanels() {
  const left = useSidebarStore(state => state.leftSidebarVisible)
  const surface = useWritingWorkspace(state => state.surface)
  const discussionOpen = useWritingWorkspace(state => state.discussionOpen)
  return resolveWorkspacePanels(left, { surface, discussionOpen })
}
