import type { WorkspaceSurface } from '@/stores/writing-workspace'

export function resolveWorkspacePanels(
  left: boolean,
  workspace: { surface: WorkspaceSurface; discussionOpen: boolean },
) {
  const chat = workspace.surface === 'chat'
  return { left, center: !chat, right: chat || workspace.discussionOpen }
}
