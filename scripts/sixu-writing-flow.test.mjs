import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import ts from 'typescript'
import {transformSync} from 'esbuild'

function load(file,mocks={},globals={}) {
  const code=transformSync(readFileSync(new URL(`../${file}`,import.meta.url),'utf8'),{loader:file.endsWith('tsx')?'tsx':'ts',jsx:'automatic',format:'cjs',supported:{'dynamic-import':false}}).code
  const module={exports:{}}
  new Function('require','module','exports',...Object.keys(globals),code)(name=>{assert.ok(name in mocks,`Unexpected import ${name}`);return mocks[name]},module,module.exports,...Object.values(globals))
  return module.exports
}
function store(file) {
  let state
  const hook=select=>select(state);hook.getState=()=>state
  load(file,{zustand:{create:init=>{state=init(update=>Object.assign(state,typeof update==='function'?update(state):update),()=>state);return hook}}})
  return hook
}
function method(name,env,imports={}) {
  const source=ts.createSourceFile('article.ts',readFileSync(new URL('../src/stores/article.ts',import.meta.url),'utf8'),ts.ScriptTarget.Latest,true)
  let found;function visit(node){if(ts.isPropertyAssignment(node)&&node.name.getText(source)===name)found=node.initializer;else if(!found)ts.forEachChild(node,visit)}visit(source);assert.ok(found)
  const code=transformSync(`module.exports=${found.getText(source)}`,{loader:'ts',format:'cjs',supported:{'dynamic-import':false}}).code
  const module={exports:{}}
  new Function('module','exports','require',...Object.keys(env),code)(module,module.exports,name=>{assert.ok(name in imports,`Unexpected import ${name}`);return imports[name]},...Object.values(env))
  return module.exports
}
function saveFixture() {
  const status=store('src/stores/article-save-state.ts')
  const key=JSON.stringify(['C:/Writing','a.md'])
  let root='C:/Writing',disk='旧稿',writer=async()=>{},history=async()=>{}
  const writes=[],pending=new Map(),flight=new Map()
  const state={activeFilePath:'a.md',justPulledFile:false,skipSyncOnSave:true,fileTree:[],currentArticle:'旧稿',setJustPulledFile(value){state.justPulledFile=value},markFileDirty(){},scheduleVectorCalculation(){}}
  const env={get:()=>state,set:update=>Object.assign(state,update),pendingArticleSaves:pending,inFlightArticleSaves:flight,
    articleSaveKey:(workspace,path)=>JSON.stringify([workspace,path]),useArticleSaveState:status,useSettingStore:{getState:()=>({workspacePath:root})},
    isFileDeletionPending:()=>false,isSyncTextPath:()=>true,getCurrentEditorWorkspaceRoot:async()=>root,workspaceRootsReferToSameLocation:(a,b)=>a===b,
    getFilePathOptions:async path=>({path}),writeSelfHostedWorkspaceText:async()=>false,exists:async()=>true,
    readTextFile:async()=>disk,writeTextFile:async(path,content)=>{writes.push(content);await writer(path,content);disk=content},
    isAbsoluteFsPath:()=>false,mkdir:async()=>{},cloneDeep:structuredClone,getCurrentFolder:()=>null,
    emitter:{emit(){}},setTimeout:()=>1,clearTimeout(){},
  }
  const imports={'@/db/activity':{recordWritingActivity:async()=>{}},'@/db/article-revisions':{recordArticleRevision:(...args)=>history(...args)}}
  state.saveCurrentArticle=method('saveCurrentArticle',env,imports)
  state.flushPendingArticleSave=method('flushPendingArticleSave',env,imports)
  return {state,pending,flight,writes,status:()=>status.getState().entries[key],disk:()=>disk,setRoot:value=>{root=value},setWriter:fn=>{writer=fn},setHistory:fn=>{history=fn}}
}
const settle=()=>new Promise(done=>setImmediate(done))

