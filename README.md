# 思序写作 · 阶段 1

此版本包含一个技术验收窗口。按钮调用 Rust 命令，将验收值写入本应用的 settings.sqlite3。Rust 侧通过 Tauri 解析数据目录。

## Windows 构建

在配有 MSVC、Windows SDK、Rust MSVC 工具链、Node 和 npm 的环境中执行：

    npm ci
    npm run desktop

产物为 src-tauri/target/release/sixu-writer.exe，内嵌前端，运行依赖 Windows WebView2。构建不需要旧工程。本机将同一 EXE 安装在当前用户的 LocalAppData/Programs/com.sixu.writer 下完成验收。工作区生成的 EXE 带 Windows Low Mandatory Level 标记；从该位置直启出现 WebView2 初始化失败。安装到普通用户程序目录后，在默认 WebView2 数据目录下通过验收。

## 2026-11-22 Windows 实机记录

- 使用 Tauri 2、Vite、React、TypeScript 和 bundled rusqlite。Cargo 锁定依赖中有 442 个注册表包，唯一本地包为本工程；npm 锁文件的分发源为 registry.npmjs.org。图标在建仓时独立生成。
- 验收产物 SHA-256 为 DC278B7A35C4A1EA1083D4EB02E14C66CEDB75AA40CA7C0CA10E9C08789A417E。独立程序与项目内 artifacts/windows-x64 的副本相同。
- 新版窗口枚举得到一个可见主窗口“思序写作”。通过实际页面按钮写入设置，退出后只读查询得到 phase1_probe = saved。通过原生托盘菜单命令验证同一窗口隐藏、显示，以及新版进程退出。
- 新版运行时数据目录为 C:\Users\27366\AppData\Roaming\com.sixu.writer，旧版为 C:\Users\27366\AppData\Roaming\com.sixu.desktop。运行时从旧版 Tauri 路径接口取值，并从新版测试页面读取路径。
- 先单独运行新版，再让旧版独立产物与新版同时运行。共存轮中，旧版 PID 22856、新版 PID 3752。旧版稳定后取基线，直到新版写入并退出，旧目录共 27 项的相对路径、最后修改时间及所有普通文件的 SHA-256 前后一致。单跑轮的同一检查也通过。此对账比较前后快照。
- 验收使用旧 EXE 的用户程序目录副本，避免项目目录的低完整性标记干扰启动。原工程的源码、资源和测试均未作为新仓构建输入。阶段 2 待确认。

## 阶段 2 · 文件与写作数据（2026-11-22）

默认工作区位于 Tauri 应用数据目录的 articles 子目录，正文采用 UTF-8 Markdown，写作库为同级 writing.sqlite3。文章 ID 跨重命名稳定。文件接口接收相对路径，保存时要求传回上次打开或保存返回的 SHA-256 版本。新建不覆盖已有文件。当前重命名面向支持硬链接的本地文件系统，拒绝已存在的目标（包括仅变更大小写的目标）。移动到其他目录不会重写正文里的相对链接。

Rust 提供 create_article、open_article、save_article、rename_article、change_writing、article_context 六个命令。change_writing 在一次事务内按顺序执行变更并返回 ID；article_context 按文章返回素材、高亮、构思卡、章节与条目、讨论和消息。高亮偏移按 UTF-16 代码单元计算，引用同一素材时校验引文。正文、批量事务和重命名恢复由 Rust 侧统一管理。

Windows 验收使用独立临时目录。从新仓根目录运行：

    cargo test --locked --release --manifest-path src-tauri/Cargo.toml
    npm run desktop

六项 Rust 测试全部通过，并完成前端类型检查和 Windows release EXE 构建。测试覆盖同名不同目录、BOM/CRLF、同长度外部修改、文件消失、并发保存、批量关联回滚、子进程带未提交事务退出、重命名三处中断边界，以及重启后从章节条目追溯到素材高亮或讨论消息。外部替换恰好命中 Windows 发布文件的瞬间时，保存接口返回错误并给出被替换版本的保全路径。测试数据均为自行生成的临时样本。

