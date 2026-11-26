/**
 * 素材内容身份解析辅助：
 * 为素材窗格、全局素材库与讨论附件胶囊提供统一的类型判断与“人能记住的第一眼标题”，
 * 避免“素材 #8”等系统编号抢占首要视觉位置。
 */

export type SourceVisualKind = "web" | "doc" | "chat" | "quote";

export function inferSourceKind(origin: string | null | undefined): SourceVisualKind {
  const raw = (origin ?? "").trim();
  if (!raw) return "quote";
  if (/^https?:\/\//i.test(raw)) return "web";
  if (raw.includes("讨论 #") || raw.includes("回答 #")) return "chat";
  if (/\.(pdf|md|markdown|txt|docx?|rtf)$/i.test(raw) || /[\\/]/.test(raw)) return "doc";
  return "quote";
}

export function sourceKindLabel(kind: SourceVisualKind): string {
  switch (kind) {
    case "web":
      return "网页";
    case "doc":
      return "文档";
    case "chat":
      return "讨论";
    case "quote":
      return "摘录";
  }
}

export function firstLineSnippet(content: string, maxLen = 36): string {
  const firstLine = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0);
  if (!firstLine) return "";
  return firstLine.length > maxLen ? `${firstLine.slice(0, maxLen)}…` : firstLine;
}

export function formatOriginLabel(origin: string | null | undefined): string {
  const raw = (origin ?? "").trim();
  if (!raw) return "";
  if (/^https?:\/\//i.test(raw)) {
    try {
      const url = new URL(raw);
      return url.hostname.replace(/^www\./i, "");
    } catch {
      return raw;
    }
  }
  const normalized = raw.replace(/\\/g, "/");
  if (normalized.includes("/")) {
    const parts = normalized.split("/").filter(Boolean);
    return parts[parts.length - 1] ?? raw;
  }
  return raw;
}

/** 界面展示文稿名称时去掉 .md / .markdown 后缀，保留子目录层级 */
export function formatArticleDisplayName(path: string): string {
  return path.replace(/\.(md|markdown)$/i, "");
}

/** 新建或重命名文稿时自动补全 .md 后缀（已有 .md / .markdown 则保持不变） */
export function ensureMarkdownPath(raw: string, originalPath?: string): string {
  const trimmed = raw.trim().replace(/\\/g, "/");
  if (!trimmed) return "";
  let candidate = trimmed;
  if (originalPath && !trimmed.includes("/")) {
    const normOrig = originalPath.replace(/\\/g, "/");
    const lastSlash = normOrig.lastIndexOf("/");
    if (lastSlash !== -1) {
      candidate = `${normOrig.slice(0, lastSlash + 1)}${trimmed}`;
    }
  }
  if (/\.(md|markdown)$/i.test(candidate)) {
    return candidate;
  }
  return `${candidate}.md`;
}

/**
 * 提炼第一眼标题：
 * - 若有明确非纯网址出处，优先展示出处/文件名；
 * - 若是网址或无出处，优先展示正文首句，让用户一眼认出内容本身；
 * - 实在为空时回退到“素材 #id”。
 */
export function formatSourceTitle(
  origin: string | null | undefined,
  content: string,
  id: number,
): string {
  const raw = (origin ?? "").trim();
  const snippet = firstLineSnippet(content, 36);

  if (raw && !/^https?:\/\//i.test(raw)) {
    return formatOriginLabel(raw);
  }
  if (snippet) {
    return snippet;
  }
  if (raw) {
    return formatOriginLabel(raw);
  }
  return `素材 #${id}`;
}
