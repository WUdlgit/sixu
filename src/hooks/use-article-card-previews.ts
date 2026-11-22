'use client'

import { useEffect, useState } from 'react'
import useSettingStore from '@/stores/setting'
import { getArticleLibraryRoot, readArticleCard, readArticleMetadata } from '@/lib/sixu/article-library-files'

export type ArticleCardPreview = { excerpt?: string; modifiedAt?: string; unavailable?: boolean }

/** Read bounded prefixes, four at a time. Late results never cross workspaces. */
function useArticleReads(paths: string[], read: (root: string, path: string) => Promise<ArticleCardPreview>) {
  const workspace = useSettingStore(state => state.workspacePath)
  const key = JSON.stringify(paths)
  const owner = JSON.stringify([workspace, key])
  const [snapshot, setSnapshot] = useState<{ owner: string; previews: Record<string, ArticleCardPreview> }>({ owner: '', previews: {} })
  useEffect(() => {
    let active = true
    void getArticleLibraryRoot().then(async root => {
      const queue: string[] = JSON.parse(key)
      const results: Record<string, ArticleCardPreview> = {}
      let next = 0
      await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
        while (active && next < queue.length) {
          const path = queue[next++]
          try { results[path] = await read(root, path) }
          catch { results[path] = { unavailable: true } }
        }
      }))
      if (active) setSnapshot({ owner, previews: results })
    }).catch(() => {
      if (active) setSnapshot({ owner, previews: Object.fromEntries((JSON.parse(key) as string[]).map(path => [path, { unavailable: true }])) })
    })
    return () => { active = false }
  }, [key, owner, read])
  return snapshot.owner === owner ? snapshot.previews : {}
}

export function useArticleCardPreviews(paths: string[]) { return useArticleReads(paths, readArticleCard) }
export function useArticleCardMetadata(paths: string[]) { return useArticleReads(paths, readArticleMetadata) }
