/** File-backed projects use existing folders; this layer adds no second identity. */
export function articleFileName(title: string): string {
  const name = title.trim().replace(/\.(md|markdown)$/i, '').trim()
  if (!name) throw new Error('请输入文章标题。')
  if (name.length > 120) throw new Error('标题请控制在 120 个字符以内。')
  if (/[<>:"/\\|?*\u0000-\u001f]/.test(name) || /^[.]/.test(name) || /[. ]$/.test(name)) {
    throw new Error('标题不能包含路径、特殊文件名字符，或以点开头、结尾。')
  }
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) throw new Error('这个名称被系统保留，请换一个标题。')
  return `${name}.md`
}

export function articleRelativePath(folder: string, file: string): string {
  if (!file || file === '.' || file === '..' || /[\\/:]/.test(file)) throw new Error('文章路径无效。')
  if (folder && (folder.includes('\\') || folder.includes(':') || folder.startsWith('/')
    || folder.split('/').some(part => !part || part === '.' || part === '..'))) throw new Error('创作项目位置无效，请重新选择。')
  return folder ? `${folder}/${file}` : file
}

export function articleExcerpt(markdown: string): string {
  return markdown.replace(/^\uFEFF/, '').replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
    .replace(/```[\s\S]*?(?:```|$)/g, ' ').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/<[^>]*>/g, ' ')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+)/gm, '')
    .replace(/[*_~`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 240)
}

export function articleDate(value?: string | null): number {
  const timestamp = value ? new Date(value).getTime() : 0
  return Number.isFinite(timestamp) ? timestamp : 0
}
