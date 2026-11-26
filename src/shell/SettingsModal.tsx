/**
 * 设置弹窗（Eden 哑光分层与克制单点亮白主按钮）：
 * 配置 AI 接口地址、模型与密钥（后端永不回传明文），查看默认备份目录、最近备份列表与立即备份。
 */

import { WritingPreferences } from "./WritingPreferences";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import {
  loadAppearance,
  saveAppearance,
  subscribeAppearance,
  type AppearanceState,
} from "../styles/appearance";
import { useSlidingIndicator } from "../styles/motion";
import { formatFriendlyError } from "../writing/friendlyText";
import { ConfirmDialog } from "./ConfirmDialog";
import { CloseIcon } from "./Icons";

interface PublicAiSettings {
  base_url: string;
  model: string;
  api_key_set: boolean;
}

interface SettingsModalProps {
  open: boolean;
  initialFocus?: "memory" | "prompt" | null;
  onClose: () => void;
  onOpenMaintenance: () => void;
}

export function SettingsModal({
  open,
  initialFocus = null,
  onClose,
  onOpenMaintenance,
}: SettingsModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [apiKeySet, setApiKeySet] = useState(false);
  const [aiStatus, setAiStatus] = useState("");
  const [savingAi, setSavingAi] = useState(false);
  const [confirmClearKey, setConfirmClearKey] = useState(false);

  const [appearance, setAppearance] = useState<AppearanceState>(() => loadAppearance());
  const themeSegmentRef = useRef<HTMLDivElement>(null);
  const themeIndicator = useSlidingIndicator(themeSegmentRef, `${open}-${appearance.theme}`);

  useEffect(() => subscribeAppearance(setAppearance), []);

  function updateAppearance(patch: Partial<AppearanceState>) {
    const next: AppearanceState = { ...appearance, ...patch };
    setAppearance(next);
    saveAppearance(next);
  }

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
    try {
      const settings = await invoke<PublicAiSettings>("get_ai_settings");
      setBaseUrl(settings.base_url);
      setModel(settings.model);
      setApiKeySet(settings.api_key_set);
      setApiKeyDraft("");
    } catch (e) {
      setAiStatus(formatFriendlyError(e));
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
      setAiStatus(formatFriendlyError(e));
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
      setConfirmClearKey(false);
      setAiStatus("已清除本地保存的密钥");
    } catch (e) {
      setAiStatus(formatFriendlyError(e));
    } finally {
      setSavingAi(false);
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
        <button
          type="button"
          className="icon-btn"
          aria-label="关闭"
          title="关闭"
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </header>

      <div className="modal-body">
        <section className="modal-section" aria-label="外观与编辑设置">
          <div className="appearance-row">
            <h3 className="modal-section-title">外观模式</h3>
            <div
              ref={themeSegmentRef}
              className="sidebar-segment"
              data-indicator={themeIndicator.ready ? "ready" : undefined}
              role="tablist"
              aria-label="深浅色模式"
            >
              <span className="segment-indicator" style={themeIndicator.style} aria-hidden="true" />
              <button
                type="button"
                role="tab"
                className="sidebar-segment-btn"
                aria-selected={appearance.theme === "dark"}
                onClick={() => updateAppearance({ theme: "dark" })}
              >
                深色
              </button>
              <button
                type="button"
                role="tab"
                className="sidebar-segment-btn"
                aria-selected={appearance.theme === "light"}
                onClick={() => updateAppearance({ theme: "light" })}
              >
                浅色
              </button>
            </div>
          </div>
          <div className="appearance-row" style={{ marginTop: 12 }}>
            <div>
              <h3 className="modal-section-title">自动保存正文</h3>
              <p className="meta-muted" style={{ margin: "2px 0 0" }}>
                停笔 3 秒后静默保存到本地，不打断连续写作。
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={appearance.autosave}
              className="toggle-pill"
              data-checked={appearance.autosave}
              onClick={() => updateAppearance({ autosave: !appearance.autosave })}
            >
              <span className="toggle-pill-thumb" />
              <span>{appearance.autosave ? "已开启" : "已关闭"}</span>
            </button>
          </div>
        </section>

        {open && <WritingPreferences initialFocus={initialFocus} />}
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
                API 密钥（当前：{apiKeySet ? "已设置" : "未设置"}，留空保持原值）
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
              <button type="submit" className="btn-primary" disabled={savingAi}>
                保存 AI 设置
              </button>
              {apiKeySet && (
                <button
                  type="button"
                  className="btn-ghost-danger btn-xs"
                  disabled={savingAi}
                  onClick={() => setConfirmClearKey(true)}
                >
                  清除已存密钥
                </button>
              )}
            </div>
            {aiStatus && (
              <p className="meta-muted" role="status">
                {aiStatus}
              </p>
            )}
          </form>
        </section>

        <section className="modal-section" aria-label="数据与自动备份">
          <div className="writing-pane-bar">
            <h3 className="modal-section-title">本地自动备份</h3>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={onOpenMaintenance}
            >
              管理备份与恢复
            </button>
          </div>
          <p className="meta-muted">
            思序每 24 小时自动备份至系统文档目录下的「思序写作备份」，保留最近 7 份完好快照。
          </p>
        </section>
      </div>

      <ConfirmDialog
        open={confirmClearKey}
        title="清除已保存的 API 密钥？"
        description="清除后，除非系统环境变量中另行配置，否则 AI 讨论与改写将暂时无法连接。"
        confirmLabel="确认清除"
        busy={savingAi}
        onCancel={() => setConfirmClearKey(false)}
        onConfirm={() => void handleClearApiKey()}
      />
    </dialog>
  );
}
