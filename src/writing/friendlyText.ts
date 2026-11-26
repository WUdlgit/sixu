/**
 * 面向创作者的友好文案与错误翻译工具：
 * 集中将后端底层错误码、HTTP 状态与数据库表名转换为自然中文与下一步指引，
 * 避免英文错误码与系统内部名词直接暴露给用户。
 */

const ACQUISITION_ERROR_MAP: Record<string, string> = {
  PUBLIC_URL_REQUIRED: "该链接属于内网或受限地址，无法直接抓取，请复制正文后粘贴。",
  CONVERTER_UNAVAILABLE: "当前环境缺少 PDF 解析组件，请复制文字后直接粘贴。",
  UNSUPPORTED_ENCODING: "文件编码暂不支持自动识别，请用编辑器另存为 UTF-8 后重试，或直接粘贴正文。",
  UNSUPPORTED_TYPE: "暂不支持自动提取该格式，请使用 Markdown、TXT、PDF 或网页链接。",
  TOO_LARGE: "内容体积过大，建议截取关键段落后直接粘贴。",
  TIMEOUT: "提取耗时过长已超时，请检查网络或直接复制正文粘贴。",
  NO_TEXT: "未能从中识别出有效文字，请确认文件内容或手动粘贴。",
  INVALID_URL: "链接格式不正确，请确认以 http:// 或 https:// 开头。",
  INVALID_PATH: "文件路径无效或不存在，请检查路径后重试。",
  READ_FAILED: "无法读取该本地文件，请确认文件未被占用且有访问权限。",
  FETCH_FAILED: "网页抓取失败，可能是网站限制了访问，请复制正文后粘贴。",
  EXTRACTION_FAILED: "内容解析失败，请直接复制所需文字粘贴到正文框。",
  TOO_MANY_REDIRECTS: "网页跳转次数过多，无法自动抓取，请复制正文后粘贴。",
};

const IMPORT_TABLE_LABELS: Record<string, string> = {
  articles: "文稿记录",
  sources: "素材",
  highlights: "摘录",
  ideas: "构思卡",
  chapters: "章节",
  chapter_items: "章节条目",
  discussions: "讨论",
  messages: "讨论消息",
  revisions: "历史修订",
  notes: "笔记",
  chats: "旧版对话",
  marks: "旧版摘录",
};

/** 判断错误是否属于 AI 未配置或鉴权失败，便于界面提供“前往设置”直达入口 */
export function isAiConfigError(raw: unknown): boolean {
  const text = String(raw ?? "");
  return (
    text.includes("SIXU_AI_MODEL") ||
    text.includes("模型地址无效") ||
    text.includes("模型地址应为") ||
    text.includes("HTTP 401") ||
    text.includes("HTTP 403")
  );
}

/** 将前后端抛出的原始错误转为创作者易懂的中文提示 */
export function formatFriendlyError(raw: unknown): string {
  const text = String(raw ?? "").trim();
  if (!text) return "操作未完成，请稍后重试。";

  for (const [code, friendly] of Object.entries(ACQUISITION_ERROR_MAP)) {
    if (text === code || text.includes(code)) {
      return friendly;
    }
  }

  if (text.includes("SIXU_AI_MODEL")) {
    return "尚未配置 AI 模型，请先前往「设置」填写模型名称与接口地址。";
  }
  if (text.includes("模型地址无效") || text.includes("模型地址应为")) {
    return "AI 接口地址格式不正确，请前往「设置」检查 Base URL。";
  }
  if (text.includes("HTTP 401")) {
    return "API 密钥无效或已过期，请前往「设置」重新填写。";
  }
  if (text.includes("HTTP 403")) {
    return "当前账号或密钥没有该模型的访问权限，请检查「设置」。";
  }
  if (text.includes("HTTP 404")) {
    return "接口地址或模型名称不存在，请前往「设置」核对。";
  }
  if (text.includes("HTTP 429")) {
    return "请求过于频繁或额度不足，请稍后再试。";
  }
  if (/HTTP 5\d\d/.test(text)) {
    return "AI 服务暂时不可用，请稍后再试。";
  }

  return text;
}

/** 将导入报告里的英文表名映射为易懂的中文名 */
export function formatImportTableLabel(tableKey: string): string {
  return IMPORT_TABLE_LABELS[tableKey] ?? tableKey;
}
