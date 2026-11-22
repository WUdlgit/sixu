import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { test } from 'node:test'

// Only the desktop invoke bridge and localStorage are replaced; the real notice
// ordering, scanning and dismissal logic runs as shipped.
const calls = []
const responses = {}
const dismissed = new Set()

globalThis.__calls = calls
globalThis.__responses = responses
globalThis.__dismissed = dismissed
globalThis.window = {
  localStorage: {
    getItem: key => (dismissed.has(key) ? '1' : null),
    setItem: (key, value) => {
      if (value) dismissed.add(key)
      else dismissed.delete(key)
    },
  },
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@tauri-apps/api/core') return { url: 'stub:tauri-core', shortCircuit: true }
    // `data-guard.ts` imports its pure sibling without an extension; the app
    // bundler resolves that, plain Node needs the file name.
    if (specifier.startsWith('.') && !/\.[cm]?[jt]s$/.test(specifier) && context.parentURL?.includes('/src/lib/sixu/')) {
      return { url: new URL(`${specifier}.ts`, context.parentURL).href, shortCircuit: true }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === 'stub:tauri-core') {
      return { format: 'module', shortCircuit: true, source: `
        export async function invoke(command, args) {
          globalThis.__calls.push({ command, args })
          const handler = globalThis.__responses[command]
          return handler ? handler(args) : null
        }
      ` }
    }
    return nextLoad(url, context)
  },
})

const { chooseRecoveryNotice } = await import('../src/lib/sixu/data-guard-pure.ts')
const { readRecoveryNotice, dismissRecoveryNotice } = await import('../src/lib/sixu/data-guard.ts')

function reset() {
  calls.length = 0
  for (const key of Object.keys(responses)) delete responses[key]
  dismissed.clear()
}

function profileInfo(path, extra = {}) {
  return {
    path,
    kind: 'package',
    noteDbBytes: 1024,
    articleFiles: 1,
    articleBytes: 835,
    conversations: 2,
    notes: 1,
    hasApiKey: true,
    updatedAt: 1,
    isCurrent: false,
    ...extra,
  }
}

const importOutcome = {
  source: 'C:/old',
  conversations: 2,
  articleFiles: 1,
  completedAt: 1,
  backupDirectory: 'C:/backup',
}

const storeRecovery = { backupPath: 'C:/app/store.json.corrupt-1', detectedAt: 1 }

function commands() {
  return calls.map(call => call.command)
}

test('同一时间只显示一条恢复提示，顺序固定：导入结果 > 配置损坏 > 导入其它目录', () => {
  const profiles = [profileInfo('C:/old')]

  assert.equal(
    chooseRecoveryNotice({ importOutcome, storeRecovery, dataProfiles: profiles }).kind,
    'import-result',
  )
  assert.equal(
    chooseRecoveryNotice({ importOutcome: null, storeRecovery, dataProfiles: profiles }).kind,
    'store-recovery',
  )
  assert.deepEqual(
    chooseRecoveryNotice({ importOutcome: null, storeRecovery: null, dataProfiles: profiles }),
    { kind: 'data-profiles', profiles },
  )
  assert.equal(chooseRecoveryNotice({ importOutcome: null, storeRecovery: null, dataProfiles: [] }), null)
  assert.equal(chooseRecoveryNotice({ importOutcome: null, storeRecovery: null, dataProfiles: null }), null)
})

test('有导入结果时只读它，不再读配置损坏、不扫描目录', async () => {
  reset()
  responses.sixu_read_import_result = async () => importOutcome

  const notice = await readRecoveryNotice({ libraryEmpty: true })
  assert.equal(notice.kind, 'import-result')
  assert.deepEqual(commands(), ['sixu_read_import_result'])
})

test('配置损坏提示优先于导入其它目录，且不触发扫描', async () => {
  reset()
  responses.sixu_read_import_result = async () => null
  responses.sixu_read_store_recovery = async () => storeRecovery

  const notice = await readRecoveryNotice({ libraryEmpty: true })
  assert.equal(notice.kind, 'store-recovery')
  assert.deepEqual(commands(), ['sixu_read_import_result', 'sixu_read_store_recovery'])
})

test('库不是空库时不提供导入引导，也不扫描目录', async () => {
  reset()
  responses.sixu_read_import_result = async () => null
  responses.sixu_read_store_recovery = async () => null

  const notice = await readRecoveryNotice({ libraryEmpty: false })
  assert.equal(notice, null)
  assert.equal(commands().includes('sixu_scan_data_profiles'), false)
})

test('确认空库时扫描目录，并排除当前目录', async () => {
  reset()
  responses.sixu_read_import_result = async () => null
  responses.sixu_read_store_recovery = async () => null
  responses.sixu_scan_data_profiles = async () => ({
    current: 'C:/current',
    currentPopulated: false,
    candidates: [profileInfo('C:/current'), profileInfo('C:/old')],
  })

  const notice = await readRecoveryNotice({ libraryEmpty: true })
  assert.equal(notice.kind, 'data-profiles')
  assert.deepEqual(notice.profiles.map(profile => profile.path), ['C:/old'])
  assert.equal(commands().includes('sixu_scan_data_profiles'), true)
})

test('用户选择不再提示后，本次会话不再扫描，也不再显示', async () => {
  reset()
  responses.sixu_read_import_result = async () => null
  responses.sixu_read_store_recovery = async () => null
  await dismissRecoveryNotice({ kind: 'data-profiles', profiles: [profileInfo('C:/old')] })
  calls.length = 0

  const notice = await readRecoveryNotice({ libraryEmpty: true })
  assert.equal(notice, null)
  assert.equal(commands().includes('sixu_scan_data_profiles'), false)
})

test('关闭提示时只清理对应来源，不误删其它记录', async () => {
  reset()
  await dismissRecoveryNotice({ kind: 'import-result', outcome: importOutcome })
  assert.deepEqual(commands(), ['sixu_clear_import_result'])

  reset()
  await dismissRecoveryNotice({ kind: 'store-recovery', notice: storeRecovery })
  assert.deepEqual(commands(), ['sixu_clear_store_recovery'])
})

test('没有可显示的提示时，各来源的读取命令只走到需要的那一步', async () => {
  reset()
  responses.sixu_read_import_result = async () => null
  responses.sixu_read_store_recovery = async () => null
  responses.sixu_scan_data_profiles = async () => ({
    current: 'C:/current',
    currentPopulated: true,
    candidates: [],
  })

  const notice = await readRecoveryNotice({ libraryEmpty: true })
  assert.equal(notice, null)
})
