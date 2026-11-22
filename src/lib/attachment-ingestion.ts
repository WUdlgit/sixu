/** Read a batch once per source identity; a failed item never discards its neighbours. */
export async function prepareAttachmentBatch<T>(
  paths: string[],
  prepare: (path: string) => Promise<T>,
  existingPaths: string[] = [],
  caseInsensitive = false,
) {
  const seen = new Set(existingPaths.map(path => attachmentPathKey(path, caseInsensitive)))
  const uniquePaths = paths.filter(path => {
    const key = attachmentPathKey(path, caseInsensitive)
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  })
  const results = await Promise.allSettled(uniquePaths.map(prepare))
  return {
    attachments: results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []),
    failedPaths: uniquePaths.filter((_, index) => results[index].status === 'rejected'),
  }
}

export function attachmentPathKey(path: string, caseInsensitive = false) {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '')
  return caseInsensitive ? normalized.toLowerCase() : normalized
}
