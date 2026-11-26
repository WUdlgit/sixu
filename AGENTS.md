# AGENTS.md — 思序（sixu-desktop）仓库开发规范

本文件为 `sixu-desktop`（`Tauri v2 + React 19 + TypeScript + CodeMirror 6 + Rust / rusqlite`）仓库级行为契约，所有在此仓库工作的 AI 助手均须遵守。

---

## 1. 仓库结构与职责边界

* `src/`：前端界面与编辑器宿主
  * `src/editor/document.ts`：文稿内核（UTF-8 BOM / 原有换行符 CRLF/LF 保全、UTF-16 偏移与变更应用）。
  * `src/editor/host.tsx`：CodeMirror 6 编辑器宿主与保存/未保存状态交互。
  * `src/editor/ai-panel.tsx`：AI 对话与局部改写确认面板。
* `src-tauri/`：Rust 桌面宿主、SQLite（`writing.sqlite3` / `settings.sqlite3`）、文件版本校验、旁路导入（`sixu-import`）与自动备份（`sixu-backup`）。
* `tests/`：Python 端到端与回归验收脚本（`phase3_import.py`、`phase4_backup.py`、`phase5_editor.py`、`phase6_ai.py` 等）。
* `docs/`：阶段规划与增量变更规范（如 `docs/phase7-plan.md`）。

---

## 2. 严禁越界与防返工红线

1. **视觉/前端任务禁止擅自改动后端契约**：做 UI、样式、窗格布局等前端任务时，严禁擅自修改 `src-tauri/` 下的 Rust 源码、SQLite 表结构及既有 Tauri IPC 命令签名；若确实需要新增或调整后端接口，必须先停止改码并单独提出接口变更说明，经用户确认后再改。
2. **保护编辑器内核语义**：调整外层布局或组件拆分时，不得破坏 `src/editor/document.ts` 的逐字节保全（BOM / 混合换行符）、UTF-16 选区偏移、中文输入法（IME `compositionend`）处理、撤销栈及保存版本（SHA-256）冲突检测。
3. **先检索复用，禁止重复造轮子**：新增状态管理、IPC 调用或工具函数前，必须先检索 `src/` 内已有实现并复用，禁止在组件内就地重写重复逻辑。
4. **禁止擅自新增依赖**：严禁未经用户明确同意修改 `package.json`、`package-lock.json`、`src-tauri/Cargo.toml` 或执行 `npm install` / `cargo add`。
5. **非单行微调先对齐边界**：新功能、多文件重构或阶段性改造，动手改码前须先明确“改什么、不改什么（Non-Goals）”与验收条件；修 Bug 必须先输出根因定位与最小复现，再改源码。

---

## 3. 必跑检查命令（门禁）

每次完成代码修改后，按改动范围运行对应检查，**未通过前不得声称任务已完成**：

* **前端类型检查与打包**（修改 `src/` 必跑）：
  ```bash
  npm run build
  ```
* **Rust 单元测试**（修改 `src-tauri/` 必跑）：
  ```bash
  cargo test --offline --locked --release --manifest-path src-tauri/Cargo.toml
  ```
* **Windows 桌面端 Release 构建**（涉及前后端联调或阶段收口必跑）：
  ```bash
  npm run desktop
  ```
* **Python 端到端回归脚本**（按所涉阶段选择对应脚本，例如编辑器与 AI 交互）：
  ```bash
  python -B -X utf8 tests/phase5_editor.py src-tauri/target/release/sixu-writer.exe
  python -B -X utf8 tests/phase6_ai.py src-tauri/target/release/sixu-writer.exe
  ```

---

## 4. 真窗口人工冒烟清单（不可替代）

自动化构建和单测无法覆盖真实桌面窗口生命周期。涉及 UI 布局、窗格切换或编辑器交互的阶段收口，必须明确提示或完成以下真窗口冒烟检查（未实测须标明“待真机窗口验证”）：

* [ ] 多窗格/文件切换时，未保存修改提示（继续编辑 / 保存并继续 / 放弃修改）触发正常。
* [ ] 中文输入法组合输入、选区与撤销行为正常，不丢失焦点。
* [ ] 窗口关闭、托盘退出及重启应用后，文章内容与状态恢复正常。
* [ ] 注：Windows 下工作区 `src-tauri/target/release/sixu-writer.exe` 直接启动可能受 Low Mandatory Level 影响 WebView2 初始化，真机验收按项目说明在普通用户程序目录或对应测试环境下执行。
