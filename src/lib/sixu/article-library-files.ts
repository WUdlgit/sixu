import { exists, open, stat, writeTextFile } from '@tauri-apps/plugin-fs'
import { join } from '@tauri-apps/api/path'
import useArticleStore from '@/stores/article'
import { getCurrentEditorWorkspaceRoot, prepareActiveEditorDeactivationDurably, workspaceRootsReferToSameLocation } from '@/lib/editor-deactivation'
import { articleExcerpt, articleFileName, articleRelativePath } from './article-library-model'

export { getCurrentEditorWorkspaceRoot as getArticleLibraryRoot }

export async function assertArticleLibraryRoot(expected: string) {
  if (!workspaceRootsReferToSameLocation(expected, await getCurrentEditorWorkspaceRoot())) throw new Error('工作区已切换，请在当前工作区重新操作。')
}

export async function createNamedArticle(title: string, folder: string, root: string): Promise<string> {
  const path = articleRelativePath(folder, articleFileName(title))
  await assertArticleLibraryRoot(root)
  if (!await prepareActiveEditorDeactivationDurably(useArticleStore.getState().activeFilePath)) throw new Error('当前文章尚未保存成功，请先处理保存提示。')
  await assertArticleLibraryRoot(root)
  const absolute = await join(root, path)
  if (await exists(absolute)) throw new Error('这个位置已有同名文件，请换一个标题。')
  await assertArticleLibraryRoot(root)
  // Exclusive creation is the final check: a concurrent creator cannot be overwritten.
  await writeTextFile(absolute, '', { createNew: true })
  return path
}

export async function readArticleCard(root: string, path: string): Promise<{ excerpt: string; modifiedAt?: string }> {
  const safePath = articleRelativePath(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '', path.split('/').pop() || '')
  await assertArticleLibraryRoot(root)
  const file = await open(await join(root, safePath), { read: true })
  try {
    const buffer = new Uint8Array(8192)
    let length = 0
    while (length < buffer.length) {
      const count = await file.read(buffer.subarray(length))
      if (!count) break
      length += count
    }
    const info = await file.stat()
    return { excerpt: articleExcerpt(new TextDecoder().decode(buffer.subarray(0, length))), modifiedAt: info.mtime?.toISOString() }
  } finally { await file.close() }
}

export async function readArticleMetadata(root: string, path: string): Promise<{ modifiedAt?: string }> {
  const safePath = articleRelativePath(path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '', path.split('/').pop() || '')
  await assertArticleLibraryRoot(root)
  const info = await stat(await join(root, safePath))
  return { modifiedAt: info.mtime?.toISOString() }
}
