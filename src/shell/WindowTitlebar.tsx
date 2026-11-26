/**
 * 无边框融合窗口标题栏：
 * 提供窗口拖拽、双击最大化/还原，以及右上角极简最小化/最大化/关闭按钮；
 * 关闭按钮调用 Tauri window.close()，完整走既有未保存修改退出拦截流程。
 */

import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState, type ReactNode } from "react";
import {
  CloseIcon,
  WindowMaximizeIcon,
  WindowMinimizeIcon,
  WindowRestoreIcon,
} from "./Icons";

interface WindowTitlebarProps {
  leading?: ReactNode;
  title?: string;
}

export function WindowTitlebar({ leading, title }: WindowTitlebarProps) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    try {
      const win = getCurrentWindow();
      void win
        .isMaximized()
        .then((v) => {
          if (active) setMaximized(v);
        })
        .catch(() => {});

      void win
        .onResized(() => {
          void win
            .isMaximized()
            .then((v) => {
              if (active) setMaximized(v);
            })
            .catch(() => {});
        })
        .then((stop) => {
          if (active) {
            unlisten = stop;
          } else {
            stop();
          }
        })
        .catch(() => {});
    } catch {
      // 非 Tauri 浏览器预览环境静默降级
    }

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  function handleDragMouseDown(event: React.MouseEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    if (event.detail === 2) {
      void handleToggleMaximize();
      return;
    }
    try {
      void getCurrentWindow().startDragging().catch(() => {});
    } catch {
      // ignore
    }
  }

  function handleMinimize() {
    try {
      void getCurrentWindow().minimize().catch(() => {});
    } catch {
      // ignore
    }
  }

  async function handleToggleMaximize() {
    try {
      const win = getCurrentWindow();
      await win.toggleMaximize();
      const next = await win.isMaximized();
      setMaximized(next);
    } catch {
      // ignore
    }
  }

  function handleClose() {
    try {
      void getCurrentWindow().close().catch(() => {});
    } catch {
      // ignore
    }
  }

  return (
    <div className="window-titlebar" role="banner" aria-label="窗口控制栏">
      <div className="window-titlebar-leading">{leading}</div>
      <div
        className="window-titlebar-drag"
        data-tauri-drag-region
        onMouseDown={handleDragMouseDown}
        title={title || "拖动窗口（双击最大化）"}
      >
        {title && <span className="window-titlebar-label">{title}</span>}
      </div>
      <div className="window-controls">
        <button
          type="button"
          className="window-control-btn"
          aria-label="最小化窗口"
          title="最小化"
          onClick={handleMinimize}
        >
          <WindowMinimizeIcon size={11} />
        </button>
        <button
          type="button"
          className="window-control-btn"
          aria-label={maximized ? "还原窗口" : "最大化窗口"}
          title={maximized ? "还原" : "最大化"}
          onClick={() => void handleToggleMaximize()}
        >
          {maximized ? <WindowRestoreIcon size={11} /> : <WindowMaximizeIcon size={11} />}
        </button>
        <button
          type="button"
          className="window-control-btn window-control-close"
          aria-label="关闭窗口"
          title="关闭"
          onClick={handleClose}
        >
          <CloseIcon size={12} />
        </button>
      </div>
    </div>
  );
}
