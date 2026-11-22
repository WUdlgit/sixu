export interface ComparisonSource {
  title: string
  content: string
  url: string | null
}

export function sourceComparisonDraft(sources: ComparisonSource[]): string {
  if (sources.length < 2 || sources.length > 4) throw new Error('Choose two to four sources')
  const limit = Math.floor(12000 / sources.length)
  const passages = sources.map((source, index) => {
    const content = source.content.trim()
    if (!content) throw new Error('Source text unavailable')
    return [
      `【资料 ${index + 1}】${source.title}`,
      source.url,
      content.slice(0, limit),
      content.length > limit ? `（节选前 ${limit} 字）` : '',
    ].filter(Boolean).join('\n')
  })
  return ['对照以下资料，分别列出共同观点、分歧和各自的依据。每项标明资料编号；资料不足时指出缺口。最后问我想沿哪个方向写。', ...passages].join('\n\n')
}
