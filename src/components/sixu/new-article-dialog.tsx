'use client'

import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useWritingWorkspace } from '@/stores/writing-workspace'
import useArticleStore from '@/stores/article'
import useSettingStore from '@/stores/setting'
import { assertArticleLibraryRoot, createNamedArticle, getArticleLibraryRoot } from '@/lib/sixu/article-library-files'
import { articleFileName } from '@/lib/sixu/article-library-model'

export function NewArticleDialog() {
  const folder = useWritingWorkspace(state => state.newArticleLocation)
  return folder === null ? null : <ArticleNaming key={folder} folder={folder} />
}

export function ArticleNaming({ folder }: { folder: string }) {
  const id = useId()
  const workspacePath = useSettingStore(state => state.workspacePath)
  const owner = useRef(workspacePath)
  const [title, setTitle] = useState('')
  const [root, setRoot] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [created, setCreated] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const running = useRef(false)
  const mounted = useRef(true)
  const savedPath = useRef('')
  useEffect(() => {
    mounted.current = true
    void getArticleLibraryRoot().then(value => { if (mounted.current) setRoot(value) })
      .catch(() => { if (mounted.current) setError('无法读取工作区位置，请关闭后重试。') })
    return () => { mounted.current = false }
  }, [])
  useEffect(() => { if (error && !saving && !created) input.current?.focus() }, [error, saving, created])
  function close() { if (!running.current) useWritingWorkspace.getState().closeNewArticle() }
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (running.current || !root) return
    if (owner.current !== useSettingStore.getState().workspacePath) { setError('工作区已切换，请关闭后重新创建。'); return }
    try { if (!savedPath.current) articleFileName(title) }
    catch (failure) { setError((failure as Error).message); input.current?.focus(); return }
    running.current = true; setSaving(true); setError('')
    try {
      if (!savedPath.current) {
        savedPath.current = await createNamedArticle(title, folder, root)
        if (mounted.current) setCreated(savedPath.current)
      }
      await assertArticleLibraryRoot(root)
      useArticleStore.getState().insertLocalEntry(savedPath.current, false)
      await useArticleStore.getState().setActiveFilePath(savedPath.current, true, { tabOpenMode: 'pinned' })
      await assertArticleLibraryRoot(root)
      if (useArticleStore.getState().activeFilePath !== savedPath.current) throw new Error('当前文章未能切换，请先处理保存或打开提示。')
      if (mounted.current) {
        const workspace = useWritingWorkspace.getState()
        workspace.setSection('draft'); workspace.setSurface('document'); workspace.closeNewArticle()
      }
    } catch (failure) {
      if (mounted.current) setError(savedPath.current
        ? `文章已创建，暂未打开。文件已保留，可重试打开或稍后在我的空间查找。${(failure as Error).message || ''}`
        : (failure as Error).message || '创建失败，请检查目录权限后重试。')
    } finally { running.current = false; if (mounted.current) setSaving(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open) close() }}><DialogContent className="sixu-new-article-dialog sm:max-w-md" onEscapeKeyDown={event => { if (running.current) event.preventDefault() }} onPointerDownOutside={event => event.preventDefault()}>
    <DialogHeader><DialogTitle>新建文章</DialogTitle><DialogDescription>为这个想法起个名字，接着开始写作。</DialogDescription></DialogHeader>
    <form method="post" onSubmit={submit} aria-labelledby={`${id}-label`} className="sixu-new-article-form">
      <label id={`${id}-label`} htmlFor={id}>文章标题</label>
      <Input ref={input} id={id} name="title" value={title} onChange={event => { setTitle(event.target.value); setError('') }} autoFocus required maxLength={129} disabled={saving || Boolean(created)} aria-invalid={Boolean(error) && !created} aria-describedby={`${id}-hint${error ? ` ${id}-error` : ''}`} />
      <p id={`${id}-hint`} className="sixu-muted">保存到：我的空间{folder ? ` / ${folder}` : ''}。自动保存为 Markdown 文件。</p>
      {error && <p id={`${id}-error`} role="alert" className="sixu-inline-error">{error}</p>}
      {created && <p role="status" className="sixu-muted">已创建：{created}</p>}
      <div className="sixu-dialog-actions"><Button type="button" variant="outline" disabled={saving} onClick={close}>{created ? '稍后打开' : '取消'}</Button><Button type="submit" disabled={saving || !root}>{saving ? '正在处理…' : created ? '重试打开' : '创建并开始写作'}</Button></div>
    </form>
  </DialogContent></Dialog>
}
