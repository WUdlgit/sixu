import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { transformSync } from 'esbuild'
import { DEFAULT_WORKSPACE_WIDTHS, normalizeWorkspaceWidths, resolveWorkspaceWidths } from '../src/lib/sixu/workspace-widths.ts'

const load=(file,mocks,globals={})=>{
  const code=transformSync(readFileSync(new URL(`../${file}`,import.meta.url),'utf8'),{loader:'tsx',jsx:'automatic',format:'cjs'}).code
  const module={exports:{}}
  new Function('require','module','exports',...Object.keys(globals),code)(name=>{if(!(name in mocks))throw Error(`Unexpected import: ${name}`);return mocks[name]},module,module.exports,...Object.values(globals))
  return module.exports
}

test('损坏、超限和非法宽度不能恢复成挤压内容的布局',()=>{
  for(const saved of [null,[],{},'bad',{sidebar:NaN,discussion:Infinity},{sidebar:0,discussion:9999}]) assert.deepEqual(normalizeWorkspaceWidths(saved),DEFAULT_WORKSPACE_WIDTHS)
  assert.deepEqual(normalizeWorkspaceWidths({sidebar:360,discussion:440}),{sidebar:360,discussion:440})
})

test('在桌面窗口和极端拖动位置保留至少 360 像素正文空间',()=>{
  for(const viewport of [901,1024,1200,1440,1920]) for(const sidebar of [224,280,480]) for(const discussion of [300,380,640]) {
    const result=resolveWorkspaceWidths({sidebar,discussion},viewport,true,true)
    assert.ok(result.sidebar>=224 && result.discussion>=300)
    assert.ok(viewport-result.sidebar-result.discussion-16>=360)
  }
})

test('收起或缩小窗口只约束显示，不改写用户保存的宽度',()=>{
  const preferred={sidebar:440,discussion:600}
  assert.equal(resolveWorkspaceWidths(preferred,1440,false,true).sidebar,52)
  resolveWorkspaceWidths(preferred,950,true,true)
  assert.deepEqual(preferred,{sidebar:440,discussion:600})
  const restored=resolveWorkspaceWidths(preferred,1920,true,true)
  assert.equal(restored.sidebar,440);assert.equal(restored.discussion,600)
})

function handleFixture(reverse=false) {
  const calls=[],ref={current:null}
  const jsx=(type,props)=>({type,props})
  const {WorkspaceResizeHandle}=load('src/components/sixu/workspace-resize-handle.tsx',{
    react:{useRef:()=>ref,useState:()=>[false,()=>{}]},'react/jsx-runtime':{jsx,jsxs:jsx},
  })
  const target={focus(){},setPointerCapture(){},hasPointerCapture:()=>true,releasePointerCapture(){}}
  const handle=WorkspaceResizeHandle({label:'调宽',controls:'pane',className:'test',size:300,min:224,max:480,reverse,onResize:value=>calls.push(['resize',value]),onCommit:()=>calls.push(['save']),onReset:()=>calls.push(['reset'])}).props
  return {handle,calls,target,ref}
}

test('指针拖动、边界限制和松手保存使用同一宽度状态',()=>{
  const {handle,calls,target}=handleFixture()
  handle.onPointerDown({button:0,clientX:100,pointerId:1,preventDefault(){},currentTarget:target})
  handle.onPointerMove({clientX:160,pointerId:2})
  assert.deepEqual(calls,[],'ignore unrelated pointers')
  handle.onPointerMove({clientX:160,pointerId:1})
  handle.onPointerMove({clientX:10000,pointerId:1})
  handle.onPointerUp({pointerId:1,currentTarget:target})
  assert.deepEqual(calls,[['resize',360],['resize',480],['save']])
})

test('右侧分隔线向左拖会扩大讨论区；取消恢复原宽度且不保存',()=>{
  const {handle,calls,target}=handleFixture(true)
  handle.onPointerDown({button:0,clientX:100,pointerId:1,preventDefault(){},currentTarget:target})
  handle.onPointerMove({clientX:40,pointerId:1})
  handle.onPointerCancel()
  handle.onLostPointerCapture()
  assert.deepEqual(calls,[['resize',360],['resize',300]])
})

test('分隔线可由键盘调节、双击重置；无拖动时不保存',()=>{
  const {handle,calls,target}=handleFixture()
  handle.onPointerUp({pointerId:1,currentTarget:target})
  handle.onKeyDown({key:'ArrowRight',shiftKey:false,preventDefault(){}})
  handle.onKeyDown({key:'Home',shiftKey:false,preventDefault(){}})
  handle.onDoubleClick()
  assert.deepEqual(calls,[['resize',316],['save'],['resize',224],['save'],['reset']])
})


test('拖动结束保存宽度，重新挂载恢复；本地存储失败仍可调节',()=>{
  let stored=JSON.stringify({sidebar:360,discussion:420}),fail=false,cursor=0,ref
  const slots=[],effects=[]
  const {useWorkspaceWidths}=load('src/hooks/use-workspace-widths.ts',{
    react:{useEffect:effect=>effects.push(effect),useRef:value=>ref??=( {current:value} ),useState:initial=>{
      const index=cursor++;if(!(index in slots))slots[index]=initial
      return [slots[index],value=>{slots[index]=value}]
    }},
    '@/lib/sixu/workspace-widths':{DEFAULT_WORKSPACE_WIDTHS,normalizeWorkspaceWidths,resolveWorkspaceWidths,WORKSPACE_WIDTHS_KEY:'sixu-workspace-widths-v1'},
  },{window:{innerWidth:1440,addEventListener(){},removeEventListener(){}},localStorage:{getItem:()=>stored,setItem:(key,value)=>{
    assert.equal(key,'sixu-workspace-widths-v1');if(fail)throw Error('storage unavailable');stored=value
  }}})
  const render=()=>{cursor=0;return useWorkspaceWidths(true,true)}
  render();effects[0]()
  let widths=render();assert.equal(widths.sidebar,360)
  widths.resize('sidebar',390);widths.commit()
  assert.equal(JSON.parse(stored).sidebar,390)
  assert.equal(normalizeWorkspaceWidths(JSON.parse(stored)).sidebar,390)
  fail=true;widths=render();widths.resize('sidebar',400)
  assert.doesNotThrow(()=>widths.commit())
  assert.equal(render().sidebar,400)
})