test('保存失败保留待保存正文并显示错误；重试同一草稿成功后才显示已保存',async()=>{
  const f=saveFixture();f.setWriter(async()=>{throw Error('disk failed')})
  await f.state.saveCurrentArticle('新草稿')
  assert.equal(f.status().phase,'pending')
  await assert.rejects(f.state.flushPendingArticleSave('a.md'),/disk failed/)
  assert.equal(f.pending.get('a.md').content,'新草稿');assert.equal(f.status().phase,'error');assert.equal(f.disk(),'旧稿')
  f.setWriter(async()=>{});await f.state.flushPendingArticleSave('a.md')
  assert.equal(f.disk(),'新草稿');assert.equal(f.pending.size,0);assert.equal(f.status().phase,'saved')
})

test('两个已进入保存链的修订连续失败时，最终保留较新的正文而非旧正文',async()=>{
  const f=saveFixture();let fail
  f.setWriter(()=>new Promise((_,reject)=>{fail=reject}))
  await f.state.saveCurrentArticle('第一版');const first=f.state.flushPendingArticleSave('a.md');first.catch(()=>{})
  await settle()
  await f.state.saveCurrentArticle('第二版');const second=f.state.flushPendingArticleSave('a.md');second.catch(()=>{})
  await settle();fail(Error('disk failed'))
  await Promise.allSettled([first,second])
  assert.equal(f.pending.get('a.md').content,'第二版');assert.equal(f.status().phase,'error')
  f.setWriter(async()=>{});await f.state.flushPendingArticleSave('a.md')
  assert.equal(f.disk(),'第二版')
})

test('旧保存迟到成功不覆盖更新的待保存状态和正文',async()=>{
  const f=saveFixture();let finish
  f.setWriter(()=>new Promise(done=>{finish=done}))
  await f.state.saveCurrentArticle('第一版');const first=f.pending.get('a.md').commit()
  await settle();await f.state.saveCurrentArticle('第二版')
  finish();await first
  assert.equal(f.status().phase,'pending');assert.equal(f.pending.get('a.md').content,'第二版')
  f.setWriter(async()=>{});await f.state.flushPendingArticleSave('a.md')
  assert.equal(f.disk(),'第二版');assert.equal(f.status().phase,'saved')
})

test('工作区切换后，旧队列拒绝向新工作区写入并保留草稿',async()=>{
  const f=saveFixture();await f.state.saveCurrentArticle('旧空间草稿');f.setRoot('D:/Other')
  await assert.rejects(f.state.flushPendingArticleSave('a.md'),/Workspace changed/)
  assert.equal(f.writes.length,0);assert.equal(f.pending.get('a.md').content,'旧空间草稿')
})

test('版本记录失败不冒充正文保存失败，仍返回已保存和版本警告',async()=>{
  const f=saveFixture();f.setHistory(async()=>{throw Error('history failed')})
  await f.state.saveCurrentArticle('正文仍要保存');await f.state.flushPendingArticleSave('a.md')
  assert.equal(f.disk(),'正文仍要保存');assert.equal(f.status().phase,'saved');assert.match(f.status().warning,/版本记录失败/)
})

test('远端内容落地失败也保留待重试内容，再次保存不会丢弃',async()=>{
  const f=saveFixture();f.state.justPulledFile=true;f.setWriter(async()=>{throw Error('disk failed')})
  await assert.rejects(f.state.saveCurrentArticle('远端正文'),/disk failed/)
  assert.equal(f.pending.get('a.md').content,'远端正文')
  f.setWriter(async()=>{});await f.state.flushPendingArticleSave('a.md');assert.equal(f.disk(),'远端正文')
})

test('AI完成只产生提案，确认前不写正文，过期和拒绝都不应用，确认只能执行一次',()=>{
  const {deferredSelectionReview}=load('src/lib/sixu/selection-review.ts')
  let writes=0,disposed=0,current=true,matches=true
  const make=()=>deferredSelectionReview({current:()=>current,matches:()=>matches,apply:()=>{writes++;return true},dispose:()=>{disposed++}})
  const first=make();assert.equal(writes,0);matches=false;assert.equal(first.apply(),false);assert.equal(writes,0)
  first.discard();assert.equal(disposed,1)
  matches=true;const second=make();current=false;assert.equal(second.apply(),false);second.discard();assert.equal(writes,0)
  current=true;const third=make();assert.equal(third.apply(),true);assert.equal(third.apply(),false);assert.equal(writes,1);assert.equal(disposed,3)
})

