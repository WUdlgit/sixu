/** Copy rendered cell text as a Markdown table, escaping structure inside cells. */
export function markdownTableFromRows(rows: readonly (readonly string[])[]): string {
  const width = Math.max(0, ...rows.map(row => row.length))
  if (!width) return ''
  const line = (row: readonly string[]) => `| ${Array.from({ length: width }, (_, index) => (
    (row[index] ?? '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
  )).join(' | ')} |`
  return [line(rows[0]), line(Array.from({ length: width }, () => '---')), ...rows.slice(1).map(line)].join('\n')
}
