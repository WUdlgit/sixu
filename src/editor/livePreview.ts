/**
 * CodeMirror 6 智能隐藏 Markdown 源码符号（Live Preview 视觉层）：
 * - 仅通过 Decoration.replace({}) 在渲染层隐藏非活动行的语法标记（#、**、*、~~、`、>）；
 * - 光标进入或选区触及某行时，立即露出该行完整源码符号，绝不干扰中文 IME、选区偏移与撤销栈；
 * - 仅遍历当前视口 visibleRanges，且跳过 FencedCode 围栏，万字长文保持零卡顿。
 */

import { syntaxTree } from "@codemirror/language";
import { RangeSetBuilder, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

const hideMark = Decoration.replace({});
const quoteLineDeco = Decoration.line({ class: "cm-md-quote-line" });

function collectActiveLineNumbers(view: EditorView): Set<number> {
  const active = new Set<number>();
  const doc = view.state.doc;
  for (const range of view.state.selection.ranges) {
    const startLine = doc.lineAt(range.from).number;
    const endLine = doc.lineAt(range.to).number;
    for (let n = startLine; n <= endLine; n++) {
      active.add(n);
    }
  }
  return active;
}

function buildLivePreviewDecorations(view: EditorView): DecorationSet {
  const pane = view.dom.closest(".editor-pane");
  if (pane?.getAttribute("data-source-mode") === "true") {
    return Decoration.none;
  }

  const activeLines = collectActiveLineNumbers(view);
  const doc = view.state.doc;
  const tree = syntaxTree(view.state);

  const pending: Array<{ from: number; to: number; deco: Decoration }> = [];
  const quotedLines = new Set<number>();

  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter(node) {
        if (node.name === "FencedCode" || node.name === "CodeBlock") {
          return false;
        }

        const line = doc.lineAt(node.from);
        const isActiveLine = activeLines.has(line.number);

        if (node.name === "QuoteMark") {
          if (!quotedLines.has(line.number)) {
            quotedLines.add(line.number);
            pending.push({ from: line.from, to: line.from, deco: quoteLineDeco });
          }
          if (!isActiveLine) {
            const after = doc.sliceString(node.to, Math.min(doc.length, node.to + 1));
            const end = after === " " ? node.to + 1 : node.to;
            pending.push({ from: node.from, to: end, deco: hideMark });
          }
          return;
        }

        if (isActiveLine) return;

        if (node.name === "HeaderMark") {
          const after = doc.sliceString(node.to, Math.min(doc.length, node.to + 1));
          const end = after === " " ? node.to + 1 : node.to;
          pending.push({ from: node.from, to: end, deco: hideMark });
          return;
        }

        if (
          node.name === "EmphasisMark" ||
          node.name === "StrikethroughMark" ||
          node.name === "CodeMark"
        ) {
          // 跳过代码块围栏标记（3 个及以上反引号）
          if (node.name === "CodeMark" && node.to - node.from >= 3) return;
          pending.push({ from: node.from, to: node.to, deco: hideMark });
        }
      },
    });
  }

  pending.sort((a, b) => a.from - b.from || a.to - b.to);

  const builder = new RangeSetBuilder<Decoration>();
  let lastEnd = -1;
  for (const item of pending) {
    if (item.from === item.to) {
      // 行装饰（point decoration）不与行内区间冲突，按位置递增添加
      builder.add(item.from, item.to, item.deco);
    } else if (item.from >= lastEnd) {
      builder.add(item.from, item.to, item.deco);
      lastEnd = item.to;
    }
  }
  return builder.finish();
}

export const markdownLivePreviewExtension: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;

    constructor(view: EditorView) {
      this.decorations = buildLivePreviewDecorations(view);
    }

    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.focusChanged ||
        update.transactions.length > 0
      ) {
        this.decorations = buildLivePreviewDecorations(update.view);
      }
    }
  },
  {
    decorations: (v) => v.decorations,
  },
);