test('文章保存状态按工作区隔离，旧修订完成不能清除新修订状态',()=>{
  const hook=store('src/stores/article-save-state.ts'),api=hook.getState()
  const a='A:a.md',b='B:a.md';const one=api.queue(a);const two=api.queue(a)
  api.update(a,one,{phase:'saved'});assert.equal(hook.getState().entries[a].phase,'pending')
  api.queue(b);api.update(a,two,{phase:'error'});assert.equal(hook.getState().entries[a].phase,'error');assert.equal(hook.getState().entries[b].phase,'pending')
})

test('返回项目时保留搜索、视图、排序和滚动位置；不同工作区同名项目不混用',()=>{
  const hook=store('src/stores/library-navigation.ts'),api=hook.getState()
  api.update('A:project',{query:'实践',view:'list',sort:'name',sourceSort:'oldest',scrollTop:540,limit:120})
  api.update('B:project',{query:'另一空间'})
  assert.equal(hook.getState().views['A:project'].query,'实践')
  api.update('A:project',{scope:'all',allSourceSort:'title'})
  api.update('A:project',{scope:'article'})
  assert.equal(hook.getState().views['A:project'].sourceSort,'oldest')
  assert.equal(hook.getState().views['A:project'].allSourceSort,'title')
  assert.equal(hook.getState().views['B:project'].sourceSort,undefined)
  assert.equal(hook.getState().views['A:project'].scrollTop,540)
  assert.equal(hook.getState().views['A:project'].view,'list')
  assert.equal(hook.getState().views['B:project'].query,'另一空间')
})

