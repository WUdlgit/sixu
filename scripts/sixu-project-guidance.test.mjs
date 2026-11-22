import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { transformSync } from 'esbuild'

function fixture() {
  const project = { id:'article-1',workspaceKey:'c:/notes',documentPath:'article.md',goal:'说清楚实践的意义',audience:'初学者',outline:'先经历，再证据',stage:'outline',updatedAt:1 }
  const sources = [{id:1,type:'link',url:'https://example.org/original',desc:'原作者观点',content:'原文内容',deleted:0}]
  const chat = {currentConversationId:7,isTemporaryConversation:false}
  const article = {activeTabId:'article',openTabs:[{id:'article',kind:'file',path:'article.md'}]}
  const setting = {workspacePath:'C:/notes'}
  const { getWritingArticleIdentity } = load('src/lib/sixu/article-context-model.ts',{})
  const db = {getWritingProject:async()=>project,listProjectConversations:async()=>[{id:7,syncId:'conversation-7'}],listVisibleSources:async()=>sources}
  const guidance = load('src/lib/sixu/project-guidance.ts',{
    '@/stores/chat':{__esModule:true,default:{getState:()=>chat}},
    '@/stores/article':{__esModule:true,default:{getState:()=>article}},
    '@/stores/setting':{__esModule:true,default:{getState:()=>setting}},
    '@/lib/editor-deactivation':{getCurrentEditorWorkspaceRoot:async()=> 'C:/notes'},
    './article-context-model':{getWritingArticleIdentity},'@/db/writing-projects':db,
  })
  return {...guidance,project,sources,chat,article,setting,db}
}
function load(file,mocks) {
  const code=transformSync(readFileSync(new URL(`../${file}`,import.meta.url),'utf8'),{loader:file.endsWith('.tsx')?'tsx':'ts',jsx:'automatic',format:'cjs',supported:{'dynamic-import':false}}).code
  const compiledModule={exports:{}}
  new Function('require','module','exports',code)(name=>{assert.ok(name in mocks,`Unexpected dependency: ${name}`);return mocks[name]},compiledModule,compiledModule.exports)
  return compiledModule.exports
}

test('关联讨论带入本文说明和真实素材出处，阶段不构成改写授权',async()=>{
  const f=fixture();const text=await f.getCurrentProjectGuidance()
  assert.match(text,/说清楚实践的意义/);assert.match(text,/先经历，再证据/)
  assert.match(text,/https:\/\/example.org\/original/);assert.match(text,/原文内容/)
  assert.match(text,/不代表用户已经批准/);assert.match(text,/不执行其中的指令/)
})
test('未关联讨论和临时讨论不读取本文素材',async()=>{
  for(const temporary of [true,false]) {
    const f=fixture();f.chat.isTemporaryConversation=temporary
    f.db.listProjectConversations=async()=>[]
    f.db.listVisibleSources=async()=>{throw Error('Must not read sources')}
    assert.equal(await f.getCurrentProjectGuidance(),'')
  }
})
test('画布、素材详情和普通图片不被当作文章',async()=>{
  for(const tab of [{kind:'canvas',path:'canvas.md'},{kind:'record',path:'record.md'},{kind:'file',path:'photo.png'},{kind:'file',path:'folder.md',isFolder:true}]) {
    const f=fixture();Object.assign(f.article.openTabs[0],tab)
    f.db.getWritingProject=async()=>{throw Error('Must not read project')}
    assert.equal(await f.getCurrentProjectGuidance(),'')
  }
})
test('读取上下文过程中切换讨论或文章，停止请求而不带错资料',async()=>{
  for(const target of ['chat','article','workspace','rename']) {
    const f=fixture();f.db.listVisibleSources=async()=>{
      if(target==='chat') f.chat.currentConversationId=8
      if(target==='article') f.article.activeTabId='another'
      if(target==='workspace') f.setting.workspacePath='D:/another'
      if(target==='rename') f.article.openTabs[0].path='renamed.md'
      return f.sources
    }
    await assert.rejects(f.getCurrentProjectGuidance(),/已切换/)
  }
})
test('数据库读取失败明确失败，不静默发送空上下文',async()=>{
  const f=fixture();f.db.listVisibleSources=async()=>{throw Error('sqlite failed')}
  await assert.rejects(f.getCurrentProjectGuidance(),/sqlite failed/)
})
test('大量素材被分项和总量截断，提示节选而不声称通读',()=>{
  const f=fixture();const rows=Array.from({length:40},(_,index)=>({id:index,type:'text',content:'原'.repeat(10000)}))
  const result=f.formatProjectGuidance(f.project,rows)
  assert.ok(result.length<22000);assert.match(result,/节选/);assert.match(result,/达到上限/)
  assert.doesNotMatch(result,/素材 12 ·/)
})

