'use client'

import { useEffect, useState } from 'react'
import useArticleStore from '@/stores/article'
import useSettingStore from '@/stores/setting'
import { articleSaveKey, useArticleSaveState } from '@/stores/article-save-state'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'

export function ArticleSaveStatus() {
  const path = useArticleStore(state => state.activeFilePath)
  const workspace = useSettingStore(state => state.workspacePath)
  const status = useArticleSaveState(state => state.entries[articleSaveKey(workspace, path)])
  const [retrying, setRetrying] = useState(false)
  const [copyStatus, setCopyStatus] = useState('')
  useEffect(()=>setCopyStatus(''),[path,workspace,status?.revision])
  if (!path || !/\.(md|markdown)$/i.test(path)) return null
  async function retry() {
    if (retrying) return
    setRetrying(true)
    try { await useArticleStore.getState().flushPendingArticleSave(path) }
    catch { /* The failed content remains queued and the error stays visible. */ }
    finally { setRetrying(false) }
  }
  async function copyDraft() {
    const draft=useArticleStore.getState().getPendingArticleContent(path)
    if(draft===undefined){setCopyStatus('请在正文中手动复制。');return}
    try{await writeText(draft);setCopyStatus('未保存草稿已复制。')}
    catch{setCopyStatus('复制失败，请在正文中手动复制。')}
  }
  return <div className="sixu-save-status" data-phase={status?.phase || 'idle'}>
    {status?.phase === 'error' ? <span role="alert">保存失败，草稿仍保留 <button type="button" disabled={retrying} onClick={() => void retry()}>{retrying ? '正在重试…' : '重试保存'}</button><button type="button" onClick={()=>void copyDraft()}>复制草稿</button>{copyStatus&&<small>{copyStatus}</small>}</span>
      : <span role="status" aria-live={status?.phase === 'saved' ? 'polite' : 'off'}>{status?.phase === 'pending' ? '等待保存' : status?.phase === 'saving' ? '保存中…' : status?.phase === 'saved' ? '已保存' : '自动保存'}</span>}
    {status?.warning && <span className="sixu-save-warning" role="status">{status.warning}</span>}
  </div>
}