本阶段验证 Rust 数据入口，桌面命令随 release 构建。阶段 1 已安装程序未更新。阶段 3 等待确认。

## 阶段 3 · 旧数据旁路导入（2026-11-22）

独立命令行程序 sixu-import 接受旧版 v1 管理备份或已经停止写入的旧目录副本。参数依次为来源、空目标目录，可另传 `--workspace-copy DIR` 和 `--workspace-key OLD_ROOT`。目标的父目录须存在。自定义本机工作区需明确指定副本；归档里的旧绝对路径仅用于识别关系。一个输出目录对应一个工作区。相同相对路径出现在其他旧工作区时，记录进待核对清单。

    cargo build --release --locked --manifest-path src-tauri/Cargo.toml --bin sixu-import
    sixu-import.exe "X:\copies\sample.ngbackup" "X:\imports\sample"
    sixu-writer.exe --imported-workspace "X:\imports\sample"

输出包含 articles、writing.sqlite3、原始输入 original、存在时的 legacy-assets，以及 import-report.json。已验证目录可以显式作为当前进程的写作工作区。默认写作库和设置库各自保持原位置。退出码 0 表示本次可映射的数据通过对账，1 表示失败，2 表示已保全数据但有待核对行。退出码 2 的结果可检查，启动参数会拒绝将其用作写作工作区。强制终止可能留下同级 .sixu-import- 暂存目录；重试使用独立暂存目录。

文件按相对路径和 SHA-256 双向对账。SQLite 只在临时副本中读取 WAL；目标关系按字段值及重复次数双向比较，并检查外键。旧配置和归档原件保存在本地。已识别表的原字段另以静态行数据保存，未知表在清单中列名和计数。退役功能数据、额外消息字段和旧配置的保全不表示新应用已实现相应功能。外部链接的可达性、包外历史工作区及仅记载路径的附件内容不在归档内验证。

### 验收

- 8 项 Rust 测试通过，含发布前强制退出、重试、阶段 2 库升级和原有数据回归。5 项独立 Python 端到端测试使用 release 导入器，覆盖默认/自定义工作区、ZIP、WAL、缺列、孤立引用、未知表、重复运行、已编辑目标和非法归档路径。
- 自建备份独立查询验证三条来源路径：章节条目经构思卡和高亮定位原素材；经摘录定位原素材；经消息及旧稳定 ID 定位原讨论。
- 经授权的真实备份副本验收使用额外的只读核对脚本。2 篇正文共 10,921 字节逐字节相同；2 条文章记录、20 条修订、1 个会话和 14 条消息字段值相符。该样本未包含章节条目。真实数据和本机详细报告在被 Git 忽略的 artifacts/phase3-private 中。
- 数据源为旧工程格式和独立构造的样本。新仓不引用旧仓代码或资源。Windows 导入器和桌面 Release 构建通过。

    cargo test --locked --release --manifest-path src-tauri/Cargo.toml
    python -X utf8 tests/phase3_import.py src-tauri/target/release/sixu-import.exe
    python -X utf8 tests/verify_imported_sample.py ARCHIVE IMPORTED_DIRECTORY

## 阶段 4 · 自动备份与旁路恢复（2026-11-23）

桌面进程启动时检查一次，此后在运行期间每小时检查一次。工作区已有写作库、且过去 24 小时没有通过校验的本工作区快照时，自动创建备份。默认位置是 Windows 文档目录下的“思序写作备份”。按工作区路径区分，每个工作区轮换保留最近 7 份完好快照。损坏归档保留在原位，可用 list 查看失败原因。

快照包含 articles 全部正文与相对路径附件、writing.sqlite3、已存在的设置库，以及导入工作区中的 legacy-assets、original 和导入记录。SQLite 在线备份会纳入已提交的 WAL；备份副本转成独立数据库文件。归档发布前重新解包，比对文件 SHA-256，运行 SQLite 完整性和外键检查，并核对文章索引对应的文件。打包中断可能留下 .sixu-pending- 临时目录；恢复只选择已发布且通过校验的快照。

    sixu-backup.exe create PROFILE STORE
    sixu-backup.exe auto PROFILE STORE
    sixu-backup.exe list PROFILE STORE
    sixu-backup.exe restore PROFILE STORE EMPTY_DEST
    sixu-writer.exe --restored-workspace EMPTY_DEST

