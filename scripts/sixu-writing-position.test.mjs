import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  readWritingPosition,
  rememberWritingPosition,
  remapWritingPositions,
} from '../src/lib/sixu/writing-position.ts'

const storageKey = 'sixu:writing-positions:v1'

function mockStorage(t) {
  const data = new Map()
  globalThis.window = {
    localStorage: {
      getItem: key => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
    },
  }
  t.after(() => delete globalThis.window)
  return data
}

test('续写位置跨会话读取，同名文章按工作区隔离', t => {
  const data = mockStorage(t)
  const entry = { workspace: '项目甲', path: '正文.md', cursor: 120, scrollTop: 480.5 }
  rememberWritingPosition(entry)
  rememberWritingPosition({ ...entry, workspace: '项目乙', cursor: 10 })
  assert.equal(JSON.parse(data.get(storageKey)).length, 2)
  assert.deepEqual(readWritingPosition('项目甲', '正文.md'), entry)
  assert.equal(readWritingPosition('项目乙', '正文.md').cursor, 10)
})

test('移动和删除更新续写记录，移动的文档优先于目标路径旧记录', t => {
  mockStorage(t)
  rememberWritingPosition({ workspace: '写作', path: '旧稿.md', cursor: 50, scrollTop: 120 })
  rememberWritingPosition({ workspace: '写作', path: '新稿.md', cursor: 5, scrollTop: 10 })
  rememberWritingPosition({ workspace: '其他', path: '旧稿.md', cursor: 15, scrollTop: 30 })
  remapWritingPositions('写作', path => path === '旧稿.md' ? '新稿.md' : path)
  assert.equal(readWritingPosition('写作', '旧稿.md'), undefined)
  assert.equal(readWritingPosition('写作', '新稿.md').cursor, 50)
  remapWritingPositions('写作', () => undefined)
  assert.equal(readWritingPosition('写作', '新稿.md'), undefined)
  assert.equal(readWritingPosition('其他', '旧稿.md').cursor, 15)
})

test('保留最新 100 个位置，损坏缓存和不可写存储可以降级', t => {
  const data = mockStorage(t)
  data.set(storageKey, '{')
  assert.equal(readWritingPosition('写作', '正文.md'), undefined)
  for (let index = 0; index <= 100; index++) {
    rememberWritingPosition({ workspace: '写作', path: `${index}.md`, cursor: index, scrollTop: index })
  }
  assert.equal(readWritingPosition('写作', '0.md'), undefined)
  assert.equal(readWritingPosition('写作', '100.md').cursor, 100)
  globalThis.window.localStorage.setItem = () => { throw new Error('quota exceeded') }
  assert.doesNotThrow(() => rememberWritingPosition({
    workspace: '写作', path: '正文.md', cursor: 1, scrollTop: 0,
  }))
})
