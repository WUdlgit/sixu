# 思序（Sixu）

本地优先的长文写作桌面工具，用纯 Markdown 沉淀素材、构思与成稿。

> 所有正文以标准 UTF-8 Markdown 保存在本地磁盘，不锁格式，随时带走。

---

## 核心特性

- **工作区首页与多窗格写作**：支持工作区首页（快捷入口与最近文稿正文缩略预览）、默认暖纸浅色 / 哑光深色主题与无边框融合标题栏；写作区支持 1～3 个大圆角浮岛窗格自由并排（正文、素材库、构思与章节、AI 讨论）。
- **严谨的 Markdown 编辑器内核**：基于 CodeMirror 6，原生支持中文输入法组合输入、所见即所得阅读排版与源码切换、斜杠命令、文内查找替换；磁盘写入保留原有 UTF-8 BOM 与换行符（CRLF/LF），并通过 SHA-256 版本校验防止外部并发改写覆盖。
- **从素材到章节的可追溯写作流**：集中管理摘录、网页正文与本地文档素材，支持 UTF-16 划词高亮并一键生成构思卡，拖拽编排章节结构，随时反向追溯每条构思的原始素材或讨论来源。
- **可控的 AI 协作**：支持接入任意兼容 OpenAI Chat Completions 的流式模型，既可在独立讨论空间自由头脑风暴，也可在正文旁选区发起局部改写，通过差异确认卡片逐处决定接受或拒绝。
- **本地数据安全与自动备份**：写作关系存放于本地 SQLite，后台按工作区自动轮换备份（保留最近 7 份校验完好的快照），并提供旁路导入（`sixu-import`）与灾难恢复（`sixu-backup`）工具。

---

## 技术栈

| 层级 | 选型 |
| --- | --- |
| 桌面宿主与后端 | Tauri v2 · Rust · SQLite（`rusqlite`） |
| 前端界面 | React 19 · TypeScript · Vite 7 |
| 编辑器内核 | CodeMirror 6 |

---

## 目录结构

```text
├── src/                # React 前端界面、窗格布局、主题样式与 CodeMirror 编辑器宿主
│   ├── editor/         # 文稿内核（BOM/换行符保全、UTF-16 选区、实时预览、查找高亮）
│   ├── layout/         # 1～3 并排窗格状态机与 Tauri IPC 边界
│   ├── shell/          # 工作区首页、融合标题栏、侧边栏、正文/素材/构思/讨论窗格
│   └── styles/         # 深浅色设计令牌、动效与界面样式
├── src-tauri/          # Rust 桌面宿主、SQLite 写作库、AI 流式代理、自动备份与导入器
├── tests/              # Python 端到端与回归验收脚本
└── docs/               # 架构规划与阶段验收里程碑记录
```

---

## 快速开始

### 环境要求

- Node.js 20+ 与 npm
- Rust MSVC 工具链（Windows 需 MSVC Build Tools 与 Windows SDK）
- Windows 10/11（依赖系统 WebView2 运行时）

### 本地开发与构建

```bash
# 安装前端依赖
npm ci

# 前端类型检查与打包
npm run build

# 启动桌面端开发模式
npx tauri dev

# 构建 Windows Release 独立可执行文件
npm run desktop
```

构建产物位于 `src-tauri/target/release/sixu-writer.exe`。

### 运行测试

```bash
cargo test --offline --locked --release --manifest-path src-tauri/Cargo.toml
```

---

## 扩展文档

- 阶段开发与验收里程碑记录：[docs/milestones.md](docs/milestones.md)
- 界面阶段规划：[docs/phase7-plan.md](docs/phase7-plan.md)
- 仓库开发规范：[AGENTS.md](AGENTS.md)

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
