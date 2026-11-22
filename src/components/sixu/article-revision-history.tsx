'use client'

import { useEffect, useRef, useState } from 'react'
import { History } from 'lucide-react'
import { readTextFile } from '@tauri-apps/plugin-fs'
import { join } from '@tauri-apps/api/path'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import useArticleStore from '@/stores/article'
import { getCurrentEditorWorkspaceRoot, prepareActiveEditorDeactivationDurably, workspaceRootsReferToSameLocation } from '@/lib/editor-deactivation'
import { listArticleRevisions, recordArticleRevision, type ArticleRevision } from '@/db/article-revisions'
import emitter from '@/lib/emitter'

export function ArticleRevisionHistory() {
  const path = useArticleStore(state=>state.activeFilePath)
  const [open,setOpen]=useState(false)
  return <><button type="button" className="sixu-icon-button" title="本地版本" aria-label="本地版本" disabled={!/\.(md|markdown)$/i.test(path)} onClick={()=>setOpen(true)}><History /></button>{open && <RevisionDialog key={path} path={path} close={()=>setOpen(false)} />}</>
}
function RevisionDialog({path,close}:{path:string;close:()=>void}) {
  const [versions,setVersions]=useState<ArticleRevision[]>([])
  const [selected,setSelected]=useState<ArticleRevision|null>(null)
  const [current,setCurrent]=useState('')
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(true)
  const [revision,setRevision]=useState(0)
  const root=useRef(''),running=useRef(false),mounted=useRef(true)
  async function assertOwner() {
    if(useArticleStore.getState().activeFilePath!==path || !workspaceRootsReferToSameLocation(root.current,await getCurrentEditorWorkspaceRoot())) throw Error('文章或工作区已切换，请关闭后重试。')
  }
  useEffect(()=>{
    mounted.current=true
    let active=true
    setBusy(true)
    void (async()=>{
      root.current=await getCurrentEditorWorkspaceRoot()
      await assertOwner()
      if(!await prepareActiveEditorDeactivationDurably(path))throw Error('当前草稿尚未保存成功，请先重试保存。')
      await assertOwner()
      const content=await readTextFile(await join(root.current,path))
      const rows=await listArticleRevisions(root.current,path)
      if(active){setCurrent(content);setVersions(rows);setSelected(null);setError('')}
    })().catch(failure=>{if(active)setError(failure instanceof Error?failure.message:'本地版本读取失败，请重试。')}).finally(()=>{if(active)setBusy(false)})
    return ()=>{active=false;mounted.current=false}
  // The dialog is keyed by its captured file, never by later active editor state.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[path,revision])
  async function restore() {
    if(!selected||running.current)return
    running.current=true;setBusy(true);setError('')
    let restored=false
    try {
      await assertOwner()
      if(!await prepareActiveEditorDeactivationDurably(path))throw Error('当前草稿未能保存，尚未恢复旧版本。')
      await assertOwner()
      const before=await readTextFile(await join(root.current,path))
      await recordArticleRevision(root.current,path,before,'恢复前备份',true)
      await assertOwner()
      await useArticleStore.getState().saveCurrentArticle(selected.content,path)
      await useArticleStore.getState().flushPendingArticleSave(path)
      restored=true
      await assertOwner()
      emitter.emit('sync-content-updated',{path,content:selected.content,workspaceRoot:root.current})
      await recordArticleRevision(root.current,path,selected.content,'恢复版本',true)
      if(mounted.current)close()
    } catch(failure) {if(mounted.current)setError(`${restored?'正文已恢复，但后续版本检查未完成。':''}${failure instanceof Error?failure.message:'恢复失败，已有版本仍保留。'}`)}
    finally{running.current=false;if(mounted.current)setBusy(false)}
  }
  return <Dialog open onOpenChange={value=>{if(!value&&!running.current)close()}}><DialogContent className="sixu-revision-dialog sm:max-w-4xl"><DialogHeader><DialogTitle>本地版本 · {path.split('/').pop()}</DialogTitle><DialogDescription>最多保留 20 个检查点，自动记录约每分钟一次。恢复前会先备份当前正文。</DialogDescription></DialogHeader>
    {error&&<p role="alert" className="sixu-inline-error">{error}<button type="button" disabled={busy} onClick={()=>setRevision(value=>value+1)}>重新读取</button></p>}
    {busy?<p className="sixu-muted">正在处理…</p>:<div className="sixu-revision-layout"><div className="sixu-revision-list">{versions.length?versions.map(item=><button type="button" key={item.id} aria-pressed={selected?.id===item.id} onClick={()=>setSelected(item)}>{new Date(item.createdAt).toLocaleString()}<small>{item.label}</small></button>):<p className="sixu-muted">尚无本地版本。之后编辑并保存时会开始记录。</p>}</div><div className="sixu-revision-comparison"><section><h3>当前正文</h3><pre>{current||'（空文稿）'}</pre></section><section><h3>选中版本</h3><pre>{selected?selected.content||'（空文稿）':'选择左侧检查点进行比较。'}</pre></section></div></div>}
    <div className="sixu-dialog-actions"><Button type="button" variant="outline" disabled={busy} onClick={close}>关闭</Button><Button type="button" disabled={busy||!selected||selected.content===current} onClick={()=>void restore()}>恢复此版本</Button></div>
  </DialogContent></Dialog>
}