PROFILE 填创建备份时的工作区路径，STORE 填备份目录。恢复到同级临时目录，核对通过后发布到 EMPTY_DEST。最新归档校验失败时继续尝试较早的归档。可用原工作区路径定位备份，即使该工作区的数据库已损坏。以 --restored-workspace 打开时，写作和设置操作均使用恢复目录。

Windows Release 验收使用阶段 3 的自建数据。逐字节比较正文、附件和保留的原始输入，比较两份 SQLite 的表结构及全部逻辑记录，同时独立查询章节到素材高亮和原讨论消息两条关系。已覆盖 WAL、24 小时内重复检查、7 份轮换、设置库和写作库损坏、配置 JSON 损坏、备份截断、没有可用快照和归档中途子进程退出。未做物理断电试验。

    cargo test --offline --locked --release --manifest-path src-tauri/Cargo.toml
    cargo build --offline --locked --release --manifest-path src-tauri/Cargo.toml --bin sixu-backup --bin sixu-import
    python -B -X utf8 tests/phase4_backup.py src-tauri/target/release

## 阶段 5 · Markdown 编辑器内核（2026-11-23）

选型定为 CodeMirror 6。主窗口的无样式验收宿主接入 Rust 的 create_article、open_article、save_article。输入工作区相对路径即可新建或打开文章。支持原生中文组合输入、UTF-16 选区、撤销、标题定位、保存和重开。标题按 Markdown 语法树识别，支持 ATX 和 Setext，代码围栏内的文本不会进入标题列表。

磁盘正文保留 UTF-8 BOM 和原有行结束符。视图用单个位置表示每处换行，保存时在原文上应用编辑变更；新插入的换行沿用原稿首个换行样式。未编辑时直接返回原文。Rust 继续校验版本；写入失败时保留编辑状态。窗口关闭、托盘退出、新建和切换文件共用未保存确认，提供继续编辑、保存并继续、放弃修改。

Windows 实机验收使用独立 Release EXE 和临时工作区。系统输入法接收普通虚拟键 nihao 和空格，页面收到内容为“你好”的 compositionend。最终构建另用 WebView2 输入协议验证预编辑、取消、候选提交和撤销；该构建重试系统按键时遇到前台焦点保护，因此两次结果分开记录。带 BOM 和混合 CRLF/LF 的旧稿无编辑保存后逐字节一致；追加文字后，原稿字节仍为完整前缀。实测标题选区、关闭前保存、取消托盘退出、放弃修改切换文件，以及外部改写后的关闭保存冲突。9 项 Rust 回归通过。

    npm run desktop
    python -B -X utf8 tests/phase5_editor.py src-tauri/target/release/sixu-writer.exe
    python -B -X utf8 tests/phase5_editor.py src-tauri/target/release/sixu-writer.exe --native-ime

后一条命令需要启用中文输入法并能聚焦测试窗口。Windows 验收脚本依赖 pywin32 和 websockets。阶段 6 待确认。

## 阶段 6 · AI 流式对话与修改确认（2026-11-23）

测试窗口支持围绕当前文章连续讨论，也可选择一段正文、输入改写要求，逐段预览模型返回的文字。讨论完成后，问题和回答在同一事务中写入 SQLite。取消、断流或请求失败时不会留下半轮讨论。

改写只发送所选原文和指令。拒绝会丢弃提案。接受时重新检查编辑器、文稿版本和选区。对已保存的文稿只替换目标范围，对已有未保存修改的文稿只更新草稿，由用户决定何时保存。

运行时通过进程环境设置 SIXU_AI_BASE_URL、SIXU_AI_MODEL 和可选的 SIXU_AI_API_KEY，使用兼容 Chat Completions 的流式接口。真实验收经授权在临时测试进程中读取旧版当前模型配置，仅发送自造短句。

