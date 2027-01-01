# Bookloom

读小说，也能把它排成你想要的样子。

- **阅读**：打开 TXT 或 EPUB 就能读。目录、查找、书签、笔记，左右翻页、双页或滚动。
- **读着画图**：按 `M`，说「主角现在的地盘有多大」，就会得到一张按你读到的地方画的地图。人物关系、眼前的场景也可以画，不会提到后面的情节。
- **排版**：选一种风格，或者直接说想排成什么样，比如「排成民国旧书的感觉，书信用楷体」。书页当场变化，满意了就导出 EPUB。

画图和按要求排版使用你自己的 ChatGPT 订阅，通过 [Codex CLI](https://github.com/openai/codex) 连接。阅读、现成风格和导出不需要账户。

## 安装

需要 Apple 芯片的 Mac，macOS 13.3 或更高版本。

1. 从 [Releases](https://github.com/Si1entPe661e/Bookloom/releases/latest) 下载 `Bookloom-<版本>.dmg`，打开后把 Bookloom 拖进「应用程序」。
2. 安装包没有经过 Apple 公证，第一次打开会被拦下。到「系统设置 → 隐私与安全性」，在页面下方点「仍要打开」。

之后 Bookloom 会在后台下载新版本，在设置里点「重新打开并更新」，或下次打开时换上。Windows 版目前需要从源码构建。

## 用法

**阅读**　`←` `→` 或空格翻页，`T` 目录，`M` 画图，`⌘F` 查找，`⌘D` 书签，`⌘E` 切换到排版，`⌘+` `⌘-` 调字号。选中文字可以高亮、写笔记，或者把这一段画出来。Windows 上用 `Ctrl` 代替 `⌘`。

**排版**　右侧选风格，或在下方写要求。点书页上的标题、段落或插图，可以只对这一处提要求，也可以改标题、改字、分章。「文字与颜色」调整字体、字号、行距和颜色。`⌘Z` 撤销。正文不会被改动，导出时会逐段核对。

**插图**　让 Codex 画封面、插图和地图，或导入自己的图片，再插入书中。

**更新正文**　连载有了新章节，在「更多」菜单里选「更新正文」，排版、插图和笔记都会保留。

书保存在本机。需要备份或换电脑时，在「更多」菜单里选「保存制作文件」，把整本书存为 `.bookloom` 文件。阅读进度和笔记不在这个文件里。

## 开发

需要 Node.js 22.12+、Rust stable 和 [Tauri 平台开发环境](https://v2.tauri.app/start/prerequisites/)。

```sh
npm ci
npm run dev           # 在浏览器里开发：http://127.0.0.1:1420，同样可以连接 Codex
npm run desktop:dev   # 桌面应用
npm run check         # 类型检查、单元测试、构建
npm run test:e2e      # 浏览器流程，本机使用 Chrome
npm run package       # 在 Mac 上生成 release/Bookloom-<版本>.dmg
```

从 [design/](design/README.md) 开始了解产品与架构，测试的方法见[测试](design/09-reference-and-real-book-tests.md)。

发布新版本：修改 `package.json` 的版本号，在 [CHANGELOG.md](CHANGELOG.md) 写下变化，推送到 `main`。[发布流程](.github/workflows/release.yml)跑完检查后打包并创建 GitHub Release，已安装的 Bookloom 会自动收到。

## 目前的限制

- 安装包只有 Apple 芯片的 macOS 版，没有 Apple 公证。
- 导入的 EPUB 换成 Bookloom 的排版后，段内的加粗、斜体等格式不保留。没有改动过的 EPUB 按原样显示和导出。
- 不支持有 DRM 的文件。
- 单个原始文件上限 80 MB，原文与图片合计上限 160 MB。

## 许可证

[GNU AGPL v3](LICENSE) 或更高版本。阅读器使用 [foliate-js](https://github.com/readest/foliate-js)（MIT），地图使用 [Natural Earth](https://www.naturalearthdata.com/) 数据。其他依赖保留各自的许可证。
