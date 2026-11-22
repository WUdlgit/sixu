export interface TextAnchor {
  quote: string
  start_offset: number
  end_offset: number
  prefix: string
  suffix: string
}

export function captureAnchor(text: string, start: number, end: number): TextAnchor {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end > text.length ||
      start >= end || !text.slice(start, end).trim()) throw new Error('请选择素材正文。')
  return { quote: text.slice(start, end), start_offset: start, end_offset: end,
    prefix: text.slice(Math.max(0, start - 48), start), suffix: text.slice(end, end + 48) }
}

// DOM Range and JS string offsets both count UTF-16 code units.
export function locateAnchor(text: string, anchor: TextAnchor): number | null {
  const { quote, prefix, suffix } = anchor
  if (!quote) return null
  const first = text.indexOf(quote)
  if (first < 0) return null
  if (text.indexOf(quote, first + 1) < 0) return first

  // Repeated quotes require a unique match to the saved context, even at the old offset.
  let match: number | null = null
  for (let pos = first; pos >= 0; pos = text.indexOf(quote, pos + 1)) {
    if (pos < prefix.length || !text.startsWith(prefix, pos - prefix.length) ||
        !text.startsWith(suffix, pos + quote.length)) continue
    if (match !== null) return null
    match = pos
  }
  return match
}
