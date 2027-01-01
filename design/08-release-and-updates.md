# 安装包与更新

依据决策 D27。

任务在页面里推进，而 macOS 会挂起看不见的窗口里的网页。`tauri.macos.conf.json` 把 `backgroundThrottling` 设为 `disabled`，窗口被挡住时排版和画图照常进行（macOS 14 起有效）。

`npm run package`（`scripts/package.mjs`）构建 `Bookloom.app`，在系统临时目录里重新做本地签名并验证，连同「应用程序」链接打成 `release/Bookloom-<版本>.dmg`。版本号只写在 `package.json`。

更新沿用同一个 DMG（`src-tauri/src/update.rs`）：

1. 打开应用 8 秒后读取 GitHub 的 `releases/latest`，之后每 4 小时一次；也可以在设置或菜单栏里检查。请求走系统代理。
2. 发布里要有 `Bookloom-<版本>.dmg` 和 GitHub 给出的 SHA-256 才算数。版本更高就在后台下载，中断后从断点继续，重启后也能接上。
3. 核对 SHA-256，挂载，取出应用，验证签名、应用标识和版本号。
4. 点「重新启动」时先保存正在编辑的内容，再用重命名换上新版并重新打开；不点则在退出时换上。换不成时保留旧版。
5. 应用在只读位置、没有写入权限或被 macOS 隔离运行时不能替换自己，改为给出下载页面。Windows 同样如此。

没有采用 `tauri-plugin-updater`：它要求为每个版本另外生成签名、清单和压缩包，并长期保管私钥。单个 DMG 让安装和更新始终是同一份文件。代价是更新的可信度取决于 GitHub 账户和 HTTPS，没有独立的发布者签名；有 Apple 开发者证书后应改用公证。

`BOOKLOOM_FEED` 环境变量可以把更新来源换成本地地址，用于实测。
