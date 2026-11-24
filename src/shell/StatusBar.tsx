/**
 * 底部状态栏：显示当前文章路径、保存状态、AI 运行状态与最近一次备份时间。
 */

export type AiRunStatus = "idle" | "connecting" | "streaming";

interface StatusBarProps {
  articlePath: string;
  dirty: boolean;
  aiStatus: AiRunStatus;
  latestBackup: string | null;
  paneCount: number;
}

export function StatusBar({
  articlePath,
  dirty,
  aiStatus,
  latestBackup,
  paneCount,
}: StatusBarProps) {
  const saveState = !articlePath ? "empty" : dirty ? "dirty" : "saved";
  const saveText = !articlePath ? "未打开文稿" : dirty ? "未保存" : "已保存";
  const aiText =
    aiStatus === "connecting" ? "AI 连接中" : aiStatus === "streaming" ? "AI 生成中" : "AI 空闲";

  return (
    <footer className="status-bar" aria-label="状态栏">
      <div className="status-group">
        <span className="status-item" title={articlePath || "未打开文稿"}>
          <span className="status-dot" data-state={saveState} />
          <span>{articlePath || "未打开文稿"}</span>
        </span>
        {articlePath && (
          <>
            <span className="status-sep" aria-hidden="true">
              ·
            </span>
            <span className="status-item">{saveText}</span>
          </>
        )}
      </div>

      <div className="status-group">
        <span className="status-item">
          <span
            className="status-dot"
            data-state={aiStatus === "idle" ? "empty" : "running"}
          />
          <span>{aiText}</span>
        </span>
        <span className="status-sep" aria-hidden="true">
          |
        </span>
        <span className="status-item" title={latestBackup ? `最近备份：${latestBackup}` : "尚无已校验备份"}>
          {latestBackup ? `最近备份 ${latestBackup}` : "暂无备份"}
        </span>
        {paneCount > 1 && (
          <>
            <span className="status-sep" aria-hidden="true">
              |
            </span>
            <span className="status-item">Alt+1~{paneCount} 切窗格</span>
          </>
        )}
      </div>
    </footer>
  );
}
