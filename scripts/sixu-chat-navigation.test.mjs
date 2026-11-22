import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { transformSync } from 'esbuild'

function fixture() {
  let state
  const histories = [{ id: 7, title: '旧讨论', messageCount: 2, updatedAt: 1 }, { id: 8, title: '另一讨论', messageCount: 2, updatedAt: 2 }]
  let reader = async id => [{ id: id * 10, conversationId: id, content: `message-${id}` }]
  let initialize = async () => {}
  const code = transformSync(readFileSync(new URL('../src/stores/chat.ts', import.meta.url),'utf8'), {loader:'ts', format:'cjs', supported:{'dynamic-import':false}}).code
  const mocks = {
    zustand: {create: initialize => (state = initialize(update => Object.assign(state, typeof update === 'function' ? update(state) : update), () => state))},
    '@/db/chats': {getChatsByConversation: id => reader(id)},
    '@/db': {initAllDatabases: () => initialize()},
    '@tauri-apps/plugin-store': {Store: {load: async () => ({get:async()=>null,set:async()=>{},save:async()=>{}})}},
    '@/lib/locales': {locales:[]},
    '@/db/conversations': {getAllConversations:async()=>histories, syncConversationMessageCount:async()=>{},getConversation:async id=>histories.find(item=>item.id===id)},
    '@/lib/memory/auto-memory': {scheduleConversationMemoryExtraction(){}},
  }
  const module={exports:{}}
  new Function('require','module','exports',code)(name=>{if(!(name in mocks))throw Error(`Unexpected import: ${name}`);return mocks[name]},module,module.exports)
  return {state, setReader:next=>{reader=next}, setInitialize:next=>{initialize=next}}
}
function deferred() {let resolve; const promise = new Promise(done=>{resolve=done}); return {promise,resolve}}

test('显式新建空白讨论之后，兼容标签初始化不能恢复旧讨论',async()=>{
  const {state}=fixture()
  await state.init(1)
  assert.equal(state.currentConversationId,7)
  await state.startNewConversation()
  assert.equal(state.currentConversationId,null)
  await state.init(2)
  assert.equal(state.currentConversationId,null)
  assert.deepEqual(state.chats,[])
})

test('先打开的旧讨论晚返回时，不能覆盖后来选择的讨论',async()=>{
  const {state,setReader}=fixture()
  await state.init(1)
  const slow=deferred()
  setReader(id=>id===7?slow.promise:Promise.resolve([{id:80,conversationId:8,content:'new'}]))
  const oldRequest=state.switchConversation(7)
  await new Promise(resolve=>setImmediate(resolve))
  await state.switchConversation(8)
  slow.resolve([{id:70,conversationId:7,content:'old'}])
  await oldRequest
  assert.equal(state.currentConversationId,8)
  assert.equal(state.chats[0].conversationId,8)
})

test('启动恢复尚未完成时新建讨论，启动返回不能覆盖用户选择',async()=>{
  const {state,setInitialize}=fixture(), gate=deferred()
  setInitialize(()=>gate.promise)
  const startup=state.init(1)
  await state.startNewConversation()
  gate.resolve()
  await startup
  assert.equal(state.currentConversationId,null)
  assert.deepEqual(state.chats,[])
})

test('初始化失败后仍可重试，并恢复真实历史',async()=>{
  const {state,setInitialize}=fixture()
  setInitialize(async()=>{throw Error('database unavailable')})
  await assert.rejects(state.init(1))
  setInitialize(async()=>{})
  await state.init(1)
  assert.equal(state.currentConversationId,7)
})

test('标签变化不能把临时讨论切回已保存历史',async()=>{
  const {state}=fixture()
  await state.init(1)
  state.startTemporaryConversation()
  await state.init(2)
  assert.equal(state.isTemporaryConversation,true)
  assert.equal(state.currentConversationId,null)
})

test('旧讨论读取期间新建空白讨论，迟到的读取不能重新填回消息',async()=>{
  const {state,setReader}=fixture()
  await state.init(1)
  const gate=deferred();setReader(()=>gate.promise)
  const switching=state.switchConversation(8)
  await new Promise(resolve=>setImmediate(resolve))
  await state.startNewConversation()
  gate.resolve([{id:80,conversationId:8}])
  await switching
  assert.equal(state.currentConversationId,null)
  assert.deepEqual(state.chats,[])
})
