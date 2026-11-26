/**
 * CodeMirror 6 文内查找与替换内核（零新增依赖）：
 * - 基于全文文本计算所有 UTF-16 匹配区间，不受虚拟滚动限制；
 * - 支持区分大小写、全词匹配、正则表达式（含捕获组替换与零宽死循环保护）；
 * - 通过 StateEffect + StateField 维护正文内所有命中项与当前命中项高亮装饰。
 */

import { StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";

export interface FindOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export interface FindMatch {
  from: number;
  to: number;
}

export interface FindComputeResult {
  matches: FindMatch[];
  error: string | null;
  truncated: boolean;
}

const MAX_MATCHES = 5000;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildSearchRegExp(
  query: string,
  options: FindOptions,
  global: boolean,
): RegExp {
  const source = options.regex ? query : escapeRegExp(query);
  const pattern = options.wholeWord
    ? `(?<![\\p{L}\\p{N}_])(?:${source})(?![\\p{L}\\p{N}_])`
    : source;
  let flags = "u";
  if (global) flags += "g";
  if (!options.caseSensitive) flags += "i";
  return new RegExp(pattern, flags);
}

export function computeFindMatches(
  docText: string,
  query: string,
  options: FindOptions,
): FindComputeResult {
  if (!query) {
    return { matches: [], error: null, truncated: false };
  }

  let re: RegExp;
  try {
    re = buildSearchRegExp(query, options, true);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "正则表达式语法有误";
    return { matches: [], error: msg, truncated: false };
  }

  const matches: FindMatch[] = [];
  let truncated = false;
  let m: RegExpExecArray | null;
  while ((m = re.exec(docText)) !== null) {
    const from = m.index;
    const to = from + m[0].length;
    if (to > from) {
      matches.push({ from, to });
      if (matches.length >= MAX_MATCHES) {
        truncated = true;
        break;
      }
    } else {
      // 防止零宽正则（如 ^、$、(?=x)）陷入死循环
      re.lastIndex = from + 1;
      if (re.lastIndex > docText.length) break;
    }
  }

  return { matches, error: null, truncated };
}

export function computeReplacementText(
  matchedText: string,
  replacement: string,
  query: string,
  options: FindOptions,
): string {
  if (!options.regex) {
    return replacement;
  }
  try {
    const single = buildSearchRegExp(query, options, false);
    return matchedText.replace(single, replacement);
  } catch {
    return replacement;
  }
}

export interface FindHighlightPayload {
  matches: FindMatch[];
  activeIndex: number;
}

export const setFindHighlights = StateEffect.define<FindHighlightPayload | null>();

const matchMark = Decoration.mark({ class: "cm-find-match" });
const activeMatchMark = Decoration.mark({ class: "cm-find-match cm-find-match-active" });

export const findHighlightField = StateField.define<DecorationSet>({
  create() {
    return Decoration.none;
  },
  update(decorations, tr) {
    let next = tr.docChanged ? decorations.map(tr.changes) : decorations;
    for (const effect of tr.effects) {
      if (effect.is(setFindHighlights)) {
        const payload = effect.value;
        if (!payload || payload.matches.length === 0) {
          next = Decoration.none;
        } else {
          const docLen = tr.state.doc.length;
          const ranges = [];
          for (let i = 0; i < payload.matches.length; i++) {
            const { from, to } = payload.matches[i];
            if (from >= 0 && to > from && to <= docLen) {
              ranges.push(
                (i === payload.activeIndex ? activeMatchMark : matchMark).range(from, to),
              );
            }
          }
          next = Decoration.set(ranges, true);
        }
      }
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});
