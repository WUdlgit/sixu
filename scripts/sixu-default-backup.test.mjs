import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

// The default backup bootstrap talks to the desktop store, the Documents folder
// and the managed-backup settings module. Replace only those three seams so the
// real bootstrap logic runs without touching user data.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@tauri-apps/plugin-store') return { url: 'stub:plugin-store', shortCircuit: true }
    if (specifier === '@tauri-apps/api/path') return { url: 'stub:api-path', shortCircuit: true }
    if (specifier === '@/lib/backup/managed-backup') return { url: 'stub:managed-backup', shortCircuit: true }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === 'stub:plugin-store') {
      return { format: 'module', shortCircuit: true, source: 'export const Store = { load: async () => globalThis.__fakeStore() }' }
    }
    if (url === 'stub:api-path') {
      return { format: 'module', shortCircuit: true, source: `
        export const documentDir = async () => globalThis.__documents
        export const join = async (...parts) => parts.filter(Boolean).join('/')
      ` }
    }
    if (url === 'stub:managed-backup') {
      return { format: 'module', shortCircuit: true, source: `
        export const DEFAULT_MANAGED_BACKUP_RETENTION = 10
        export async function loadManagedBackupSettings() {
          globalThis.__loadCalls += 1
          return globalThis.__settings
        }
        export async function saveManagedBackupSettings(settings) {
          if (globalThis.__saveError) throw globalThis.__saveError
          globalThis.__saved.push(settings)
        }
      ` }
    }
    return nextLoad(url, context)
  },
})

const { ensureDefaultLocalBackup } = await import('../src/lib/sixu/default-backup.ts')

function reset({ initialized = false, directory = '', documents = 'C:/Users/me/Documents', loadError = null, saveError = null } = {}) {
  const flags = new Map()
  const saves = []
  if (initialized) flags.set('sixuDefaultBackupInitialized', true)
  globalThis.__settings = { directory, schedule: 'disabled', retention: 10, lastSuccessAt: null, lastError: null }
  globalThis.__documents = documents
  globalThis.__saved = []
  globalThis.__loadCalls = 0
  globalThis.__saveError = saveError
  globalThis.__fakeStore = () => ({
    get: async key => flags.get(key),
    set: async (key, value) => { flags.set(key, value) },
    save: async () => { saves.push(true) },
    ...(loadError ? { get: async () => { throw loadError } } : {}),
  })
  return { flags, saves, settings: () => globalThis.__settings }
}

test('首次启动：默认备份通过 managed-backup 设置，启用每天一次并保留 10 份', async () => {
  const state = reset()
  await ensureDefaultLocalBackup()
  assert.deepEqual(globalThis.__saved, [
    { directory: 'C:/Users/me/Documents/思序备份', schedule: 'daily', retention: 10 },
  ])
  assert.equal(state.flags.get('sixuDefaultBackupInitialized'), true)
  assert.equal(state.saves.length, 1)
})

test('用户已配置备份目录：只记录初始化，不覆盖用户的选择', async () => {
  const state = reset({ directory: 'D:/我的备份' })
  await ensureDefaultLocalBackup()
  assert.equal(globalThis.__saved.length, 0)
  assert.equal(state.flags.get('sixuDefaultBackupInitialized'), true)
})

test('已完成初始化：不读取也不写入备份设置', async () => {
  const state = reset({ initialized: true })
  await ensureDefaultLocalBackup()
  assert.equal(globalThis.__loadCalls, 0)
  assert.equal(globalThis.__saved.length, 0)
  assert.equal(state.saves.length, 0)
})

test('无法解析文档目录：保持未初始化，下次启动重试', async () => {
  const state = reset({ documents: null })
  await ensureDefaultLocalBackup()
  assert.equal(globalThis.__saved.length, 0)
  assert.equal(state.flags.has('sixuDefaultBackupInitialized'), false)
})

test('保存设置失败：不抛出，也不记录为已初始化', async () => {
  const state = reset({ saveError: new Error('disk full') })
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    await ensureDefaultLocalBackup()
  } finally {
    console.warn = originalWarn
  }
  assert.equal(state.flags.has('sixuDefaultBackupInitialized'), false)
})

test('读取设置失败：不抛出（启动不被可选服务阻断）', async () => {
  const state = reset({ loadError: new Error('store unavailable') })
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    await ensureDefaultLocalBackup()
  } finally {
    console.warn = originalWarn
  }
  assert.equal(globalThis.__saved.length, 0)
  assert.equal(state.flags.has('sixuDefaultBackupInitialized'), false)
})
