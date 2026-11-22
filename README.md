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
