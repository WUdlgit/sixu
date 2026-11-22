'use client'

import { useEffect, useState } from 'react'
import { getArticleLibraryRoot } from '@/lib/sixu/article-library-files'
import { listVisibleSources } from '@/db/writing-projects'
import type { VisibleSource } from '@/db/writing-projects'
import useSettingStore from '@/stores/setting'
import { SourceLibrary } from './source-library'

export function ProjectSourceLibrary({ path, revision: externalRevision = 0 }: { path: string; revision?: number }) {
  const workspace = useSettingStore(state => state.workspacePath)
  const owner = JSON.stringify([workspace,path])
  const [revision, setRevision] = useState(0)
  const [state,setState] = useState<{owner:string;root:string;sources:VisibleSource[];error:string}>({owner:'',root:'',sources:[],error:''})
  useEffect(() => {
    let active = true
    void getArticleLibraryRoot().then(async root => ({root,sources:await listVisibleSources({root,path})}))
      .then(result => { if(active)setState({owner,...result,error:''}) })
      .catch(()=>{if(active)setState(previous => ({owner,root:previous.owner===owner ? previous.root : '',sources:previous.owner===owner ? previous.sources : [],error:'项目素材读取失败，请重试。'}))})
    return ()=>{active=false}
  },[owner,path,revision,externalRevision])
  if(state.owner!==owner)return <p role="status" className="sixu-muted">正在读取项目素材…</p>
  return <>{state.error && <p role="alert">{state.error}<button type="button" onClick={()=>setRevision(value=>value+1)}>重试</button></p>}
  {state.root && <SourceLibrary data={null} collection={{root:state.root,path,sources:state.sources,refresh:()=>setRevision(value=>value+1)}} />}</>
}
