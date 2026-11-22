import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const root=fileURLToPath(new URL('../',import.meta.url))
const dir=mkdtempSync(join(tmpdir(),'sixu-chapters-'))
const chat=readFileSync(join(root,'src/app/core/main/chat/chat-content.tsx'),'utf8')
const jump=chat.slice(chat.indexOf('function ResumeMessageJump('),chat.indexOf('const ChatContent ='))
assert.match(jump,/scrollToMessage/)
const editorSource=readFileSync(join(root,'src/app/core/main/editor/markdown/tiptap-editor.tsx'),'utf8')
const start=editorSource.indexOf('    const captureInsertion =')
const capture=editorSource.slice(start,editorSource.indexOf('    // Insert content at cursor',start))
const mocks={
  '@/hooks/use-writing-project':'export const useWritingProject=()=>({data:window.project})',
  '@/db/chapter-plan':`
    let next=1
    const rows=[]
    const chapter=id=>rows.find(row=>row.id===id)
    export const readChapters=async()=>{if(window.failRead)throw Error("disk");return structuredClone(rows)}
    export async function saveChapterTarget(owner,target,quote) {
      if(window.failSave)throw Error("disk")
      const row=target.id ? chapter(target.id) : {id:String(next++),title:target.title,items:[],position:rows.length}
      if(!target.id)rows.push(row)
      if(quote)row.items.push({itemId:next++,passage:quote.text,conversationSyncId:"conv",messageSyncId:"msg-31"})
    }
    export async function attachChapterExcerpt(owner,id,sourceId){
      const m=window.project.sources[0]
      chapter(id).items.push({itemId:next++,sourceId,excerpt:m.content,sourceLabel:m.desc,url:m.url})
    }
    export async function swapChapters(owner,a,b){const i=rows.indexOf(chapter(a.id)),j=rows.indexOf(chapter(b.id));[rows[i],rows[j]]=[rows[j],rows[i]]}
    export const resolveChapterMessage=async()=>({conversationId:7,messageId:31})
    export const removeChapterItem=()=>{},renameChapter=()=>{}
  `,
  '@/stores/article':'const s={openTabs:[{id:"a",path:"a.md",name:"a.md"}],activeTabId:"a",activeFilePath:"a.md"};export default Object.assign(fn=>fn(s),{getState:()=>s})',
  '@/stores/setting':'const s={workspacePath:"fixture"};export default Object.assign(fn=>fn(s),{getState:()=>s})',
  '@/stores/chat':'import {create} from "zustand";export default create(set=>({currentConversationId:7,chats:[{id:31,syncId:"msg-31"}],switchConversation:async id=>set({currentConversationId:id})}))',
  '@/stores/editor-outline':'const state=()=>window.outline;export const useEditorOutlineStore=Object.assign(fn=>fn(state()),{getState:state})',
  '@/app/core/main/editor/markdown/outline':'export const Outline=()=>null',
  '@/lib/plugins/ui-registry':'export const usePluginUiStore={getState:()=>({setActiveRightView(){}})}',
  '@/lib/utils':'export const cn=(...v)=>v.filter(Boolean).join(" ")',
}
await build({absWorkingDir:root,bundle:true,jsx:'automatic',outfile:join(dir,'bundle.js'),define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'synthetic-storage',setup(b){
    b.onResolve({filter:/^\.\/(article-project|resume-card|writing-home)$/},a=>({path:a.path,namespace:'empty'}))
    b.onLoad({filter:/.*/,namespace:'empty'},()=>({contents:'export const AnswerInsertion=()=>null,ArticleProject=()=>null,ResumeCard=()=>null,WritingHome=()=>null'}))
    b.onResolve({filter:/^(@\/|@tauri-apps\/)/},a=>{
      if(/^@\/(components\/ui\/(button|dialog|dropdown-menu|message-scroller)|lib\/emitter|stores\/writing-workspace|hooks\/use-chapters)$/.test(a.path))
        return {path:join(root,'src',a.path.slice(2)+(a.path.includes('/ui/')?'.tsx':'.ts'))}
      return {path:a.path,namespace:'mock'}
    })
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path]??'module.exports={}',resolveDir:root}))
  }}],stdin:{resolveDir:root,loader:'tsx',contents:String.raw`
    import React,{useEffect} from 'react'
    import {createRoot} from 'react-dom/client'
    import {Editor} from '@tiptap/core'
    import {closeHistory} from '@tiptap/pm/history'
    import emitter from '@/lib/emitter'
    import {WritingEditConfirmation} from './src/app/core/main/chat/agent-approval-panel'
    import {AgentDiffPreview,agentDiffPreviewPluginKey} from './src/app/core/main/editor/markdown/agent-diff-preview-extension'
    import {Markdown} from '@tiptap/markdown'
    import StarterKit from '@tiptap/starter-kit'
    import {DocumentWorkspace} from './src/components/sixu/document-workspace'
    import {SaveAnswerPassage} from './src/components/sixu/save-answer-passage'
    import chatStore from '@/stores/chat'
    import {useWritingWorkspace} from '@/stores/writing-workspace'
    import {MessageScrollerProvider,MessageScroller,MessageScrollerViewport,MessageScrollerContent,MessageScrollerItem,useMessageScroller} from '@/components/ui/message-scroller'
    ${jump}
    const editor=new Editor({extensions:[StarterKit,Markdown,AgentDiffPreview],content:'<h1>旧标题</h1><p>旧正文</p>'})
    const activeFilePath='a.md',isSourceView=false,readOnlyRef={current:false},isSourceViewRef={current:false},isReadyRef={current:true}
    const captureEditorOperation=()=>()=>true
    ${capture}
    emitter.on('sixu-capture-insertion',captureInsertion)
    window.outline={active:{editor,documentKey:'fixture:a.md'}}
    const original=editor.getHTML()
    const excerpt={id:5,sourceId:'sixu-excerpt:a',content:'采访中的证据',desc:'采访记录',url:'https://example.test/record'}
    window.project={project:{id:'p',documentPath:'a.md',outline:'旧文字大纲'},sources:[excerpt],conversations:[]}
    const state=useWritingWorkspace.getState
    state().setSurface('document');state().setDiscussionOpen(true)
    function Discussion(){
      const currentId=chatStore(s=>s.currentConversationId)
      return <div id="discussion"><SaveAnswerPassage conversationId={currentId}/><MessageScrollerProvider autoScroll={false}>
        <MessageScroller><MessageScrollerViewport id="viewport"><MessageScrollerContent>
        {Array.from({length:55},(_,i)=><MessageScrollerItem key={i} messageId={String(i)}>
          <div style={{height:32}} data-sixu-answer-body data-sixu-response-text data-answer-id={i} data-conversation-id="7">{i===31?'引言里值得保留的一句。还有别的想法。':'其他回答 '+i}</div>
        </MessageScrollerItem>)}</MessageScrollerContent></MessageScrollerViewport></MessageScroller>
        <ResumeMessageJump conversationId={currentId}/></MessageScrollerProvider></div>
    }
    function App(){
      const chat=useWritingWorkspace(s=>s.discussionOpen)
      return <><DocumentWorkspace headerSlot={document.getElementById("document-actions")}><div ref={node=>{if(node&&!node.contains(editor.view.dom))node.append(editor.view.dom)}}/></DocumentWorkspace>
        {chat&&<Discussion/>}</>
    }
    createRoot(document.querySelector('main'),{onUncaughtError:e=>document.body.dataset.error=e.message}).render(<App/>)
    const q=s=>document.querySelector(s),btn=(text,root=document)=>[...root.querySelectorAll('button')].find(b=>b.getClientRects().length&&b.textContent===text)
    function check(v,msg){if(!v)throw Error(msg)}
    const delay=ms=>new Promise(r=>setTimeout(r,ms))
    async function until(f){for(let n=0;n<400;n++){if(f())return;await delay(10)}throw Error('超时 '+f)}
    function type(input,value){
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value)
      input.dispatchEvent(new Event('input',{bubbles:true}))
    }
    async function run(){
      await until(()=>q('[data-answer-id="31"]'))
      const answer=q('[data-answer-id="31"]')
      answer.scrollIntoView({block:'nearest'})
      const range=document.createRange()
      range.setStart(answer.firstChild,0);range.setEnd(answer.firstChild,11)
      getSelection().removeAllRanges();getSelection().addRange(range)
      await until(()=>btn('放入提纲'))
      const quote=getSelection().toString()
      btn('放入提纲').click()
      await until(()=>q('[role=dialog] input')&&!q('[role=dialog] select').disabled)
      type(q('[role=dialog] input'),'开场')
      await until(()=>!btn('保存到提纲').disabled)
      window.failSave=true;btn('保存到提纲').click()
      await until(()=>q('[role=dialog] [role=alert]'))
      check(q('[role=dialog] input').value==='开场'&&q('[role=dialog] blockquote').textContent===quote,'失败后丢失输入')
      window.failSave=false;btn('保存到提纲').click()
      await until(()=>!q('[role=dialog]'))
      state().setSection('outline')
      await until(()=>btn('写这一节'))
      const section=()=>[...document.querySelectorAll('.sixu-chapters section')].find(el=>el.querySelector('h3')?.textContent==='开场')
      check(section().querySelector('blockquote').textContent===quote,'选段内容错误')
      window.failRead=true;emitter.emit('sixu-chapters-changed','p')
      await until(()=>q('.sixu-chapters [role=alert]'))
      check(section().querySelector('blockquote').textContent===quote,'重读失败时旧观点丢失')
      window.failRead=false;btn('重读提纲').click();await until(()=>!q('.sixu-chapters [role=alert]'))
      const select=section().querySelector('select');select.value=excerpt.sourceId;select.dispatchEvent(new Event('change',{bubbles:true}))
      await until(()=>!btn('挂到本节').disabled);btn('挂到本节').click()
      await until(()=>section().textContent.includes(excerpt.url))
      type(q('.sixu-chapters input'),'结尾')
      await until(()=>!btn('新建章节').disabled);btn('新建章节').click()
      await until(()=>!btn('下移',section()).disabled);btn('下移',section()).click()
      await until(()=>q('.sixu-chapters h3').textContent==='结尾')
      btn('写这一节',section()).click()
      await until(()=>q('[aria-label="本节写作资料"]')?.textContent.includes(quote))
      const panel=q('[aria-label="本节写作资料"]')
      check(!q('#discussion')&&panel.textContent.includes(excerpt.url)&&editor.getHTML()===original,'聚焦影响正文或资料')
      const widths=[]
      for(const w of [960,460]){
        q('main').style.width=w+'px'
        const draft=q('.sixu-live-editor').getBoundingClientRect(), side=panel.getBoundingClientRect()
        check(w===960?draft.width>w*.6&&side.left>=draft.right-1:draft.width===w&&side.top>=draft.bottom-1,'正文过窄')
        widths.push([w,Math.round(draft.width)])
      }
      editor.commands.focus('end');editor.view.dispatch(editor.state.tr.insertText('作者亲自写下这一段。'))
      check(editor.getText().includes('旧正文作者亲自写下这一段。'),'正文输入丢失')
      btn('插入到正文').click();await until(()=>btn('取消'))
      btn('取消').click();await until(()=>btn('插入到正文'));check(editor.getHTML().match(/<h[12]>/g).length===1,'取消仍然写标题')
      btn('插入到正文').click();await until(()=>btn('确认插入标题'))
      btn('确认插入标题').click();await until(()=>editor.getHTML().includes('<h2>开场</h2>'))
      await chatStore.getState().switchConversation(99)
      btn('回到原回答').click()
      await until(()=>{
        const target=q('[data-answer-id="31"]'),view=q('#viewport')
        if(!target||!view)return false
        const t=target.getBoundingClientRect(),v=view.getBoundingClientRect()
        return view.scrollTop>0&&t.top>=v.top-1&&t.bottom<=v.bottom+1&&!state().messageJump
      })
      check(chatStore.getState().currentConversationId===7&&q('[data-answer-id="31"]').textContent.includes(quote)&&!q('[aria-label="本节写作资料"]'),'回链落点错误')
      const restored=q('[data-answer-id="31"]')
      const restoredRange=document.createRange()
      restoredRange.selectNodeContents(restored)
      const selection=getSelection()
      selection.removeAllRanges();selection.addRange(restoredRange)
      await until(()=>btn('把选段存为素材') && btn('插入《a》'))
      let material
      emitter.on('quickRecordTextHandler',request=>{material=request.prefillText})
      const selected=selection.toString()
      btn('把选段存为素材').click()
      check(material===selected,'素材未收到选段')
      btn('插入《a》').click()
      check(editor.getText().includes(selected),'回答选段未插入正文')

      const before=editor.getJSON()
      const node=document.body.appendChild(document.createElement('aside'))
      const approvalRoot=createRoot(node)
      emitter.on('editor-agent-diff-preview',payload=>{
        check(payload.filePath===activeFilePath,'预览文稿错误')
        editor.view.dispatch(editor.state.tr.setMeta(agentDiffPreviewPluginKey,{type:'show',payload}))
      })
      emitter.on('editor-agent-diff-clear',()=>editor.view.dispatch(editor.state.tr.setMeta(agentDiffPreviewPluginKey,{type:'clear'})))
      const pending={toolName:'editor_replace_range',params:{},originalContent:'旧标题',modifiedContent:'新标题',filePath:activeFilePath,from:1,to:4}
      let decision
      function preview(){
        approvalRoot.render(<WritingEditConfirmation pendingConfirmation={pending}
          onCancel={()=>{decision='cancel';approvalRoot.render(null)}}
          onConfirm={scope=>{decision=scope;approvalRoot.render(null)}}/>)
      }
      preview()
      await until(()=>q('[data-agent-diff-type="inserted"]')?.textContent.includes('新标题'))
      check(JSON.stringify(editor.getJSON())===JSON.stringify(before),'预览改写了正文')
      btn('保留原文').click()
      await until(()=>decision==='cancel'&&!q('[data-agent-diff-type]'))
      preview()
      await until(()=>q('[data-agent-diff-type="removed"]'))
      btn('采用修改').click()
      await until(()=>decision==='once'&&!q('[data-agent-diff-type]'))
      document.title='PASS '+JSON.stringify(widths)
    }
    run().catch(e=>document.title='FAIL '+e.stack.replace(/\n/g,' '))
  `}})
const page=join(dir,'index.html')
writeFileSync(page,'<meta charset=utf-8><style>*{box-sizing:border-box}body{margin:0}main{width:960px;height:510px}#viewport{height:120px;overflow:auto}[hidden]{display:none!important}'+readFileSync(join(root,'src/app/core/main/workspace.css'),'utf8')+'</style><header id="document-actions"></header><main></main><script src="bundle.js"></script>')
const output=execFileSync(process.env.CHROME_BIN||'C:/Program Files/Google/Chrome/Application/chrome.exe',['--headless','--disable-gpu','--disable-extensions','--disable-background-networking','--window-size=1200,900','--user-data-dir='+join(dir,'profile'),'--virtual-time-budget=30000','--dump-dom',pathToFileURL(page).href],{encoding:'utf8',timeout:45000,stdio:['ignore','pipe','pipe']})
const title=output.match(/<title>(.*?)<\/title>/)?.[1]
assert.ok(title?.startsWith('PASS '),String(title)+' '+output.match(/<body[^>]*>/)?.[0])
console.log(title)