Windows Release 验收覆盖分块显示、连续讨论、取消、提前断流、HTTP 失败、拒绝、编辑冲突及精确替换。真实模型返回“河面起雾了。”，接受后仅替换第二处“小河上有雾。”。整份测试文件与预期字节一致，保留第一处原句、BOM、混合换行和表情。11 项 Rust Release 回归通过。

    python -B -X utf8 tests/phase6_ai.py src-tauri/target/release/sixu-writer.exe

真实连接验收使用同一命令附加 --real，会读取本机旧版模型配置并产生一次真实请求。

## 阶段 7a · 桌面后端命令（2026-11-23）

以下参数名可直接用于 Tauri `invoke`。返回类型描述 Promise 成功解析的 JSON，失败时 Promise 以错误字符串拒绝。路径在 IPC 中均为字符串。

| 命令 | 前端参数 | 返回 |
| --- | --- | --- |
| `list_articles` | `{}` | `{path: string, id: number 或 null, modified_ms: number}[]`。按相对 articles 的路径排序，使用 / 分隔；时间为 Unix 毫秒。递归列出 Markdown 文件，未建档文件返回 null。 |
| `article_discussions` | `{id: number}`，id 为文章 ID | `{discussions, messages}`，两组数组与 `article_context` 的同名字段一致。讨论和消息均含 `legacy_sync_id: string 或 null`。有效文章无讨论时返回两个空数组；未知文章 ID 返回错误。 |
| `change_writing` | `{id, changes}`，id 为文章 ID | `number[]`，与 changes 一一对应。整批成功才提交。新增变更见下表。 |
| `get_ai_settings` | `{}` | `{base_url: string, model: string, api_key_set: boolean}`，表示包含环境变量回退的有效配置。 |
| `save_ai_settings` | `{baseUrl, model, apiKey?}`，值均为字符串 | 同 get_ai_settings。apiKey 省略或 null 保留已存密钥；各字段传空字符串清除该字段的库内值。 |
| `import_legacy_backup` | `{source, progress}`，source 为 .ngbackup 路径 | `{workspace: string, report: ImportReport, restart_required: boolean}`。workspace 是单独生成的目录。report 与阶段 3 的 import-report.json 同结构，包含 verified、issues、mapped、archived_tables 等字段。待核对时返回报告并保留产物。 |
| `list_backups` | `{progress}` | `{file: string, error: string 或 null}[]`，按新到旧返回当前工作区快照；error 为 null 表示通过检查。 |
| `create_backup_now` | `{progress}` | `string`，新建快照的路径。使用与自动备份相同的目录和格式。 |
| `restore_backup` | `{target, progress}`，目标为空目录或尚不存在，父目录须存在 | `{workspace: string, snapshot: string, restart_required: true}`。snapshot 指向实际使用的最近可恢复快照。 |

`changes` 每项含 `kind` 以及下列字段。ID 和 position 均为数字。

| kind | 字段 | 返回数组中对应的 ID |
| --- | --- | --- |
| `edit_idea` | `idea, text` | 构思卡 |
| `rename_chapter` | `chapter, title` | 章节 |
| `delete_idea` | `idea` | 构思卡。只引用此卡的条目随之删除；导入的复合条目保留其他内容。 |
| `delete_item` | `item` | 章节条目 |
| `reorder_chapters` | `ids: number[]` | 文章 |
| `reorder_items` | `chapter, ids: number[]` | 章节 |

排序传入该文章的全部章节 ID，或该章节的全部条目 ID，按目标顺序排列。后端检查归属、缺漏和重复，并在事务中将 position 排为 0 至 n−1。

四个导入备份命令接收 `new Channel<string>()`。调用前设置 onmessage；首个事件为 `started`，操作阶段为 `importing`、`checking_snapshots`、`creating_snapshot` 或 `restoring`。准备写工作区指针时发送 `activating`，结束发送 `finished` 或 `failed`。界面以 Promise 返回的报告判断是否需要提示重启。

导入或恢复通过对账后，活动路径写入应用数据目录的 settings.sqlite3。当前窗口继续使用原工作区；下次启动按显式工作区参数、已保存路径、默认目录的顺序选择。AI 配置逐字段优先读取设置库，再读取同名 SIXU_AI_* 环境变量。恢复工作区使用其恢复出的设置库。密钥保存在本地设置库，含设置库的备份也包含该值。

