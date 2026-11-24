/**
 * 导入与恢复向导弹窗（阶段 7e）：
 * 1. 导入旧版 .ngbackup → 实时进度 → 对账报告摘要（成功、仅保全、待核对）→ 通过对账时提示重启生效，
 *    存在待核对项（退出码 2 情形）时清晰展示待核对清单且禁止设为活动工作区。
 * 2. 备份恢复到空目录 → 实时进度 → 展示所用快照并提示重启生效。
 */

import { Channel, invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import type { BackupCandidate } from "../layout/storage";

interface ImportReport {
  format: number;
  verified: boolean;
  issues: string[];
  mapped: Record<string, number>;
  archived_tables: Record<string, number>;
  archived_fields: Record<string, string[]>;
  files: Record<string, string>;
  preserved: Record<string, string>;
  assets: Record<string, string>;
}

interface ImportedResult {
  workspace: string;
  report: ImportReport;
  restart_required: boolean;
}

interface RestoredResult {
  workspace: string;
  snapshot: string;
  restart_required: boolean;
}

interface MaintenanceModalProps {
  open: boolean;
  onClose: () => void;
  onBackupUpdated: () => void;
}

const STAGE_LABELS: Record<string, string> = {
  started: "已启动后台任务…",
  importing: "正在解包旧版数据并执行双向对账…",
  checking_snapshots: "正在校验备份快照…",
  creating_snapshot: "正在创建并校验新快照…",
  restoring: "正在恢复并校验目标工作区…",
  activating: "对账通过，正在写入活动工作区指针…",
  finished: "操作完成",
  failed: "操作失败",
};

export function MaintenanceModal({ open, onClose, onBackupUpdated }: MaintenanceModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<"import" | "restore">("import");

  const [sourcePath, setSourcePath] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importStage, setImportStage] = useState("");
  const [importError, setImportError] = useState("");
  const [importResult, setImportResult] = useState<ImportedResult | null>(null);

  const [restoreTarget, setRestoreTarget] = useState("");
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreStage, setRestoreStage] = useState("");
  const [restoreError, setRestoreError] = useState("");
  const [restoreResult, setRestoreResult] = useState<RestoredResult | null>(null);
  const [backups, setBackups] = useState<BackupCandidate[]>([]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      void loadBackups();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  async function loadBackups() {
    try {
      const progress = new Channel<string>();
      progress.onmessage = () => {};
      const list = await invoke<BackupCandidate[]>("list_backups", { progress });
      setBackups(list);
    } catch {
      setBackups([]);
    }
  }

  async function handleImport(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = sourcePath.trim();
    if (!trimmed) return;
    setImportBusy(true);
    setImportError("");
    setImportResult(null);
    setImportStage("正在准备导入…");
    try {
      const progress = new Channel<string>();
      progress.onmessage = (stage) => {
        if (stage !== "finished" && stage !== "failed") {
          setImportStage(STAGE_LABELS[stage] ?? stage);
        }
      };
      const result = await invoke<ImportedResult>("import_legacy_backup", {
        source: trimmed,
        progress,
      });
      setImportResult(result);
      setImportStage("导入对账已完成");
    } catch (e) {
      setImportError(String(e));
    } finally {
      setImportBusy(false);
    }
  }

  async function handleBackupNow() {
    setRestoreBusy(true);
    setRestoreError("");
    setRestoreStage("正在创建备份快照…");
    try {
      const progress = new Channel<string>();
      progress.onmessage = (stage) => {
        if (stage !== "finished" && stage !== "failed") {
          setRestoreStage(STAGE_LABELS[stage] ?? stage);
        }
      };
      const created = await invoke<string>("create_backup_now", { progress });
      setRestoreStage(`已创建备份：${created}`);
      await loadBackups();
      onBackupUpdated();
    } catch (e) {
      setRestoreError(String(e));
    } finally {
      setRestoreBusy(false);
    }
  }

  async function handleRestore(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = restoreTarget.trim();
    if (!trimmed) return;
    setRestoreBusy(true);
    setRestoreError("");
    setRestoreResult(null);
    setRestoreStage("正在准备恢复…");
    try {
      const progress = new Channel<string>();
      progress.onmessage = (stage) => {
        if (stage !== "finished" && stage !== "failed") {
          setRestoreStage(STAGE_LABELS[stage] ?? stage);
        }
      };
      const result = await invoke<RestoredResult>("restore_backup", {
        target: trimmed,
        progress,
      });
      setRestoreResult(result);
      setRestoreStage("恢复已完成");
    } catch (e) {
      setRestoreError(String(e));
    } finally {
      setRestoreBusy(false);
    }
  }

  function requestCloseForRestart() {
    onClose();
    void getCurrentWindow().close();
  }

  const mappedEntries = importResult
    ? Object.entries(importResult.report.mapped).filter(([, count]) => count > 0)
    : [];
  const archivedEntries = importResult ? Object.entries(importResult.report.archived_tables) : [];
  const fileCount = importResult ? Object.keys(importResult.report.files).length : 0;
  const preservedCount = importResult ? Object.keys(importResult.report.preserved).length : 0;

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog modal-wide"
      aria-labelledby="maintenance-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="modal-header">
        <div className="drawer-tabs" role="tablist" aria-label="导入与恢复向导">
          <button
            type="button"
            role="tab"
            className="drawer-tab"
            aria-selected={tab === "import"}
            onClick={() => setTab("import")}
          >
            导入旧版备份
          </button>
          <button
            type="button"
            role="tab"
            className="drawer-tab"
            aria-selected={tab === "restore"}
            onClick={() => setTab("restore")}
          >
            备份与恢复
          </button>
        </div>
        <h2 id="maintenance-modal-title" className="sr-only">
          导入与恢复向导
        </h2>
        <button type="button" className="toolbar-btn" onClick={onClose}>
          关闭
        </button>
      </header>

      <div className="modal-body">
        {tab === "import" && (
          <section className="modal-section" aria-label="旧版备份导入向导">
            <p className="meta-muted">
              输入旧版 `.ngbackup` 文件路径（或已停止写入的旧目录副本）。导入产物会生成在独立目录并执行逐字节与关系对账；不会修改原始文件。
            </p>
            <form className="writing-form" onSubmit={(e) => void handleImport(e)}>
              <label className="form-field">
                <span>旧版备份路径（.ngbackup）</span>
                <input
                  className="inline-input"
                  aria-label="旧版备份路径"
                  value={sourcePath}
                  onChange={(e) => setSourcePath(e.target.value)}
                  placeholder="例如：D:\backups\sample.ngbackup"
                />
              </label>
              <div className="drawer-create-actions">
                <button
                  type="submit"
                  className="toolbar-btn toolbar-btn-primary"
                  disabled={importBusy || !sourcePath.trim()}
                >
                  {importBusy ? "导入中…" : "开始导入"}
                </button>
              </div>
            </form>

            {importStage && (
              <p className="meta-muted" role="status">
                {importStage}
              </p>
            )}
            {importError && (
              <p className="editor-status-banner" role="alert">
                {importError}
              </p>
            )}

            {importResult && (
              <div className="eden-card import-report-card" aria-label="导入对账报告">
                <div className="idea-card-top">
                  <span className="modal-section-title">对账报告摘要</span>
                  <span
                    className={
                      importResult.report.verified ? "status-tag-ok" : "status-tag-danger"
                    }
                  >
                    {importResult.report.verified ? "对账通过" : "存在待核对项（未激活）"}
                  </span>
                </div>

                <p className="meta-muted">产物目录：{importResult.workspace}</p>

                {importResult.report.issues.length > 0 && (
                  <div className="report-issues" aria-label="待核对项清单">
                    <h4>待核对项（{importResult.report.issues.length}）</h4>
                    <ul>
                      {importResult.report.issues.map((issue, idx) => (
                        <li key={idx}>{issue}</li>
                      ))}
                    </ul>
                    <p className="meta-muted">
                      该产物已完整保全供人工核查，但因存在待核对项，不能设为活动工作区。
                    </p>
                  </div>
                )}

                <div className="report-grid">
                  <div className="report-box">
                    <h4>成功映射</h4>
                    <p className="meta-muted">正文文件：{fileCount} 篇</p>
                    {mappedEntries.map(([k, v]) => (
                      <p key={k} className="meta-muted">
                        {k}：{v}
                      </p>
                    ))}
                  </div>

                  <div className="report-box">
                    <h4>仅保全</h4>
                    <p className="meta-muted">原始保全文件：{preservedCount}</p>
                    {archivedEntries.length === 0 ? (
                      <p className="meta-muted">无额外未知表</p>
                    ) : (
                      archivedEntries.map(([k, v]) => (
                        <p key={k} className="meta-muted">
                          表 {k}：{v} 行
                        </p>
                      ))
                    )}
                  </div>
                </div>

                {importResult.report.verified && importResult.restart_required && (
                  <div className="report-activate-bar">
                    <p className="meta-muted">
                      已自动设为下次启动的活动工作区，关闭并重新打开思序写作即可生效。
                    </p>
                    <button
                      type="button"
                      className="toolbar-btn toolbar-btn-primary"
                      onClick={requestCloseForRestart}
                    >
                      立即关闭以重启
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {tab === "restore" && (
          <section className="modal-section" aria-label="备份恢复向导">
            <div className="writing-pane-bar">
              <span className="meta-muted">
                当前工作区可用快照：{backups.filter((b) => b.error === null).length} 份
              </span>
              <button
                type="button"
                className="toolbar-btn"
                disabled={restoreBusy}
                onClick={() => void handleBackupNow()}
              >
                立即备份
              </button>
            </div>

            <form className="writing-form" onSubmit={(e) => void handleRestore(e)}>
              <label className="form-field">
                <span>恢复目标目录（必须为空目录或尚不存在，且父目录须存在）</span>
                <input
                  className="inline-input"
                  aria-label="恢复目标目录"
                  value={restoreTarget}
                  onChange={(e) => setRestoreTarget(e.target.value)}
                  placeholder="例如：D:\sixu-restored\workspace-01"
                />
              </label>
              <div className="drawer-create-actions">
                <button
                  type="submit"
                  className="toolbar-btn toolbar-btn-primary"
                  disabled={restoreBusy || !restoreTarget.trim()}
                >
                  {restoreBusy ? "恢复中…" : "恢复最新可用快照"}
                </button>
              </div>
            </form>

            {restoreStage && (
              <p className="meta-muted" role="status">
                {restoreStage}
              </p>
            )}
            {restoreError && (
              <p className="editor-status-banner" role="alert">
                {restoreError}
              </p>
            )}

            {restoreResult && (
              <div className="eden-card import-report-card" aria-label="恢复结果">
                <div className="idea-card-top">
                  <span className="modal-section-title">恢复完成并已通过对账</span>
                  <span className="status-tag-ok">待重启生效</span>
                </div>
                <p className="meta-muted">使用快照：{restoreResult.snapshot}</p>
                <p className="meta-muted">目标工作区：{restoreResult.workspace}</p>
                <div className="report-activate-bar">
                  <p className="meta-muted">
                    已将恢复目录设为活动工作区，重启思序写作后自动加载。
                  </p>
                  <button
                    type="button"
                    className="toolbar-btn toolbar-btn-primary"
                    onClick={requestCloseForRestart}
                  >
                    立即关闭以重启
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </dialog>
  );
}
