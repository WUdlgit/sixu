/**
 * 素材阅读视图的 UTF-16 高亮切片与 DOM 选区偏移计算。
 * JS 字符串索引即 UTF-16 代码单元，与后端 Rust `encode_utf16()` 校验保持严格一致。
 */

export interface HighlightSpan {
  id: number;
  start_utf16: number;
  end_utf16: number;
  quote: string;
}

export interface TextSegment {
  start: number;
  end: number;
  text: string;
  highlightIds: number[];
}

/**
 * 将素材原文按高亮区间切分为有序、无重叠的渲染片段（支持重叠高亮与越界容错）。
 */
export function buildHighlightSegments(
  content: string,
  highlights: readonly HighlightSpan[],
): TextSegment[] {
  const len = content.length;
  if (len === 0) return [];

  const valid = highlights
    .map((h) => ({
      id: h.id,
      start: Math.max(0, Math.min(len, h.start_utf16)),
      end: Math.max(0, Math.min(len, h.end_utf16)),
    }))
    .filter((h) => h.end > h.start);

  if (valid.length === 0) {
    return [{ start: 0, end: len, text: content, highlightIds: [] }];
  }

  const boundarySet = new Set<number>([0, len]);
  for (const h of valid) {
    boundarySet.add(h.start);
    boundarySet.add(h.end);
  }
  const boundaries = Array.from(boundarySet).sort((a, b) => a - b);

  const segments: TextSegment[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    if (end <= start) continue;
    const highlightIds = valid
      .filter((h) => h.start <= start && h.end >= end)
      .map((h) => h.id);
    segments.push({
      start,
      end,
      text: content.slice(start, end),
      highlightIds,
    });
  }
  return segments;
}

/**
 * 计算浏览器当前选区在素材原文容器内的精确 UTF-16 偏移与引文。
 * 若选区为空或跨越容器外部则返回 null。
 */
export function measureSelectionUtf16(
  container: HTMLElement,
  content: string,
): { start: number; end: number; quote: string } | null {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    return null;
  }
  const range = selection.getRangeAt(0);
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) {
    return null;
  }

  const preStart = document.createRange();
  preStart.selectNodeContents(container);
  preStart.setEnd(range.startContainer, range.startOffset);
  const start = preStart.toString().length;

  const preEnd = document.createRange();
  preEnd.selectNodeContents(container);
  preEnd.setEnd(range.endContainer, range.endOffset);
  const end = preEnd.toString().length;

  if (end <= start || end > content.length) {
    return null;
  }
  const quote = content.slice(start, end);
  if (!quote.trim()) {
    return null;
  }
  return { start, end, quote };
}
