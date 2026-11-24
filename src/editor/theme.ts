/**
 * CodeMirror 6 纯深色 Eden 主题与 Markdown 语法着色。
 * 复用全局 tokens.css 变量，不引入外部字体或额外 npm 依赖。
 */

import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";

export const edenEditorTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      backgroundColor: "transparent",
      color: "var(--text-primary)",
      fontSize: "15px",
      fontFamily: "var(--font-sans)",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-scroller": {
      overflow: "auto",
      fontFamily: "var(--font-sans)",
      lineHeight: "1.82",
    },
    ".cm-content": {
      maxWidth: "740px",
      minHeight: "100%",
      margin: "0 auto",
      padding: "28px 28px 140px",
      caretColor: "var(--text-primary)",
    },
    ".cm-line": {
      padding: "1px 0",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--text-primary)",
      borderLeftWidth: "1.5px",
    },
    ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, ::selection":
      {
        backgroundColor: "rgba(143, 163, 255, 0.24)",
      },
    ".cm-activeLine": {
      backgroundColor: "rgba(255, 255, 255, 0.025)",
    },
    ".cm-gutters": {
      backgroundColor: "transparent",
      borderRight: "1px solid var(--border-subtle)",
      color: "var(--text-muted)",
    },
    ".cm-placeholder": {
      color: "var(--text-muted)",
    },
  },
  { dark: true },
);

export const edenMarkdownHighlight = syntaxHighlighting(
  HighlightStyle.define([
    {
      tag: tags.heading1,
      color: "#fafafa",
      fontSize: "1.45em",
      fontWeight: "600",
      lineHeight: "1.4",
    },
    {
      tag: tags.heading2,
      color: "#f4f4f5",
      fontSize: "1.24em",
      fontWeight: "600",
      lineHeight: "1.45",
    },
    {
      tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6],
      color: "#e4e4e7",
      fontSize: "1.08em",
      fontWeight: "600",
    },
    {
      tag: tags.strong,
      color: "#fafafa",
      fontWeight: "600",
    },
    {
      tag: tags.emphasis,
      color: "#e4e4e7",
      fontStyle: "italic",
    },
    {
      tag: tags.strikethrough,
      color: "#71717a",
      textDecoration: "line-through",
    },
    {
      tag: [tags.processingInstruction, tags.meta, tags.punctuation],
      color: "#63636e",
    },
    {
      tag: tags.quote,
      color: "#a1a1aa",
    },
    {
      tag: [tags.link, tags.url],
      color: "#93b4ff",
      textDecoration: "underline",
      textUnderlineOffset: "3px",
    },
    {
      tag: tags.monospace,
      fontFamily: "var(--font-mono)",
      fontSize: "0.92em",
      color: "#d4d4d8",
      backgroundColor: "rgba(255, 255, 255, 0.05)",
      borderRadius: "4px",
      padding: "1px 4px",
    },
    {
      tag: tags.contentSeparator,
      color: "#52525b",
    },
    {
      tag: tags.list,
      color: "#a1a1aa",
    },
  ]),
);

export const edenEditorExtensions: Extension[] = [
  edenEditorTheme,
  edenMarkdownHighlight,
  EditorView.lineWrapping,
];
