import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sixu-project-desk-'))
const mocks = {
  '@/stores/article': 'import {create} from "zustand"; export default window.article=create(()=>({fileTree:[],openTabs:[],activeFilePath:"",loadCollapsibleFiles:async()=>{},setActiveFilePath:async path=>{window.activate(path);await new Promise(r=>setTimeout(r,20))}}))',
  '@/app/core/main/mark/control-text': 'import React from "react";export const ControlText=({trigger,onSaved})=>React.cloneElement(trigger,{onClick:()=>onSaved(17)})',
  '@/lib/sixu/article-library-files': 'export const getArticleLibraryRoot=async()=>"test"',
  '@/stores/setting': 'const state={workspacePath:"test"}; export default Object.assign(fn=>fn(state),{getState:()=>state})',
  '@/stores/chat': 'import {create} from "zustand";export default window.chat=create(set=>({switchConversation:async id=>set({currentConversationId:id})}))',
  '@/stores/editor-outline': 'export const useEditorOutlineStore=fn=>fn({active:null})',
  '@/lib/plugins/ui-registry': 'export const usePluginUiStore={getState:()=>({setActiveRightView(){}})}',
  '@/app/core/main/file/file-selection': 'export const flattenFileTree=x=>x',
  '@/app/core/main/file/file-tree-model': 'export const filterFileTreeByVisibility=x=>x',
  '@/lib/writing-assets-path': 'export const getWritingAssetsFolderName=()=>"assets"',
  '@/hooks/use-article-card-previews': 'export const useArticleCardMetadata=()=>window.meta,useArticleCardPreviews=()=>window.meta',
  '@/hooks/use-writing-project': 'export const useWritingProject=()=>({data:window.project})',
  '@/lib/editor-deactivation': 'export const getCurrentEditorWorkspaceRoot=async()=>"test"',
  '@/db/writing-projects': 'exports.listVisibleSources=async()=>[];exports.linkCollectionSource=async(root,path,id)=>window.saved=[root,path,id];exports.readWritingPlan=async()=>window.plan;exports.readDeskLinks=async()=>{if(window.fail)throw Error("disk");return window.links}',
  '@/db/marks': 'exports.getMarkById=async()=>window.mark;exports.getMarkPreviews=async()=>[window.mark]',
  '@/app/core/main/mark/mark-list-item-content': 'export const getMarkListItemContent=m=>({title:m.desc})',
  '@/lib/utils': 'export const cn=(...v)=>v.filter(Boolean).join(" ")',
}
await build({absWorkingDir:root,bundle:true,jsx:'automatic',outfile:join(dir,'bundle.js'),define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'project-fixture',setup(b){
    b.onResolve({filter:/^\.\/(writing-home|article-project|resume-card|answer-insertion)$/},a=>({path:a.path,namespace:'empty'}))
    b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'export const WritingHome=()=>null,ArticleProject=()=>null,ResumeCard=()=>null,AnswerInsertion=()=>null'}))
    b.onResolve({filter:/^(@\/|@tauri-apps\/)/},a=>{
      if (/^@\/(lib\/(emitter|sixu\/(source-match|article-library-model))|hooks\/use-library-view|stores\/(writing-workspace|library-navigation)|components\/ui\/(dropdown-menu|button|dialog))$/.test(a.path))
        return {path:join(root,'src',a.path.slice(2)+(a.path.includes('/ui/')?'.tsx':'.ts'))}
      return {path:a.path,namespace:'mock'}
    })
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path]??'module.exports={}',resolveDir:root}))
  }}],stdin:{resolveDir:root,loader:'tsx',contents:`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {WorkspaceLibrary} from './src/components/sixu/workspace-library'
    import {DocumentWorkspace} from './src/components/sixu/document-workspace'
    import {useWritingWorkspace as workspace} from '@/stores/writing-workspace'
    import chat from '@/stores/chat'
    import emitter from '@/lib/emitter'
    const path='项目/B.md', title='独家采访',quote='作者谈到一段往事',reply='下次从采访的细节开头'
    window.mark={id:7,desc:title,content:quote,type:'text',createdAt:1}
    window.project={project:{id:'b',documentPath:path},sources:[window.mark],conversations:[{id:9}]}
    window.links={sources:[{id:7,title,passage:quote}],discussion:{id:9,title:'讨论开头',passage:reply}}
    window.plan=new Map([[path,{projectId:'b',resumeQuestion:'开头的例子够具体吗？'}]])
    const folder={path:'项目',name:'项目',isDirectory:true,item:{childrenLoaded:true}}
    const file=name=>({name,path:'项目/'+name,isFile:true,isLocale:true,item:{}})
    window.meta={[path]:{excerpt:'正文的第一句话',modifiedAt:'2026-11-20'},'项目/A.md':{excerpt:'较早文章',modifiedAt:'2026-11-19'}}
    const home=()=>workspace.getState().setCollectionPath('项目')
    function activate(path){
      window.article.setState({activeFilePath:path,activeTabId:path,openTabs:[{id:path,path,name:path.split('/').pop()}]})
      workspace.getState().setSurface('document')
    }
    window.activate=activate
    window.article.setState({fileTree:[folder,file('A.md'),file('B.md')]})
    home()

    function App(){
      const surface=workspace(s=>s.surface),discussion=workspace(s=>s.discussionOpen),id=chat(s=>s.currentConversationId)
      return surface==='library'?<WorkspaceLibrary/>:<><DocumentWorkspace headerSlot={document.getElementById("document-actions")}><p id="draft">{window.article.getState().activeFilePath}</p></DocumentWorkspace>{discussion&&<div id="chat">{id}</div>}</>
    }
    createRoot(document.querySelector('main'),{onUncaughtError:e=>document.body.dataset.error=e.message}).render(<App/>)
    const q=s=>document.querySelector(s), has=(s,t)=>q(s)?.textContent.includes(t)
    const button=t=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes(t)&&b.getClientRects().length)
    const check=(v,msg)=>{if(!v)throw Error(msg)}
    async function until(f){for(let i=0;i<250;i++){if(f())return;await new Promise(r=>setTimeout(r,10))}throw Error('超时 '+f)}
    async function run(){
      const desk='.sixu-project-desk',draft='.sixu-desk-draft'
      await until(()=>has(desk,reply))
      check(has(draft,'B')&&has(draft,'正文的第一句话')&&has(draft,'开头的例子'),'主位内容')
      check(q('.sixu-article-collection').children.length===2&&button('新建文章'),'完整目录')
      check(!has(desk,'项目共享素材')&&has(desk,quote),'关联区分')
      const widths=[]
      for(const w of [960,420]){
        q('main').style.width=w+'px'
        const left=q(draft).getBoundingClientRect(),right=q(desk+' aside').getBoundingClientRect()
        check(w===960?right.left>=left.right:right.top>=left.bottom,'响应式排列')
        check(right.right<=w+1&&q('main').scrollWidth<=w+1,'横向溢出')
        widths.push([w,Math.round(left.width),Math.round(right.width)])
      }
      window.fail=true;emitter.emit('sixu-project-updated')
      await until(()=>q(desk+' [role=alert]'))
      check(has(desk,reply)&&has(desk,quote),'失败丢失旧卡片')
      window.fail=false;button('重试').click();await until(()=>!q(desk+' [role=alert]'))
      for(const [label,verify] of [['正文的第一句话',()=>has('#draft',path)],[title,()=>has('.sixu-reference-text',quote)&&!q('#chat')],['讨论开头',()=>has('#chat','9')&&!q('.sixu-reference-text')]]){
        await until(()=>has(desk,reply))
        button(label).click();await until(verify)
        check(has('#draft',path),'脱离目标正文')
        home()
      }
      window.plan=new Map();window.article.setState({fileTree:[folder,file('A.md')]})
      await until(()=>has(draft,'较早文章')&&!q(desk+' aside'))
      check(!q('.sixu-desk-question')&&!q('[role=alert]'),'老项目出现假占位')
      window.article.setState({fileTree:[folder]})
      await until(()=>button('先收一份材料'))
      button('先收一份材料').click();await until(()=>window.saved?.join() === 'test,项目,17')
      button('起草第一篇文章').click();check(workspace.getState().newArticleLocation==='项目','起草位置错')
      document.title='PASS '+JSON.stringify(widths)
    }
    run().catch(e=>document.title='FAIL '+e.message)
  `}})
const page=join(dir,'index.html')
writeFileSync(page,'<meta charset=utf-8><style>*{box-sizing:border-box}body{margin:0}main{width:960px;height:650px}[hidden]{display:none!important}'+readFileSync(join(root,'src/app/core/main/workspace.css'),'utf8')+'</style><header id="document-actions"></header><main></main><script src="bundle.js"></script>')
const output=execFileSync(process.env.CHROME_BIN||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--disable-extensions','--disable-background-networking','--window-size=1100,850','--user-data-dir='+join(dir,'profile'),'--virtual-time-budget=18000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000})
const title=output.match(/<title>(.*?)<\/title>/)?.[1]
assert.ok(title?.startsWith('PASS '),String(title)+' '+output.match(/<body[^>]*>/)?.[0])
console.log(title)
