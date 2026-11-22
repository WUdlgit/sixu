import type { AgentResourceAdapter } from '@/lib/agent/agent-resource-adapter'
import { readCurrentEditorState } from '@/lib/agent/tools/editor-tools'

export const chatAgentResourceAdapter: AgentResourceAdapter = {
  getCurrentEditorState: async (activeFilePath) => (
    activeFilePath
      ? await readCurrentEditorState().catch(() => undefined)
      : undefined
  ),
}
