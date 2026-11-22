import type { Mark } from '@/db/marks'

export function findSourcePassage(mark: Mark, keyword: string) {
  return findTextPassage(mark.content || mark.desc || mark.url || '', keyword)
}

export function findTextPassage(body: string, keyword: string) {
  const query = keyword.trim()
  return query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu').exec(body) : null
}