function callbackFrom(file,name) {
  const source=ts.createSourceFile(file,readFileSync(new URL(`../${file}`,import.meta.url),'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
  let found
  function visit(node){if(ts.isVariableDeclaration(node)&&node.name.getText(source)===name&&ts.isCallExpression(node.initializer))found=node.initializer.arguments[0];else if(ts.isFunctionDeclaration(node)&&node.name?.text===name)found=node;else if(!found)ts.forEachChild(node,visit)}visit(source);assert.ok(found)
  return found.getText(source)
}
function evaluateFunction(source,env) {
  const code=transformSync(`module.exports=${source}`,{loader:'ts',format:'cjs'}).code
  const module={exports:{}};new Function('module','exports',...Object.keys(env),code)(module,module.exports,...Object.values(env));return module.exports
}

test('真实选区AI流程完成后仍保留原文，只有有效提案的确认回调能执行替换',async()=>{
  const {deferredSelectionReview}=load('src/lib/sixu/selection-review.ts')
  let current='original',writes=0,disposed=0
  const events=[]
  const editor={isDestroyed:false,state:{selection:{from:1,to:5},doc:{textBetween:()=>current,slice:()=>({content:{value:current,eq(other){return this.value===other.value}}})}},view:{coordsAtPos:()=>({top:0,left:0,right:0,bottom:0})},chain(){const chain={command(fn){fn({tr:{}});return chain},insertContentAt(){return chain},run(){writes++;return true}};return chain}}
  const requestRef={current:null},requests={current:new Set()},cleanups={current:new Set()}
  const run=evaluateFunction(callbackFrom('src/app/core/main/editor/markdown/tiptap-editor.tsx','runSelectionAiAction'),{
    editor,isActiveRef:{current:true},selectionAiRequestRef:requestRef,
    captureEditorOperation:controller=>{requests.current.add(controller);return ()=>true},
    trackEditorRange:()=>({range:()=>({from:1,to:5}),dispose(){disposed++}}),editorOperationCleanupsRef:cleanups,editorRequestsRef:requests,
    deferredSelectionReview,emitter:{emit:(name,data)=>events.push([name,data])},getEditorPositionRect:()=>({top:0,left:0,right:0,bottom:0}),closeHistory(){},toast(){},
  })
  await run('concise',async(text,chunk)=>{assert.equal(text,'original');chunk('建议文字')})
  assert.equal(writes,0);assert.equal(disposed,0)
  const proposal=events.find(([name,data])=>name==='ai-streaming-complete'&&data)[1]
  assert.equal(proposal.originalPreserved,true)
  current='changed';assert.equal(proposal.apply(),false);assert.equal(writes,0)
  current='original';assert.equal(proposal.apply(),true);assert.equal(writes,1);assert.equal(disposed,1)
  assert.equal(proposal.apply(),false);assert.equal(requests.current.size,0)
})

test('真实恢复流程必须先备份当前正文；备份失败不写盘，成功后才通知编辑器更新',async()=>{
  const events=[],running={current:false},mounted={current:true},root={current:'C:/Writing'}
  let backupFails=true,error='',closed=0
  const restore=evaluateFunction(callbackFrom('src/components/sixu/article-revision-history.tsx','restore'),{
    selected:{content:'历史正文'},running,mounted,root,path:'a.md',assertOwner:async()=>{},setBusy(){},setError:value=>{error=value},
    prepareActiveEditorDeactivationDurably:async()=>true,join:async(...parts)=>parts.join('/'),readTextFile:async()=> '当前正文',
    recordArticleRevision:async(r,p,content,label)=>{events.push(label);if(backupFails)throw Error('backup failed')},
    useArticleStore:{getState:()=>({saveCurrentArticle:async content=>events.push(['save',content]),flushPendingArticleSave:async()=>events.push('flush')})},
    emitter:{emit:()=>events.push('editor-update')},close(){closed++},
  })
  await restore();assert.match(error,/backup failed/);assert.ok(!events.some(item=>Array.isArray(item)))
  events.length=0;backupFails=false;await restore()
  assert.equal(events[0],'恢复前备份');assert.deepEqual(events[1],['save','历史正文']);assert.equal(events[2],'flush');assert.equal(events[3],'editor-update');assert.equal(closed,1)
})

test('清空正文之前强制记录版本，不受一分钟合并间隔影响',async()=>{
  const f=saveFixture(),checkpoints=[]
  f.setHistory(async(...args)=>checkpoints.push(args))
  await f.state.saveCurrentArticle('');await f.state.flushPendingArticleSave('a.md')
  assert.equal(f.disk(),'')
  assert.ok(checkpoints.some(args=>args[2]==='旧稿'&&args[3]==='清空前'&&args[4]===true))
})

test('统一退出请求先等待独立窗口和主窗口保存，失败时不退出并允许重试', async () => {
  const listeners = new Map()
  const errors = []
  const events = []
  let detachedSaved = false
  let mainSaved = false
  const article = {
    activeFilePath: 'draft.md',
    async flushAllPendingArticleSaves() { events.push('main queue') },
    hasPendingArticleSaves: () => false,
  }
  const { UnsavedCloseGuard } = load('src/components/sixu/unsaved-close-guard.tsx', {
    react: { useEffect: fn => fn(), useRef: current => ({ current }) },
    '@tauri-apps/api/core': { isTauri: () => true },
    '@tauri-apps/api/window': { getCurrentWindow: () => ({ label: 'main' }) },
    '@tauri-apps/api/webviewWindow': { getAllWebviewWindows: async () => [{ label: 'editor-a' }] },
    '@tauri-apps/api/event': {
      listen: async (name, fn) => { listeners.set(name, fn); return () => listeners.delete(name) },
      emitTo: async (label, name, requestId) => {
        assert.equal(name, 'sixu-editor-flush-request')
        events.push('detached')
        const reply = listeners.get('sixu-editor-flush-result')
        reply({ payload: { requestId: 'old-request', label, saved: true } })
        reply({ payload: { requestId, label, saved: detachedSaved } })
      },
    },
    '@tauri-apps/plugin-process': { exit: async () => { events.push('exit') } },
    sonner: { toast: { error: message => errors.push(message) } },
    '@/lib/editor-deactivation': { prepareActiveEditorDeactivationDurably: async () => {
      events.push('main editor')
      return mainSaved
    } },
    '@/stores/article': { __esModule: true, default: { getState: () => article } },
  }, { console: { error() {} } })
  UnsavedCloseGuard()
  const quit = listeners.get('sixu-quit-requested')
  await quit()
  assert.deepEqual(events, ['detached'])
  assert.match(errors.at(-1), /已取消退出/)
  detachedSaved = true
  await quit()
  assert.deepEqual(events.slice(-2), ['detached', 'main editor'])
  mainSaved = true
  await Promise.all([quit(), quit()])
  assert.deepEqual(events.slice(-4), ['detached', 'main editor', 'main queue', 'exit'])
  assert.equal(events.filter(event => event === 'exit').length, 1)
})

test('实际滚动状态Hook在返回集合时恢复位置，元数据更新不把用户再次拉回原位置',()=>{
  const nav=store('src/stores/library-navigation.ts'),setting={workspacePath:'A'}
  const refs=[],effects=[],pending=[];let cursor=0
  const element={scrollTop:0};element.closest=()=>element
  const react={useRef(value){const i=cursor++;return refs[i]??(refs[i]={current:value})},useLayoutEffect(fn,deps){const i=cursor++;const previous=effects[i];if(!previous||deps.some((value,j)=>value!==previous.deps[j]))pending.push(()=>{previous?.cleanup?.();effects[i]={deps,cleanup:fn()}})}}
  const {useLibraryView}=load('src/hooks/use-library-view.ts',{
    react,'@/stores/setting':{__esModule:true,default:select=>select(setting)},
    '@/stores/library-navigation':{defaultLibraryView:{query:'',view:'grid',scrollTop:0},useLibraryNavigation:nav},
  })
  function render(collection,count=20){cursor=0;const result=useLibraryView(collection,true,count);result.anchor.current=element;pending.splice(0).forEach(fn=>fn());return result}
  let a=render('project-a');a.update({query:'实践',view:'list'});element.scrollTop=540
  render('project-b');assert.equal(element.scrollTop,0);element.scrollTop=90
  a=render('project-a');assert.equal(element.scrollTop,540);assert.equal(a.value.query,'实践');assert.equal(a.value.view,'list')
  element.scrollTop=200;render('project-a',30);assert.equal(element.scrollTop,200)
  setting.workspacePath='B';render('project-a');assert.equal(element.scrollTop,0)
  effects.forEach(effect=>effect?.cleanup?.())
})

test('统一讨论搜索匹配标题或消息正文，并把百分号和SQL字符当作普通关键词',async()=>{
  const {DatabaseSync}=await import('node:sqlite')
  const db=new DatabaseSync(':memory:')
  try {
    db.exec("create table conversations(id integer primary key,title text,messageCount integer,isPinned integer,updatedAt integer);create table chats(id integer primary key,conversationId integer,content text,createdAt integer);insert into conversations values(1,'文章标题',2,0,1),(2,'另一个讨论',2,0,2),(3,'空讨论',0,0,3);insert into chats values(11,1,'进度100%',1),(22,2,'正文中的独有关键词',2),(23,2,'稍后的独有关键词',3),(33,3,'独有关键词',4)")
    const {searchSavedConversations}=load('src/db/conversation-search.ts',{'./index':{getDb:async()=>({select:async(sql,args)=>db.prepare(sql).all({$1:args[0]}).map(row=>({...row}))})}})
    assert.deepEqual((await searchSavedConversations('标题')).map(row=>row.id),[1])
    const hits = await searchSavedConversations('独有关键词')
    assert.deepEqual(hits.map(row => [row.id, row.matchedMessageId, row.matchedPassage]), [[2, 23, '稍后的独有关键词']])
    assert.deepEqual((await searchSavedConversations('%')).map(row=>row.id),[1])
    assert.equal((await searchSavedConversations("' OR 1=1--")).length,0)
  }finally{db.close()}
})
