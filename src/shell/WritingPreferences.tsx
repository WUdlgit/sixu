/**
 * 写作记忆与提示词模板（定制暗色折叠面板 + 分段切换 + Popover 选择器）：
 * 消除原生 <details>、<fieldset>、<select> 与复选框的“设置表单拼装感”。
 */

import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { useSlidingIndicator } from "../styles/motion";
import { ConfirmDialog } from "./ConfirmDialog";
import { ChevronRightIcon } from "./Icons";
import { PopoverMenu } from "./PopoverMenu";

export interface Template {
  id: number;
  name: string;
  body: string;
  scene: "chat" | "edit";
}
type Memory = { id: number; body: string; enabled: boolean };

const NEW_MEMORY_ENABLED_KEY = "sixu:new-memory-enabled:v1";

function loadDefaultNewMemoryEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(NEW_MEMORY_ENABLED_KEY);
    if (raw === "false") return false;
    if (raw === "true") return true;
  } catch {
    // 忽略受限环境读取失败
  }
  return true;
}

function saveDefaultNewMemoryEnabled(value: boolean): void {
  try {
    window.localStorage.setItem(NEW_MEMORY_ENABLED_KEY, value ? "true" : "false");
  } catch {
    // 忽略受限环境写入失败
  }
}

interface WritingPreferencesProps {
  initialFocus?: "memory" | "prompt" | null;
}

