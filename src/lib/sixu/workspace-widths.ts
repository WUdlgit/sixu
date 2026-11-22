export type WorkspaceWidths = { sidebar: number; discussion: number }
export const DEFAULT_WORKSPACE_WIDTHS: WorkspaceWidths = { sidebar: 280, discussion: 380 }
export const WORKSPACE_WIDTHS_KEY = 'sixu-workspace-widths-v1'

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

export function normalizeWorkspaceWidths(value: unknown): WorkspaceWidths {
  const saved = value as Partial<WorkspaceWidths> | null
  const valid = (width: unknown, min: number, max: number) => typeof width === 'number' && Number.isFinite(width) && width >= min && width <= max
  return {
    sidebar: valid(saved?.sidebar, 224, 480) ? saved!.sidebar! : DEFAULT_WORKSPACE_WIDTHS.sidebar,
    discussion: valid(saved?.discussion, 300, 640) ? saved!.discussion! : DEFAULT_WORKSPACE_WIDTHS.discussion,
  }
}

/** Reserve a readable editor before accepting stored or dragged column widths. */
export function resolveWorkspaceWidths(preferred: WorkspaceWidths, viewport: number, left: boolean, split: boolean) {
  const width = Math.max(320, viewport)
  const stacked = width <= 900
  const sidebarMax = width <= 640 ? Math.min(480, width - 40)
    : Math.max(224, Math.min(480, width - (split && !stacked ? 676 : 416)))
  const sidebar = left ? clamp(preferred.sidebar, 224, sidebarMax) : 52
  const discussionMax = stacked ? 640 : Math.max(300, Math.min(640, width - sidebar - 376))
  return {
    sidebar, discussion: clamp(preferred.discussion, 300, discussionMax),
    sidebarMin: 224, sidebarMax, discussionMin: 300, discussionMax,
  }
}
