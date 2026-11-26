/**
 * CodeMirror 6 纯深色 Eden 浮岛画布主题与 Markdown 语法着色。
 * 拉开标题与正文层级（对齐编辑出版感），复用全局 tokens.css 变量。
 */

import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView, placeholder } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { findHighlightField } from "./findHighlight";
import { markdownLivePreviewExtension } from "./livePreview";

export const edenEditorTheme = EditorView.theme(
  {
    "&": {
      height: "100%",
      backgroundColor: "transparent",
      color: "var(--text-primary)",
      fontSize: "16px",
      fontFamily: "var(--font-sans)",
    },
    "&.cm-focused": {
      outline: "none",
    },
    ".cm-scroller": {
      overflow: "auto",
      fontFamily: "var(--font-sans)",
      lineHeight: "var(--editor-line-height, 1.9)",
    },
    ".cm-content": {
      maxWidth: "var(--editor-max-width, 700px)",
      minHeight: "100%",
      margin: "0 auto",
      padding: "var(--editor-pad-top, 16px) var(--editor-pad-x, 40px) 180px",
      caretColor: "var(--text-primary)",
      transition: "max-width var(--duration-gentle) var(--ease-apple)",
    },
    ".cm-line": {
      padding: "2px 0",
    },
    ".cm-cursor, .cm-dropCursor": {
      borderLeftColor: "var(--text-primary)",
      borderLeftWidth: "1.5px",
    },
    ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, ::selection":
      {
        backgroundColor: "var(--editor-selection-bg)",
      },
    ".cm-activeLine": {
      backgroundColor: "var(--editor-active-line)",
    },
    ".cm-md-quote-line": {
      borderLeft: "2px solid var(--border-default)",
      paddingLeft: "12px",
      color: "var(--md-quote)",
    },
    ".cm-gutters": {
      backgroundColor: "transparent",
      borderRight: "1px solid var(--border-hairline)",
      color: "var(--text-muted)",
    },
    ".cm-placeholder": {
      color: "var(--text-muted)",
    },
    ".cm-find-match": {
      backgroundColor: "var(--mark-bg)",
      borderRadius: "3px",
      boxShadow: "inset 0 0 0 1px rgba(251, 191, 36, 0.28)",
      transition: "background-color var(--duration-fast) var(--ease-swift), box-shadow var(--duration-fast) var(--ease-swift)",
    },
    ".cm-find-match-active": {
      backgroundColor: "rgba(251, 191, 36, 0.44)",
      boxShadow: "inset 0 0 0 1.5px var(--status-dirty)",
      borderRadius: "3px",
    },
  },
  { dark: true },
);

export const edenMarkdownHighlight = syntaxHighlighting(
  HighlightStyle.define([
    {
      tag: tags.heading1,
      color: "var(--md-h1)",
      fontSize: "1.95em",
      fontWeight: "600",
      lineHeight: "1.32",
      letterSpacing: "-0.02em",
    },
    {
      tag: tags.heading2,
      color: "var(--md-h2)",
      fontSize: "1.42em",
      fontWeight: "600",
      lineHeight: "1.4",
      letterSpacing: "-0.015em",
    },
    {
      tag: [tags.heading3, tags.heading4, tags.heading5, tags.heading6],
      color: "var(--md-h3)",
      fontSize: "1.14em",
      fontWeight: "600",
    },
    {
      tag: tags.strong,
      color: "var(--md-strong)",
      fontWeight: "600",
    },
    {
      tag: tags.emphasis,
      color: "var(--md-emphasis)",
      fontStyle: "italic",
    },
    {
      tag: tags.strikethrough,
      color: "var(--text-muted)",
      textDecoration: "line-through",
    },
    {
      tag: [tags.processingInstruction, tags.meta, tags.punctuation],
      color: "var(--md-syntax)",
    },
    {
      tag: tags.quote,
      color: "var(--md-quote)",
    },
    {
      tag: [tags.link, tags.url],
      color: "var(--md-link)",
      textDecoration: "underline",
      textUnderlineOffset: "3px",
    },
    {
      tag: tags.monospace,
      fontFamily: "var(--font-mono)",
      fontSize: "0.9em",
      color: "var(--md-code-text)",
      backgroundColor: "var(--md-code-bg)",
      borderRadius: "5px",
      padding: "1px 5px",
    },
    {
      tag: tags.contentSeparator,
      color: "var(--border-default)",
    },
    {
      tag: tags.list,
      color: "var(--text-muted)",
    },
  ]),
);

export const edenEditorExtensions: Extension[] = [
  edenEditorTheme,
  edenMarkdownHighlight,
  markdownLivePreviewExtension,
  findHighlightField,
  placeholder("输入 / 唤出快捷命令，或直接开始写作…"),
  EditorView.lineWrapping,
];
