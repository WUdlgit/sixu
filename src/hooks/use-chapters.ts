'use client'

import { useEffect, useRef, useState } from 'react'
import { readChapters, type Chapter } from '@/db/chapter-plan'
import emitter from '@/lib/emitter'

// Callers key the component by project id. Keep the last successful read on failure.
export function useChapters(owner: string) {
  const [rows,setRows] = useState<Chapter[] | null>(null)
  const [error,setError] = useState('')
  const [busy,setBusy] = useState(false)
  const [revision,setRevision] = useState(0)
  const pending = useRef(false)
  const active = useRef(false)
  useEffect(() => {
    active.current = true
    const refresh = (id:string) => { if (id===owner) setRevision(n=>n+1) }
    emitter.on('sixu-chapters-changed',refresh)
    return () => { active.current=false; emitter.off('sixu-chapters-changed',refresh) }
  },[owner])
  useEffect(() => {
    let current=true
    void readChapters(owner).then(next=>{
      if(current){setRows(next);setError('')}
    }).catch(()=>{if(current)setError('章节提纲读取失败，请重试。')})
    return ()=>{current=false}
  },[owner,revision])
  async function save(action:()=>Promise<unknown>,done?:()=>void) {
    if(pending.current || !rows) return
    pending.current=true
    setBusy(true)
    try {
      await action()
      emitter.emit('sixu-chapters-changed',owner)
      if(active.current){setError('');done?.()}
    } catch { if(active.current)setError('未能保存，已保留输入。可重读提纲后重试。') }
    finally {pending.current=false;if(active.current)setBusy(false)}
  }
  return {rows,busy,error,save,retry:()=>setRevision(n=>n+1)}
}
