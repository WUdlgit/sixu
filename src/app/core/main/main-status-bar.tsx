'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { PluginStatusBarCenter } from '@/components/plugins/plugin-status-bar-center'

const EDITOR_STATUS_SLOT_ID = 'document-editor-tools'

export function DocumentEditorTools() {
  return <div className="sixu-document-tools" role="group" aria-label="文章工具">
    <div id={EDITOR_STATUS_SLOT_ID} className="contents" />
    <PluginStatusBarCenter />
  </div>
}

export function MainStatusBarPortal({
  active = true,
  inline = false,
  children,
}: {
  active?: boolean
  inline?: boolean
  children: ReactNode
}) {
  const [target, setTarget] = useState<HTMLElement | null>(null)

  useEffect(() => {
    setTarget(document.getElementById(EDITOR_STATUS_SLOT_ID))
  }, [])

  if (inline) return children
  if (!active || !target) return null
  return createPortal(children, target)
}
