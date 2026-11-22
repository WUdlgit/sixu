import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildWritingPrompt, DEFAULT_WRITING_PROFILE, normalizeWritingProfile, SIXU_WRITING_GUIDANCE, stripLegacyGuidanceFromDefaultPrompt } from '../src/lib/sixu/writing.ts'

test('未选题时，大纲操作不能假定用户已选题', () => {
  const prompt = buildWritingPrompt('outline', '   ', DEFAULT_WRITING_PROFILE)
  assert.match(prompt, /没有确定具体题目/)
  assert.match(prompt, /先问我选哪个题目/)
  assert.match(prompt, /不要生成正文或写入文件/)
})

test('全文和逐节入口都要求确认大纲，逐节不会自动写完', () => {
  const draft = buildWritingPrompt('draft', '学习与行动', DEFAULT_WRITING_PROFILE)
  const section = buildWritingPrompt('section', '学习与行动', DEFAULT_WRITING_PROFILE)
  assert.match(draft, /否则先让我确认大纲/)
  assert.match(section, /本次只写下一节/)
  assert.match(section, /不自动继续/)
})

test('用户偏好和样例进入请求，但不把样例中的经历归给用户', () => {
  const profile = { ...DEFAULT_WRITING_PROFILE, audience: '大学生', sample: '示例作者做了十年研究。' }
  const prompt = buildWritingPrompt('interview', '我的困惑', profile)
  assert.match(prompt, /大学生/)
  assert.match(prompt, /示例作者做了十年研究/)
  assert.match(prompt, /不将其中经历当作用户经历/)
  assert.match(prompt, /一次只问一个问题/)
})

test('旧的或部分偏好可读取；用户主动清空的字段不被默认值覆盖', () => {
  assert.deepEqual(normalizeWritingProfile(null), DEFAULT_WRITING_PROFILE)
  const profile = normalizeWritingProfile({ style: '', sample: 123, direction: '读书' })
  assert.equal(profile.style, '')
  assert.equal(profile.direction, '读书')
  assert.equal(profile.sample, '')
})

test('旧的默认提示词里存了写作边界时，迁移只清空默认项，不重写用户自己的提示词', () => {
  const legacy = [
    { id: '0', title: '思序写作伙伴', content: SIXU_WRITING_GUIDANCE, isDefault: true },
    { id: '1', title: '我的提示词', content: '先问我素材够不够。' },
  ]
  const migrated = stripLegacyGuidanceFromDefaultPrompt(legacy)
  assert.equal(migrated[0].content, '')
  assert.equal(migrated[1].content, '先问我素材够不够。')

  const custom = [{ id: '0', title: '思序写作伙伴', content: '我改过的提示词', isDefault: true }]
  assert.equal(stripLegacyGuidanceFromDefaultPrompt(custom), custom)

  const copy = [
    { id: '0', title: '思序写作伙伴', content: '', isDefault: true },
    { id: '1', title: '边界副本', content: SIXU_WRITING_GUIDANCE },
  ]
  assert.equal(stripLegacyGuidanceFromDefaultPrompt(copy), copy)
})
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import * as systemPrompt from '../src/lib/ai/system-prompt.ts'

test('实际组装的写作提示保留选区、偏好和来源边界，旧工具设置不再注入编程说明', () => {
  const source = readFileSync(new URL('../src/lib/agent/prompt-assembler.ts', import.meta.url), 'utf8')
  const compiled = transformSync(source, { loader:'ts', format:'cjs' }).code
  const mod = { exports:{} }
  const modules = {
    '@/lib/ai/system-prompt':systemPrompt,
    '@/lib/ai/token-counter':{ estimateTokens:text => text.length },
  }
  new Function('require','module','exports',compiled)(name => {
    assert.ok(name in modules, name)
    return modules[name]
  },mod,mod.exports)
  const context = {
    currentQuote:{fileName:'稿件.md',articlePath:'稿件.md',from:3,to:7,startLine:1,endLine:1,fullContent:'采访原话'},
    availableSkills:[{id:'retired-skill',name:'旧脚本'}],selectedSkills:['retired-skill'],selectedMcpServerIds:['old-service'],
  }
  const prompt = new mod.exports.AgentPromptAssembler().assemble(context,[],'写作偏好：先提出反例','作者保存的线索')
  for (const text of ['先聊再写','明确要求联网','采访原话','先提出反例','作者保存的线索','editor_replace_range']) assert.ok(prompt.includes(text),text)
  assert.doesNotMatch(prompt,/retired-skill|old-service|skill_run_code|mcp_call_tool|NoteGen Agent/)
})
