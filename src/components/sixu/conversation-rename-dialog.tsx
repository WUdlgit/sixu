'use client'

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import useChatStore from '@/stores/chat'
import './conversation-rename-dialog.css'

/** Shared by history entry points. Closing never changes the active conversation. */
export function ConversationRenameDialog({ conversation, onClose }: {
  conversation: { id: number; title: string }
  onClose: () => void
}) {
  const inputId = useId()
  const [title, setTitle] = useState(conversation.title)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const updateTitle = useChatStore(state => state.updateConversationTitle)
  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    return () => { if (dialog?.open) dialog.close() }
  }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (submitting.current) return
    const normalized = title.trim()
    if (!normalized) { setError('请输入对话名称。'); return }
    if (normalized === conversation.title) { onClose(); return }
    submitting.current = true
    setSaving(true)
    setError('')
    try {
      await updateTitle(conversation.id, normalized)
      onClose()
    } catch {
      setError('名称暂时未能保存，请重试。')
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }

  return <dialog ref={dialogRef} aria-labelledby={`${inputId}-title`} aria-describedby={`${inputId}-description`}
    onCancel={event => { if (submitting.current) event.preventDefault() }} onClose={onClose}
    className="sixu-conversation-rename m-auto w-[calc(100%-2rem)] max-w-md max-h-[85dvh] overflow-auto rounded-xl border border-border bg-popover p-6 text-popover-foreground shadow-xl backdrop:bg-black/50">
    <div className="space-y-4">
      <div className="space-y-2">
        <h2 id={`${inputId}-title`} className="text-lg font-semibold">重命名对话</h2>
        <p id={`${inputId}-description`} className="text-sm text-muted-foreground">修改历史列表中的名称，保留原有消息。</p>
      </div>
      <form onSubmit={save} className="space-y-4">
        <label htmlFor={inputId} className="text-sm font-medium">对话名称</label>
        <Input id={inputId} value={title} onChange={event => setTitle(event.target.value)} disabled={saving}
          autoFocus required aria-invalid={Boolean(error)} aria-describedby={error ? `${inputId}-error` : undefined} />
        {error && <p id={`${inputId}-error`} role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving} onClick={onClose}>取消</Button>
          <Button type="submit" disabled={saving || !title.trim()}>{saving ? '保存中…' : '保存名称'}</Button>
        </div>
      </form>
    </div>
  </dialog>
}
