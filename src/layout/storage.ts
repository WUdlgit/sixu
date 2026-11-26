/**
 * 桌面端设置与工作区元数据边界：
 * 封装 Tauri IPC 调用（布局读写、文稿列表、备份列表），隐藏 Channel 与错误细节。
 */

import { Channel, invoke } from "@tauri-apps/api/core";
import {
  createDefaultLayout,
  parseLayoutState,
  serializeLayoutState,
  type LayoutState,
} from "./model";

export interface ArticleEntry {
  path: string;
  id: number | null;
  modified_ms: number;
  excerpt?: string;
}

export interface BackupCandidate {
  file: string;
  error: string | null;
}

export async function loadLayoutState(): Promise<LayoutState> {
  try {
    const raw = await invoke<string | null>("get_layout_state");
    return parseLayoutState(raw);
  } catch {
    return createDefaultLayout();
  }
}

export async function saveLayoutState(state: LayoutState): Promise<void> {
  try {
    await invoke("save_layout_state", { state: serializeLayoutState(state) });
  } catch {
    // 非桌面环境或临时权限异常时静默忽略，不阻塞编辑体验
  }
}

export async function listWorkspaceArticles(): Promise<ArticleEntry[]> {
  return invoke<ArticleEntry[]>("list_articles");
}

/**
 * 从备份快照文件名提取可读时间（如 20261123-154512 → 2026-11-23 15:45）；
 * 若文件名不匹配常见时间戳格式，则回退返回文件基名。
 */
function formatBackupLabel(filePath: string): string {
  const base = filePath.split(/[\\/]/).pop() ?? filePath;
  const epochMs = base.match(/-(\d{13})\.sixubackup$/i);
  if (epochMs) {
    const d = new Date(Number(epochMs[1]));
    if (!Number.isNaN(d.getTime())) {
      const pad = (n: number) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
  }
  const match = base.match(/(\d{4})(\d{2})(\d{2})[-_T](\d{2})(\d{2})(\d{2})/);
  if (match) {
    return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}`;
  }
  return base;
}

export async function fetchLatestBackupSummary(): Promise<string | null> {
  try {
    const progress = new Channel<string>();
    progress.onmessage = () => {};
    const backups = await invoke<BackupCandidate[]>("list_backups", { progress });
    const latestValid = backups.find((item) => item.error === null);
    if (!latestValid) return null;
    return formatBackupLabel(latestValid.file);
  } catch {
    return null;
  }
}
