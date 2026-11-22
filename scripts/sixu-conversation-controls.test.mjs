import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { transformSync } from 'esbuild'

function load(file, mocks, globals = {}) {
  const code = transformSync(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), { loader: file.endsWith('tsx') ? 'tsx' : 'ts', format: 'cjs', jsx: 'automatic' }).code
  const module = { exports: {} }
  new Function('require', 'module', 'exports', ...Object.keys(globals), code)(name => {
    if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`)
    return mocks[name]
  }, module, module.exports, ...Object.values(globals))
  return module.exports
}

test('专注对话实际隐藏编辑器时，一次点击即可显示，下一次即可隐藏', async () => {
  let state
  const workspace = { surface: "library", discussionOpen: false, setSurface(value) { this.surface = value }, setDiscussionOpen(value) { this.discussionOpen = value } }
  const storage = { getItem: () => null, setItem() {} }
  const store = { get: async () => undefined, set: async () => {}, save: async () => {} }
  load('src/stores/sidebar.ts', {
    './writing-workspace': {useWritingWorkspace:{getState:()=>workspace}},
    zustand: { create: initialize => (state = initialize(update => Object.assign(state, typeof update === 'function' ? update(state) : update), () => state)) },
    '@tauri-apps/plugin-store': { Store: { load: async () => store } },
  }, { localStorage: storage, window: {} })
  state.setWorkspaceMode('conversation')
  assert.equal(workspace.surface, 'chat')
  await state.toggleCenterPanel()
  assert.equal(workspace.surface, 'document')
  assert.equal(workspace.discussionOpen, true)
  await state.toggleCenterPanel()
  assert.equal(workspace.surface, 'chat')
})

function componentFixture(file, state) {
  const slots = []
  let cursor = 0
  const jsx = (type, props) => ({ type, props })
  const hooks = { useEffect() {}, useId: () => 'test-id', useRef: value => ({ current: value }), useState: initial => {
    const index = cursor++
    if (!(index in slots)) slots[index] = initial
    return [slots[index], value => { slots[index] = value }]
  } }
  const ui = new Proxy({}, { get: (_, name) => name })
  const mocks = {
    react: hooks, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'lucide-react': ui, '@/components/ui/button': ui, '@/components/ui/input': ui, '@/components/ui/dialog': ui,
    '@/stores/chat': { __esModule: true, default: selector => selector(state) },
    '@/stores/sidebar': { useSidebarStore: { getState: () => ({ setWorkspaceMode: mode => state.modes.push(mode) }) } },
    '@/lib/plugins/ui-registry': { usePluginUiStore: { getState: () => ({ setActiveRightView: () => {} }) } },
    '@/lib/sixu/profile': { loadWritingProfile: async () => ({}) },
    '@/lib/sixu/writing': {}, '@/lib/emitter': { __esModule: true, default: {} },
    '@/components/sixu/conversation-rename-dialog': ui,
    './conversation-rename-dialog': ui,
    './conversation-rename-dialog.css': {},
  }
  const component = load(file, mocks)
  return props => { cursor = 0; return (component.WritingHome || component.ConversationRenameDialog)(props) }
}

function elements(node) {
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap(elements)
  return [node, ...elements(node.props?.children)]
}
function text(node) {
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(text).join('')
  return node && typeof node === 'object' ? text(node.props?.children) : ''
}

test('首页新建与继续是不同操作，即使历史标题叫“新对话”', async () => {
  const calls = [], state = { conversations: [{ id: 7, title: '新对话', messageCount: 2, updatedAt: 1 }], modes: [],
    startNewConversation: async () => { calls.push('new') }, switchConversation: async id => { calls.push(id) } }
  const render = componentFixture('src/components/sixu/writing-home.tsx', state)
  const nodes = elements(render())
  const create = nodes.find(node => node.type === 'Button' && text(node).includes('新建对话'))
  assert.ok(create, 'dedicated new conversation entry')
  await create.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, ['new'])
  assert.deepEqual(state.modes, ['conversation'])
  const resume = nodes.find(node => node.type === 'Button' && text(node).includes('继续：'))
  assert.ok(resume, 'history entry explicitly says continue')
  await resume.props.onClick()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(calls, ['new', 7])
})

test('重命名提交指定会话的新名称，不新建、不切换会话', async () => {
  const calls = [], state = { updateConversationTitle: async (...args) => calls.push(args) }
  const render = componentFixture('src/components/sixu/conversation-rename-dialog.tsx', state)
  let closed = 0
  const props = { conversation: { id: 7, title: '新对话' }, onClose: () => { closed++ } }
  let nodes = elements(render(props))
  assert.ok(nodes.some(node => node.type === 'dialog' && node.props['aria-labelledby']))
  const input = nodes.find(node => node.type === 'Input')
  assert.equal(input.props.onKeyDown, undefined, 'native form submission keeps IME confirmation safe')
  input.props.onChange({ target: { value: '  我的创作讨论  ' } })
  nodes = elements(render(props))
  await nodes.find(node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  assert.deepEqual(calls, [[7, '我的创作讨论']])
  assert.equal(closed, 1)
})

test('重命名失败保留输入及弹窗；取消不写入名称', async () => {
  const state = { updateConversationTitle: async () => { throw new Error('write failed') } }
  const render = componentFixture('src/components/sixu/conversation-rename-dialog.tsx', state)
  let closed = 0
  const props = { conversation: { id: 7, title: '新对话' }, onClose: () => { closed++ } }
  elements(render(props)).find(node => node.type === 'Input').props.onChange({ target: { value: '创作讨论' } })
  await elements(render(props)).find(node => node.type === 'form').props.onSubmit({ preventDefault() {} })
  const tree = render(props)
  assert.match(text(tree), /名称暂时未能保存/)
  assert.equal(elements(tree).find(node => node.type === 'Input').props.value, '创作讨论')
  assert.equal(closed, 0)
  elements(tree).find(node => node.type === 'Button' && text(node) === '取消').props.onClick()
  assert.equal(closed, 1)
})
