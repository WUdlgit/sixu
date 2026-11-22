import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root = fileURLToPath(new URL('../', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'sixu-reference-'))
// Exercise the shipped insertion callback with a real ProseMirror document.
const editorSource = readFileSync(join(root, 'src/app/core/main/editor/markdown/tiptap-editor.tsx'), 'utf8')
const callback = editorSource.slice(editorSource.indexOf('    const captureInsertion ='), editorSource.indexOf('    // Insert content at cursor', editorSource.indexOf('    const captureInsertion =')))
assert.match(callback, /insertContentAt/)
const stubs = {
  '@/hooks/use-writing-project': 'export const useWritingProject=()=>({data:window.project})',
  '@/db/marks': 'export const getMarkPreviews=async()=>window.rows, getMarkById=async id=>window.rows.find(row=>row.id===id), findMarksContaining=async query=>new Map(window.rows.filter(r=>r.content.includes(query)).map(r=>[r.id,r.content.slice(-55)]))',
  '@/stores/article': 'const state={openTabs:[{id:"a",path:"a.md",name:"a.md"}],activeTabId:"a",activeFilePath:"a.md"};export default Object.assign(fn=>fn(state),{getState:()=>state})',
  '@/app/core/main/editor/markdown/outline': 'export const Outline=()=>null',
  '@/stores/chat': 'export default fn=>fn({})',
  '@/stores/editor-outline': 'export const useEditorOutlineStore=fn=>fn({active:{editor:window.fixtureEditor,documentKey:"a.md"}})',
  '@/stores/setting': 'export default fn=>fn({workspacePath:"fixture"})',
  '@/app/core/main/mark/mark-list-item-content': 'export const getMarkListItemContent=m=>({title:m.desc})',
  '@/lib/utils': 'export const cn=(...v)=>v.filter(Boolean).join(" ")',
}
await build({
  absWorkingDir: root, bundle:true, jsx:'automatic', outfile:join(dir,'bundle.js'),
  define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'fixture',setup(b){
    b.onResolve({filter:/^\.\/(answer-insertion|article-project|resume-card|writing-home)$/},a=>({path:a.path,namespace:'empty-component'}))
    b.onLoad({filter:/.*/,namespace:'empty-component'},()=>({contents:'export const AnswerInsertion=()=>null, ArticleProject=()=>null, ResumeCard=()=>null, WritingHome=()=>null'}))
    b.onResolve({filter:/^(@\/|@tauri-apps\/)/},a=>{
      if (/^@\/(components\/ui\/(button|dropdown-menu|dialog)|lib\/(emitter|sixu\/source-match)|stores\/(writing-workspace|library-navigation)|hooks\/use-library-view)$/.test(a.path))
        return {path:join(root,'src',a.path.slice(2)+ (a.path.includes('/ui/')?'.tsx':'.ts'))}
      return {path:a.path,namespace:'mock'}
    })
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:stubs[a.path]??'module.exports={}',resolveDir:root}))
  }}],
  stdin:{resolveDir:root,loader:'tsx',contents:String.raw`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {Editor} from '@tiptap/core'
    import StarterKit from '@tiptap/starter-kit'
    import {closeHistory} from '@tiptap/pm/history'
    import emitter from '@/lib/emitter'
    import {DocumentWorkspace} from './src/components/sixu/document-workspace'
    import {useWritingWorkspace as store} from '@/stores/writing-workspace'
    window.rows=Array.from({length:24},(_,i)=>({id:i+1,type:'text',desc:'采访 '+(i+1),url:'https://example.org/'+i,createdAt:i,content:'材料背景。'.repeat(150)+'共同线索：第'+(i+1)+'位作者的原话。'}))
    window.project={project:{id:'p',documentPath:'a.md'},sources:window.rows.slice(0,23),conversations:[]}
    const editor=window.fixtureEditor=new Editor({extensions:[StarterKit],content:'<p>开头</p><p>正文左边右边</p><p>结尾</p>'})
    const activeFilePath='a.md',isSourceView=false,readOnlyRef={current:false},isReadyRef={current:true},isSourceViewRef={current:false}
    const captureEditorOperation=()=>()=>true
    ${callback}
    emitter.on('sixu-capture-insertion',captureInsertion)
    function Harness(){
      const discussion=store(s=>s.discussionOpen)
      return <><button id="discussion" onClick={()=>store.getState().setDiscussionOpen(!discussion)}>讨论</button>{discussion&&<div id="chat">AI 讨论</div>}
        <DocumentWorkspace headerSlot={document.getElementById("document-actions")}><div ref={node=>{if(node&&!node.contains(editor.view.dom))node.append(editor.view.dom)}}/></DocumentWorkspace></>
    }
    createRoot(document.querySelector('main'),{onUncaughtError:e=>document.body.dataset.error=e.stack}).render(<Harness/>)
    const q=s=>document.querySelector(s)
    const button=t=>[...document.querySelectorAll('button')].find(b=>b.textContent===t&&b.getClientRects().length)
    function check(ok,message){if(!ok)throw Error(message)}
    async function until(f){for(let i=0;i<300;i++){if(f())return;await new Promise(r=>setTimeout(r,10))}throw Error('超时 '+f)}
    const rect=el=>el.getBoundingClientRect()
    async function run(){
      await until(()=>button('参考资料'))
      const para=editor.view.dom.children[1], paragraphStart=editor.state.doc.child(0).nodeSize+1
      editor.commands.setTextSelection(paragraphStart+4)
      editor.commands.insertContent('草稿')
      const pos=editor.state.selection.from,original=editor.getText()
      q('#discussion').click();await until(()=>q('#chat'))
      button('参考资料').click();await until(()=>q('.sixu-reference-results button')&&!q('#chat'))
      const input=q('input[type=search]')
      input.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'共同线索')
      input.dispatchEvent(new Event('input',{bubbles:true}))
      await until(()=>q('.sixu-reference-results mark')&&!document.body.textContent.includes('正在查找素材'))
      const results=q('.sixu-reference-results')
      check(results.children.length===23,'本文范围')
      button('整个素材库').click();await until(()=>results.children.length===24)
      button('本文素材').click();await until(()=>results.children.length===23)
      const dimensions=[]
      for(const [sequence,width] of [1000,660,480].entries()){
        document.querySelector('main').style.width=width+'px'
        const card=results.children[12+sequence]
        card.scrollIntoView({block:'center'})
        const scroll=results.scrollTop
        check(scroll>0,'未滚动到列表中部')
        card.focus();card.click()
        await until(()=>q('.sixu-reference-text mark'))
        const pane=rect(q('aside[aria-label="对照素材"]')),draft=rect(q('.sixu-live-editor')),p=rect(para)
        check(p.bottom<=draft.bottom&&p.top>=draft.top&&p.top>=0&&p.bottom<=innerHeight,'写作段落不可见')
        check(width<=680?draft.width>=width-2&&pane.top>=draft.bottom-1:draft.width>width*.6&&pane.left>=draft.right-1,'侧栏挤压正文')
        check(pane.right<=width+1&&pane.bottom<=innerHeight,'参考栏越界')
        dimensions.push([width,Math.round(draft.width),Math.round(draft.height)])
        check(q('.sixu-reference-text').textContent.includes('第'+(13+sequence)+'位'),'打开错误素材')
        if(sequence===0){
          check(editor.state.selection.from===pos&&editor.getText()===original,'草稿或光标变化')
          const hit=q('.sixu-reference-text mark'),range=document.createRange()
          range.setStart(hit.firstChild,0);range.setEnd(hit.nextSibling,hit.nextSibling.length)
          getSelection().removeAllRanges();getSelection().addRange(range)
          await until(()=>button('引用到正文'))
          button('引用到正文').click()
          await until(()=>editor.getText().includes('——采访 13'))
          check(/正文左边草稿\s*共同线索：第13位作者的原话。\s*——采访 13\s*https:\/\/example.org\/12\s*右边/.test(editor.getText()),'引文落点或来源错误')
          editor.commands.undo()
          check(editor.getText()===original,'撤销未恢复草稿')
        }
        button('返回列表').click()
        await until(()=>results.getClientRects().length)
        check(input.value==='共同线索'&&results.children.length===23&&Math.abs(results.scrollTop-scroll)<3,'返回列表丢失查询或滚动')
      }
      q('#discussion').click();await until(()=>q('#chat')&&!q('.sixu-reference-picker'))
      q('#discussion').click();await until(()=>!q('#chat'))
      button('参考资料').click();await until(()=>button('收起'))
      button('收起').focus();button('收起').click();await until(()=>!q('.sixu-reference-picker')&&editor.isFocused)
      check(!q('#chat')&&editor.getText()===original,'收起未回正文')
      document.title='PASS '+JSON.stringify(dimensions)
    }
    run().catch(e=>{document.title='FAIL '+e.message})
  `}
})
const css=readFileSync(join(root,'src/app/core/main/workspace.css'),'utf8')
const page=join(dir,'index.html')
writeFileSync(page,'<meta charset="utf-8"><style>*{box-sizing:border-box}body{margin:0}main{height:560px;width:1000px}[hidden]{display:none!important}'+css+'</style><header id="document-actions"></header><main></main><script>onerror=(m)=>document.body.dataset.error=m</script><script src="bundle.js"></script>')
const output=execFileSync(process.env.CHROME_BIN||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--disable-gpu','--disable-extensions','--disable-background-networking','--window-size=1200,800','--user-data-dir='+join(dir,'profile'),'--virtual-time-budget=18000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,stdio:['ignore','pipe','pipe']})
const title=output.match(/<title>(.*?)<\/title>/)?.[1]
assert.ok(title?.startsWith('PASS '), (title || 'No result')+' '+(output.match(/<body[^>]*>/)?.[0] || ''))
console.log(title)
