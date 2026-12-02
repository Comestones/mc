# Windows 桌面客户端

在 Windows 10/11 x64 上运行安装程序，按当前用户安装，然后从开始菜单打开 **mc**。安装程序在缺少 WebView2 Runtime 时需要网络获取微软运行时。应用默认打开本地知识库，页面保存在该 Windows 用户的 WebView2 数据区。连接团队服务后可协同编辑和传输附件。[下载 Windows x64 安装包](../release/windows/mc-1.0.0-windows-x64-setup.exe) · [SHA-256 校验文件](../release/windows/mc-1.0.0-windows-x64-setup.exe.sha256)

| 操作 | 桌面入口 |
| --- | --- |
| 新建根页面 | 工作区 → 新建页面，或 Ctrl+N |
| 搜索标题和正文 | 工作区 → 快速查找，或 Ctrl+P / Ctrl+K |
| 连接账户工作区 | 顶部“服务器设置”，填写团队的 HTTPS 网站地址，连接后登录 |
| 切回本地编辑 | 在“服务器设置”中选择“打开本地工作区” |

窗口使用 Windows 原生边框，可以最小化、最大化或拖动调整大小。团队服务的 `MC_SYNC_ORIGINS` 必须包含 `https://tauri.localhost` 和网站自身的完整来源。界面随安装包提供，服务地址仅用于账户、协同和附件网络请求。安装包按当前用户安装；此仓库的默认构建不使用代码签名证书。具体运行时要求见 [Tauri Windows 安装器文档](https://v2.tauri.app/distribute/windows-installer/)。

## Windows 构建与验收

准备 Node.js 24、Rust stable MSVC 和 Visual Studio 2022 C++ Build Tools，启用“使用 C++ 的桌面开发”和 Windows SDK。从仓库根目录打开 PowerShell：

```powershell
npm ci --prefix mc_web --registry=https://registry.npmjs.org --replace-registry-host=always
npm ci --prefix mc_desktop --include=optional
rustup target add x86_64-pc-windows-msvc
npm --prefix mc_desktop run tauri -- build --target x86_64-pc-windows-msvc --bundles nsis -- --locked
./mc_desktop/smoke-windows.ps1
```

安装程序输出在 `mc_desktop/src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`。在尚未安装 mc 的 Windows 测试环境运行冒烟脚本。脚本用临时目录静默安装，启动带独立配置的 WebView2，通过 Win32 工作区菜单创建页面和打开搜索，检查网页结果，然后卸载并写出 SHA-256 文件。仓库的 **Windows installer** 工作流提供相同的 Windows Server 2022 构建与验收，并在成功后归档 EXE 和校验文件。工作流支持手动触发。

可选的 `MC_DESKTOP_API_URL` 在构建时预填团队 HTTPS 地址。协同连接始终使用当前所选服务器的同源 `/ws`。制作面向多团队的安装包时保留该变量为空，用户可在应用中选择自己的服务器。[Windows 开发工具准备](https://v2.tauri.app/start/prerequisites/)
