import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { resolveWorkspacePanels } from '../src/lib/sixu/workspace-layout.ts'
import { useWritingWorkspace } from '../src/stores/writing-workspace.ts'

test('参考与讨论双向互斥，收起后不会重新展开先前的侧栏', () => {
  const state = useWritingWorkspace.getState
  state().setDiscussionOpen(true)
  state().setReferenceOwner('article')
  assert.equal(state().discussionOpen, false)
  assert.equal(state().referenceOwner, 'article')
  state().setDiscussionOpen(true)
  assert.equal(state().referenceOwner, null)
  state().setDiscussionOpen(false)
  assert.equal(state().referenceOwner, null)
  state().setReferenceOwner('article')
  state().setReferenceOwner(null)
  assert.equal(state().discussionOpen, false)
  assert.equal(state().referenceOwner, null)
})

test('工具页和文稿页根据同一个开关显示并排讨论', () => {
  for (const surface of ['document', 'library']) {
    assert.deepEqual(resolveWorkspacePanels(false, { surface, discussionOpen: false }), { left: false, center: true, right: false })
    assert.deepEqual(resolveWorkspacePanels(true, { surface, discussionOpen: true }), { left: true, center: true, right: true })
  }
})

test('独立聊天始终保留讨论区', () => {
  assert.deepEqual(resolveWorkspacePanels(false, { surface: 'chat', discussionOpen: false }), { left: false, center: false, right: true })
})

test('page never encodes panel visibility in min/max constraints again', () => {
  const source = readFileSync(new URL('../src/app/core/main/page.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /maxSize=\{centerPanelVisible/)
  assert.doesNotMatch(source, /minSize=\{centerPanelVisible/)
})

test('写这一节只打开目标文章的备料栏，讨论或参考接手时自动收起',()=>{
  const state=useWritingWorkspace.getState
  state().setDiscussionOpen(true)
  state().focusChapter('essay','second')
  assert.deepEqual(state().chapterFocus,{owner:'essay',id:'second'})
  assert.equal(state().section,'draft')
  assert.equal(state().discussionOpen,false)
  assert.equal(state().referenceOwner,null)
  state().setReferenceOwner('essay')
  assert.equal(state().chapterFocus,null)
  state().focusChapter('essay','second')
  state().setDiscussionOpen(true)
  assert.equal(state().chapterFocus,null)
  state().setDiscussionOpen(false)
})