export function WritingPreferences({ initialFocus = null }: WritingPreferencesProps) {
  const [open, setOpen] = useState(Boolean(initialFocus));
  const [mode, setMode] = useState<"memory" | "prompt">(initialFocus ?? "memory");
  const [memories, setMemories] = useState<Memory[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [id, setId] = useState<number | null>(null);
  const [body, setBody] = useState("");
  const [name, setName] = useState("");
  const [scene, setScene] = useState<"chat" | "edit">("chat");
  const [enabled, setEnabled] = useState<boolean>(() => loadDefaultNewMemoryEnabled());
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const initializedRef = useRef(false);
  const modeSegmentRef = useRef<HTMLDivElement>(null);
  const modeIndicator = useSlidingIndicator(modeSegmentRef, `${open}-${mode}`);

  useEffect(() => {
    if (initialFocus) {
      setOpen(true);
      setMode(initialFocus);
    }
  }, [initialFocus]);

  async function load(autoSelectFirst = false) {
    const [m, t] = await Promise.all([
      invoke<Memory[]>("list_memories"),
      invoke<Template[]>("list_prompts"),
    ]);
    setMemories(m);
    setTemplates(t);
    if (autoSelectFirst && !initializedRef.current) {
      initializedRef.current = true;
      if ((initialFocus ?? mode) === "memory" && m.length > 0) {
        const first = m[0];
        setId(first.id);
        setBody(first.body);
        setEnabled(first.enabled);
      }
    }
  }

  useEffect(() => {
    void load(true).catch((e) => setStatus(String(e)));
  }, []);

  function select(key: number | null, nextMode: "memory" | "prompt" = mode) {
    setId(key);
    const list = nextMode === "memory" ? memories : templates;
    const row = list.find((r) => r.id === key);
    setBody(row?.body ?? "");
    setName(row && "name" in row ? row.name : "");
    setScene(row && "scene" in row ? row.scene : "chat");
    setEnabled(row && "enabled" in row ? row.enabled : loadDefaultNewMemoryEnabled());
  }

  async function toggleMemoryEnabled() {
    const next = !enabled;
    setEnabled(next);
    if (id === null) {
      saveDefaultNewMemoryEnabled(next);
      return;
    }
    const current = memories.find((m) => m.id === id);
    const bodyToSave = body.trim() ? body : (current?.body ?? "");
    if (!bodyToSave.trim()) return;
    setBusy(true);
    try {
      await invoke("save_memory", { id, body: bodyToSave, enabled: next });
      await load();
      setStatus(next ? "已启用该记忆" : "已停用该记忆");
      window.dispatchEvent(new Event("writing-preferences-changed"));
    } catch (e) {
      setEnabled(!next);
      setStatus(String(e));
    } finally {
      setBusy(false);
    }
  }

  async function change(remove: boolean) {
    setBusy(true);
    try {
      if (remove) {
        await invoke("delete_" + mode, { id });
      } else {
        await invoke(
          "save_" + mode,
          mode === "memory" ? { id, body, enabled } : { id, name, body, scene },
        );
      }
      await load();
      select(null);
      setStatus(remove ? "已删除" : "已保存");
      window.dispatchEvent(new Event("writing-preferences-changed"));
    } catch (e) {
      setStatus(String(e));
    } finally {
      setBusy(false);
    }
  }

  const currentList = mode === "memory" ? memories : templates;
  const currentRow = currentList.find((r) => r.id === id);
  const currentEntryLabel = currentRow
    ? "name" in currentRow
      ? currentRow.name
      : currentRow.body.slice(0, 32)
    : "新增条目";

  return (
    <section className="modal-section" aria-label="写作记忆与提示词模板">
      <button
        type="button"
        className="disclosure-trigger disclosure-trigger-section"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="disclosure-chevron" data-open={open} aria-hidden="true">
          <ChevronRightIcon size={13} />
        </span>
        <span className="modal-section-title">写作记忆与提示词模板</span>
        <span className="meta-muted">
          {memories.length} 条记忆 · {templates.length} 个模板
        </span>
      </button>

      <div
        className="collapsible-grid"
        data-open={open}
        aria-hidden={!open || undefined}
        {...(!open ? { inert: true } : {})}
      >
        <div className="collapsible-grid-inner">
        <div className="pref-panel" aria-busy={busy}>
          <div className="pref-controls-row">
            <div
              ref={modeSegmentRef}
              className="sidebar-segment"
              data-indicator={modeIndicator.ready ? "ready" : undefined}
              role="tablist"
              aria-label="偏好类型"
            >
              <span className="segment-indicator" style={modeIndicator.style} aria-hidden="true" />
              <button
                type="button"
                role="tab"
                className="sidebar-segment-btn"
                aria-selected={mode === "memory"}
                disabled={busy}
                onClick={() => {
                  setMode("memory");
                  select(null, "memory");
                }}
              >
                写作记忆
              </button>
              <button
                type="button"
                role="tab"
                className="sidebar-segment-btn"
                aria-selected={mode === "prompt"}
                disabled={busy}
                onClick={() => {
                  setMode("prompt");
                  select(null, "prompt");
                }}
              >
                提示词模板
              </button>
            </div>

            <PopoverMenu
              label={currentEntryLabel}
              ariaLabel="编辑条目"
              align="right"
              triggerClassName="btn-ghost btn-xs pref-select-trigger"
              disabled={busy}
              items={[
                { value: "", label: "+ 新增条目", selected: id === null },
                ...currentList.map((r) => ({
                  value: String(r.id),
                  label: "name" in r ? r.name : r.body.slice(0, 40),
                  meta:
                    "scene" in r
                      ? r.scene === "chat"
                        ? "讨论"
                        : "改写"
                      : r.enabled
                        ? "已启用"
                        : "停用",
                  selected: id === r.id,
                })),
              ]}
              onSelect={(val) => select(val ? Number(val) : null)}
            />
          </div>

          <div className="writing-form">
            {mode === "memory" ? (
              <div className="pref-inline-row">
                <span className="meta-label">讨论时自动带上这条记忆</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  className="toggle-pill"
                  data-checked={enabled}
                  disabled={busy}
                  onClick={() => void toggleMemoryEnabled()}
                >
                  <span className="toggle-pill-thumb" />
                  <span>{enabled ? "已启用" : "已停用"}</span>
                </button>
              </div>
            ) : (
              <div className="pref-prompt-meta">
                <label className="form-field pref-prompt-name">
                  <span>模板名称</span>
                  <input
                    className="inline-input"
                    value={name}
                    disabled={busy}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：去翻译腔 / 提炼论点"
                  />
                </label>
                <div className="form-field">
                  <span>适用场景</span>
                  <PopoverMenu
                    label={scene === "edit" ? "选区改写" : "写作讨论"}
                    ariaLabel="适用场景"
                    triggerClassName="btn-ghost btn-xs pref-select-trigger"
                    disabled={busy}
                    items={[
                      { value: "chat", label: "写作讨论", selected: scene === "chat" },
                      { value: "edit", label: "选区改写", selected: scene === "edit" },
                    ]}
                    onSelect={(val) => setScene(val as "chat" | "edit")}
                  />
                </div>
              </div>
            )}

            <label className="form-field">
              <span>{mode === "memory" ? "记忆内容" : "提示词内容"}</span>
              <textarea
                className="eden-textarea"
                rows={3}
                disabled={busy}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder={
                  mode === "memory"
                    ? "例如：偏好短句、克制形容词、避免空洞总结…"
                    : "输入给 AI 的固定指令…"
                }
              />
            </label>

            <div className="drawer-create-actions">
              <button
                type="button"
                className="btn-primary btn-xs"
                disabled={busy || !body.trim() || (mode === "prompt" && !name.trim())}
                onClick={() => void change(false)}
              >
                保存条目
              </button>
              {id !== null && (
                <button
                  type="button"
                  className="btn-ghost-danger btn-xs"
                  disabled={busy}
                  onClick={() => setConfirmDelete(true)}
                >
                  删除条目
                </button>
              )}
              {status && (
                <span className="meta-muted" role="status">
                  {status}
                </span>
              )}
            </div>
          </div>
        </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title={mode === "memory" ? "删除这条写作记忆？" : "删除这个提示词模板？"}
        description={`删除「${currentEntryLabel}」后将无法恢复。`}
        confirmLabel="确认删除"
        busy={busy}
        onCancel={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          void change(true);
        }}
      />
    </section>
  );
}
