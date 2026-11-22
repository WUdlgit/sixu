import type { AgentEditorStateSnapshot } from './types'

export interface AgentResourceAdapter {
  getCurrentEditorState: (activeFilePath?: string) => Promise<AgentEditorStateSnapshot | undefined>
}
