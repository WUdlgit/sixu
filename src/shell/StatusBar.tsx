/**
 * 悬浮状态微胶囊（对标 Eden 浮岛右下角极简 `0w · 1c` 微胶囊）：
 * 安静显示当前字数与字符数，以及 AI 运行中瞬时状态；备份时间收进 tooltip。
 */

export type AiRunStatus = "idle" | "connecting" | "streaming";

interface StatusBarProps {
  articlePath: string;
  words: number;
  characters: number;
  dirty: boolean;
  aiStatus: AiRunStatus;
  latestBackup: string | null;
  paneCount: number;
}

export function StatusBar({
  articlePath,
  words,
  characters,
  dirty,
  aiStatus,
  latestBackup,
}: StatusBarProps) {
  const aiText =
    aiStatus === "connecting" ? "AI 连接中" : aiStatus === "streaming" ? "AI 生成中" : "";

  if (!articlePath && !aiText) {
    return null;
  }

  const tooltip = [
    articlePath || null,
    dirty ? "有未保存更改" : articlePath ? "已保存" : null,
    latestBackup ? `最近备份：${latestBackup}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <footer className="floating-status-pill" aria-label="状态栏" title={tooltip}>
      {articlePath && (
        <span className="status-item">
          {words} 字 · {characters} 字符
        </span>
      )}

      {aiText && (
        <span className="status-item">
          <span className="status-dot" data-state="running" />
          <span>{aiText}</span>
        </span>
      )}
    </footer>
  );
}