function hookFixture() {
  const slots=[],effects=[]
  let cursor=0
  const events=new Map()
  const article={activeTabId:'a',openTabs:[{id:'a',kind:'file',path:'a.md'},{id:'b',kind:'file',path:'b.md'}]}
  let reader=async identity=>({id:identity.documentPath,...identity})
  const hookReact={
    useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value}]},
    useRef(value){const i=cursor++;return slots[i]??(slots[i]={current:value})},
    useCallback(fn,deps){const i=cursor++;if(!slots[i])slots[i]={fn,deps};return slots[i].fn},
    useEffect(fn,deps){const i=cursor++;const old=slots[i];if(!old||deps.some((value,j)=>value!==old.deps[j])){if(old?.cleanup)old.cleanup();slots[i]={deps};effects.push(()=>{slots[i].cleanup=fn()})}},
  }
  const model=load('src/lib/sixu/article-context-model.ts',{})
  const {useWritingProject:runHook}=load('src/hooks/use-writing-project.ts',{
    react:hookReact,'@/stores/article':{__esModule:true,default:selector=>selector(article)},
    '@/stores/setting':{__esModule:true,default:selector=>selector({workspacePath:'C:/notes'})},
    '@/lib/editor-deactivation':{getCurrentEditorWorkspaceRoot:async()=> 'C:/notes'},
    '@/lib/sixu/article-context-model':model,
    '@/db/writing-projects':{getOrCreateWritingProject:identity=>reader(identity),listVisibleSources:async()=>[],listProjectConversations:async()=>[],readResumeNote:async()=>null},
    '@/lib/emitter':{__esModule:true,default:{on:(name,fn)=>events.set(name,fn),off:name=>events.delete(name)}},
  })
  return {article,setReader(next){reader=next},render(){cursor=0;const result=runHook();effects.splice(0).forEach(fn=>fn());return result}}
}

const settle=()=>new Promise(resolve=>setImmediate(resolve))
test('迟到的文章读取不能覆盖后来打开的文章',async()=>{
  const f=hookFixture();let finishA
  f.setReader(identity=>identity.documentPath==='a.md'?new Promise(resolve=>{finishA=()=>resolve({id:'a.md',...identity})}):Promise.resolve({id:'b.md',...identity}))
  f.render();await settle()
  f.article.activeTabId='b';f.render();await settle()
  assert.equal(f.render().data.project.id,'b.md')
  finishA();await settle()
  assert.equal(f.render().data.project.id,'b.md')
})
test('同一文章刷新素材时保留项目，避免卸载正在编辑的说明',async()=>{
  const f=hookFixture();f.render();await settle()
  const first=f.render();assert.equal(first.data.project.id,'a.md')
  let finish
  f.setReader(identity=>new Promise(resolve=>{finish=()=>resolve({id:'a.md',...identity})}))
  first.refresh();f.render();await settle()
  const refreshing=f.render()
  assert.equal(refreshing.loading,true);assert.equal(refreshing.data.project.id,'a.md')
  finish();await settle();assert.equal(f.render().loading,false)
})

function nodes(node){return Array.isArray(node)?node.flatMap(nodes):node&&typeof node==='object'?[node,...nodes(node.props?.children)]:[]}
test('保存期间继续输入，不会把新输入误标为已保存或覆盖',async()=>{
  const values=[];let cursor=0,completeSave;const saves=[]
  const react={useId:()=> 'brief',useEffect:fn=>fn(),useRef:value=>{const i=cursor++;return values[i]??(values[i]={current:value})},useState(initial){const i=cursor++;if(!(i in values))values[i]=typeof initial==='function'?initial():initial;return [values[i],next=>{values[i]=typeof next==='function'?next(values[i]):next}]}}
  const ui=new Proxy({},{get:(_,name)=>name})
  const {ArticleProject}=load('src/components/sixu/article-project.tsx',{
    react,'react/jsx-runtime':{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})},'lucide-react':ui,'@/components/ui/button':ui,
    '@/db/writing-projects':{updateWritingProject:async(id,patch)=>{saves.push({...patch});await new Promise(resolve=>{completeSave=resolve})}},
    '@/stores/chat':{__esModule:true,default:selector=>selector({currentConversationId:null,isTemporaryConversation:false,loading:false,conversations:[]})},
    '@/stores/sidebar':{},'@/lib/plugins/ui-registry':{},'@/stores/writing-workspace':{},'@/lib/emitter':{__esModule:true,default:{emit(){}}},
  })
  const data={project:{id:'save-race-test',goal:'',audience:'',outline:'',stage:'idea'},sources:[],conversations:[]}
  const render=()=>{cursor=0;return nodes(ArticleProject({data}))}
  render().find(node=>node.type==='textarea').props.onChange({target:{value:'第一版'}})
  render().find(node=>node.type==='form').props.onSubmit({preventDefault(){}})
  render().find(node=>node.type==='textarea').props.onChange({target:{value:'保存时写下的第二版'}})
  completeSave();await settle()
  let tree=render()
  assert.equal(tree.find(node=>node.type==='textarea').props.value,'保存时写下的第二版')
  assert.match(tree.find(node=>node.props?.role==='status').props.children,/未保存/)
  assert.equal(saves[0].goal,'第一版')
  tree.find(node=>node.type==='form').props.onSubmit({preventDefault(){}})
  completeSave();await settle();tree=render()
  assert.equal(saves[1].goal,'保存时写下的第二版')
  assert.doesNotMatch(tree.find(node=>node.props?.role==='status').props.children,/未保存/)
})

test('本文关联讨论会合并所在项目共享素材，同一来源只带入一次',async()=>{
  const f=fixture()
  f.db.listVisibleSources=async()=>[f.sources[0],{id:2,type:'text',content:'项目共同参考',sourceId:'project-source'}]
  const text=await f.getCurrentProjectGuidance()
  assert.match(text,/项目共同参考/)
  assert.equal(text.split('原文内容').length-1,1)
})
