/**
 * 设置弹窗（阶段 7e）：
 * 配置 AI 接口地址、模型与密钥（后端永不回传明文），查看默认备份目录、最近备份列表与立即备份。
 */

import { Channel, invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { BackupCandidate } from "../layout/storage";

interface PublicAiSettings {
  base_url: string;
  model: string;
  api_key_set: boolean;
}

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onBackupUpdated: () => void;
}

export function SettingsModal({ open, onClose, onBackupUpdated }: SettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [apiKeySet, setApiKeySet] = useState(false);
  const [aiStatus, setAiStatus] = useState("");
  const [savingAi, setSavingAi] = useState(false);

  const [backups, setBackups] = useState<BackupCandidate[]>([]);
  const [backupStatus, setBackupStatus] = useState("");
  const [backupBusy, setBackupBusy] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) dialog.showModal();
      void loadAll();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  async function loadAll() {
    setAiStatus("");
    setBackupStatus("");
    try {
      const settings = await invoke<PublicAiSettings>("get_ai_settings");
      setBaseUrl(settings.base_url);
      setModel(settings.model);
      setApiKeySet(settings.api_key_set);
      setApiKeyDraft("");
    } catch (e) {
      setAiStatus(String(e));
    }
    await refreshBackups();
  }

  async function refreshBackups() {
    setBackupBusy(true);
    try {
      const progress = new Channel<string>();
      progress.onmessage = () => {};
      const list = await invoke<BackupCandidate[]>("list_backups", { progress });
      setBackups(list);
    } catch (e) {
      setBackupStatus(String(e));
    } finally {
      setBackupBusy(false);
    }
  }

  async function handleSaveAi(event: React.FormEvent) {
    event.preventDefault();
    setSavingAi(true);
    setAiStatus("正在保存设置…");
    try {
      const payload: { baseUrl: string; model: string; apiKey?: string } = {
        baseUrl,
        model,
      };
      if (apiKeyDraft.trim()) {
        payload.apiKey = apiKeyDraft.trim();
      }
      const next = await invoke<PublicAiSettings>("save_ai_settings", payload);
      setBaseUrl(next.base_url);
      setModel(next.model);
      setApiKeySet(next.api_key_set);
      setApiKeyDraft("");
      setAiStatus("AI 设置已保存");
    } catch (e) {
      setAiStatus(String(e));
    } finally {
      setSavingAi(false);
    }
  }

  async function handleClearApiKey() {
    setSavingAi(true);
    setAiStatus("正在清除已存密钥…");
    try {
      const next = await invoke<PublicAiSettings>("save_ai_settings", {
        baseUrl,
        model,
        apiKey: "",
      });
      setApiKeySet(next.api_key_set);
      setApiKeyDraft("");
      setAiStatus("已清除设置库中的密钥（若设置了环境变量仍会回退）");
    } catch (e) {
      setAiStatus(String(e));
    } finally {
      setSavingAi(false);
    }
  }

  async function handleBackupNow() {
    setBackupBusy(true);
    setBackupStatus("正在创建备份快照…");
    try {
      const progress = new Channel<string>();
      progress.onmessage = (stage) => {
        if (stage === "creating_snapshot") setBackupStatus("正在打包并校验快照…");
      };
      const created = await invoke<string>("create_backup_now", { progress });
      setBackupStatus(`已创建备份：${created}`);
      await refreshBackups();
      onBackupUpdated();
    } catch (e) {
      setBackupStatus(String(e));
    } finally {
      setBackupBusy(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="app-dialog modal-wide"
      aria-labelledby="settings-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header className="modal-header">
        <h2 id="settings-modal-title" className="app-dialog-title">
          设置
        </h2>
        <button type="button" className="toolbar-btn" onClick={onClose}>
          关闭
        </button>
      </header>

      <div className="modal-body">
        <section className="modal-section" aria-label="AI 接口设置">
          <h3 className="modal-section-title">AI 接口配置</h3>
          <form className="writing-form" onSubmit={(e) => void handleSaveAi(e)}>
            <label className="form-field">
              <span>接口地址（Base URL）</span>
              <input
                className="inline-input"
                aria-label="AI 接口地址"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="例如：https://api.openai.com/v1"
              />
            </label>
            <label className="form-field">
              <span>模型名称（Model）</span>
              <input
                className="inline-input"
                aria-label="AI 模型"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="例如：gpt-4o-mini / deepseek-chat"
              />
            </label>
            <label className="form-field">
              <span>
                API 密钥（当前状态：{apiKeySet ? "已设置" : "未设置"}，留空则保持原值）
              </span>
              <input
                type="password"
                className="inline-input"
                aria-label="AI 密钥"
                value={apiKeyDraft}
                onChange={(e) => setApiKeyDraft(e.target.value)}
                placeholder="输入新密钥以覆盖"
                autoComplete="off"
              />
            </label>
            <div className="drawer-create-actions">
              <button
                type="submit"
                className="toolbar-btn toolbar-btn-primary"
                disabled={savingAi}
              >
                保存 AI 设置
              </button>
              <button
                type="button"
                className="toolbar-btn toolbar-btn-danger"
                disabled={savingAi || !apiKeySet}
                onClick={() => void handleClearApiKey()}
              >
                清除库内密钥
              </button>
            </div>
            {aiStatus && (
              <p className="meta-muted" role="status">
                {aiStatus}
              </p>
            )}
          </form>
        </section>

        <section className="modal-section" aria-label="备份目录与最近快照">
          <div className="writing-pane-bar">
            <h3 className="modal-section-title">本地自动备份</h3>
            <button
              type="button"
              className="toolbar-btn toolbar-btn-primary"
              disabled={backupBusy}
              onClick={() => void handleBackupNow()}
            >
              立即备份
            </button>
          </div>
          <p className="meta-muted">
            默认目录：系统文档目录下的「思序写作备份」（每 24 小时自动检查，每个工作区保留最近 7 份完好快照）。
          </p>
          {backupStatus && (
            <p className="editor-status-banner" role="status">
              {backupStatus}
            </p>
          )}
          {backups.length === 0 ? (
            <p className="meta-muted">当前工作区暂无已发现的备份快照。</p>
          ) : (
            <ul className="backup-list" aria-label="最近备份列表">
              {backups.map((item) => (
                <li key={item.file} className="backup-row">
                  <span className="backup-file" title={item.file}>
                    {item.file}
                  </span>
                  <span
                    className={item.error ? "status-tag-danger" : "status-tag-ok"}
                  >
                    {item.error ? `校验失败：${item.error}` : "已校验"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </dialog>
  );
}