验收使用临时生成的数据与本次 Release 程序。Rust 离线锁定测试 15 项通过；阶段 3 导入 5 项、阶段 4 备份 3 项、阶段 5 编辑器常规回归与 Windows 原生输入法回归、阶段 6 模拟模型回归均通过。原生输入法测试将临时窗口移到可见位置后，原脚本确认提交“你好”。阶段 6 以临时恢复工作区隔离 AI 设置，保留原有断言。

## 阶段 7b～7e · 正式桌面界面与总验收（2026-11-24）

正式界面采用纯深色 Eden 风格（炭黑与哑光灰分层、1px 低对比度边框、克制强调色、卡片化素材）与方案 B 布局（极简左侧导航、可折叠文稿/大纲抽屉、主区域自由并排 1～3 个窗格：正文、素材、构思与章节、讨论），零新增第三方依赖。布局状态通过新增的 `get_layout_state` / `save_layout_state` 持久化至 `settings.sqlite3`，重启后恢复。

- **7b 设计系统与外壳**：CSS 变量令牌、1～3 并排窗格容器、分隔条拖动与键盘微调、`Alt+1/2/3` / `F6` 焦点切换、状态栏（当前路径、保存状态、AI 状态、最近备份时间）。空工作区与有内容工作区在 1024×640 视口下无重叠、无横向滚动。
- **7c 正文窗格**：迁入 `SourceEditor` 与统一未保存拦截，保留 BOM/CRLF 逐字节往返、UTF-16 偏移、撤销栈与版本冲突保护；新增深色 CodeMirror 主题、Markdown 语法着色、740px 行宽沉浸排版、专注模式（`Ctrl+Shift+F` / `Esc`），文稿抽屉接入 `list_articles` / 新建 / 重命名，大纲抽屉点击跳转。
- **7d 素材、构思与章节窗格**：卡片化素材列表、新增素材、阅读视图 UTF-16 划词高亮（含 emoji）与一键生成构思卡；构思卡增删改与归入章节；章节与条目拖动排序、上下移与删除；支持从章节条目追溯至素材原文高亮及原讨论消息。
- **7e 讨论窗格、设置与导入恢复**：正式讨论窗格接入流式对话、停止生成、把回答放入章节与选区修改差异确认卡片（沿用阶段 6 保护逻辑）；设置弹窗管理 AI 接口/模型/密钥（不回传明文）与备份快照；导入与恢复向导展示实时进度与对账报告摘要（成功、仅保全、待核对），退出码 2 情形显示待核对清单且禁止设为活动工作区。

### 阶段 7 总验收记录

- **构建与单测**：`npm run build`、Rust 离线锁定单测 18 项（含新增布局持久化测试）、`npm run desktop` 全部通过，产出 Windows Release EXE。
- **阶段 3～6 回归**：阶段 3 导入 5 项、阶段 4 备份 3 项、阶段 6 模拟模型回归全部通过；阶段 5 回归的打开、BOM/CRLF 逐字节保存、大纲跳转、WebView2 IME 组合/取消/提交、撤销、重开、外部改写关闭冲突、新建未保存拦截及关闭前保存退出均通过（受当前非交互桌面会话权限限制，Windows 原生拼音按键 `--native-ime` 与系统托盘右键原生菜单弹窗标为待前台解锁桌面复核）。
- **真窗口完整闭环**：使用自建 `.ngbackup` 样本在真实桌面窗口跑通：退出码 2 导入拦截 → 完好旧版备份导入并对账通过 → 以导入目录启动找回素材、高亮、构思卡、章节与历史讨论 → 编辑正文并保存 → AI 讨论并接受一处选区修改 → 立即备份 → 恢复到空目录并以恢复目录重启，正文修改与全部写作关系一致。
- **界面截图**（不含真实用户数据）：`artifacts/phase7/01-empty-workspace.png`、`02-three-pane-writing.png`、`03-diff-confirmation.png`、`04-import-report.png`。
