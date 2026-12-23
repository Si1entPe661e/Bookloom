# Bookloom

小说阅读与制书工具。打开 TXT 或 EPUB 就能读；想把它做成一本精排的电子书，切到「排版」，改动会立刻显示在书页上。

- **阅读**：本地书架、单双页与滚动、目录与全文搜索、书签、高亮、笔记，深浅色与多种配色。
- **排版**：六种样式，字体、字号、行距、标题、颜色都可以调，边改边看；也可以交给模型按你的要求排。
- **插图**：连接 ChatGPT 后按正文生成插图和地图，或导入自己的图片。
- **导出**：EPUB 3，兼容旧阅读器。

产品方向与实现记录见 [design/](design/README.md)，各版本的变化见[更新记录](CHANGELOG.md)。

## 安装

需要 Apple 芯片的 Mac，macOS 13.3 或更高版本。

1. 从 [Releases](https://github.com/Si1entPe661e/Bookloom/releases/latest) 下载 `Bookloom-<版本>.dmg`，打开后把 Bookloom 拖进「应用程序」。
2. 安装包没有经过 Apple 公证，第一次打开会被拦下。到「系统设置 → 隐私与安全性」，在页面下方点「仍要打开」。

之后 Bookloom 会自己更新：新版本在后台下载并核对，点左下角的「更新到…」，或下次打开时就会换上。

Windows 版目前需要从源码构建。

## 从源码运行

需要 Node.js 22.12+（推荐 24）、Rust stable，以及 [Tauri 平台开发环境](https://v2.tauri.app/start/prerequisites/)。

```sh
npm ci
npm run desktop:dev
```

浏览器开发与体验：

```sh
npm run dev
```

打开 `http://127.0.0.1:1420`。开发模式下，书架「添加书籍」菜单会列出本机 `test_books/` 中的书，可直接打开。浏览器版支持本地阅读和制书；连接模型需要桌面版。

```sh
npm run package             # 在 Mac 上生成 release/Bookloom-<版本>.dmg
npm run desktop:build       # 打包当前平台的桌面应用
npm run build               # 检查 TypeScript 并构建前端
npm run test                # 编码、结构、编辑、持久化、EPUB 回归测试
cargo test --manifest-path src-tauri/Cargo.toml # 桌面协议与自动更新
npm run test:e2e            # 真实浏览器制书流程；本机使用 Chrome
npm run test:books          # 使用本机 test_books/ 中的两本长篇验证导入与导出
```

浏览器回归测试在 CI 中使用 Chromium；本机未安装 Chrome 时可将 `playwright.config.ts` 的 channel 改为已安装的浏览器，或使用 Playwright 提供的 Chromium。

### 发布新版本

1. 修改 `package.json` 的版本号，在 `CHANGELOG.md` 写下这一版的变化。
2. 推送到 `main`。[发布流程](.github/workflows/release.yml)跑完检查后，如果这个版本还没有发布，就打包 DMG 并创建 GitHub Release。已安装的 Bookloom 会在几小时内发现并下载。

也可以在本机运行 `npm run package`，再用 `gh release create v<版本> release/Bookloom-<版本>.dmg` 发布。更新只认名为 `Bookloom-<版本>.dmg` 的安装包，并按 GitHub 给出的 SHA-256 核对。实现见[界面与自动更新](design/23-interface-and-updates.md)。

## 阅读

导入 TXT／EPUB 即可阅读，书籍保存在本地书架。侧栏里有目录、全文搜索、书签和笔记；宽屏双页，窄屏单页，也可以滚动阅读。正文由 Readest 的渲染引擎 foliate-js 显示：导入的 EPUB 保留原书的样式、图片、封面和注释，TXT 与制作过的书显示 Bookloom 做出的那本 EPUB。

「阅读设置」调整配色、字号、字体、段落和翻页方式，即时生效。默认按书本身的字体、行距和纸色显示，深色模式下自动换成夜间配色；选了别的字体或配色，就以你的选择为准。

选中文字后可高亮或写笔记，笔记可导出 Markdown。`←/→`、`PageUp/PageDown` 翻页，空格向后翻页，`Shift+空格` 向前翻页，`B` 加书签，`F` 专注阅读，`Esc` 退出专注，`⌘/Ctrl+F` 搜索全书。

书架和每本项目快照保存在当前安装或浏览器的 IndexedDB，阅读记录和阅读偏好保存在 localStorage，重启后可恢复。阅读记录暂不随 `.bookloom` 项目迁移；备份使用项目文件和单独的笔记导出。导入的 EPUB 在制作前按原书显示；制作时正文按导入规则重排，原书图片不进入成品。导出的 EPUB 参照 Calibre 加入 EPUB 2 兼容结构（NCX、guide、封面页、按大小拆分）。实现与检查见 [阅读器实施记录](design/18-reader-and-library.md) 与 [阅读引擎与 EPUB 兼容](design/21-reader-engine-and-epub-compatibility.md)。

## 排版

打开书后切到「排版」。书页留在中间，右侧是设置：

- **样式**：选一种样式，再调整字体、字号、行距、段距、章节标题、纸张与文字颜色、插图宽度。书页同步变化，`⌘/Ctrl+Z` 撤销。可以存成 `.bookloom-style` 风格包，用到别的书上。
- **智能排版**：选择风格和版式（扉页、内容简介、卷首页、两行标题与书末「完」），也可写下其他要求，点「开始排版」。模型给出方案，Bookloom 生成 EPUB 并逐段核对原文；之后可以继续提要求「修改排版」，或换回以前的方案。见 [排版方案](design/20-layout-plans.md)。

切回「阅读」看到的就是同一本书。满意后点「导出 EPUB」，导出全书或指定章节。

## 插图

切到「插图」，在书页上点一个段落确定位置。

- **生成**：连接 ChatGPT，选择本章或全书，点「生成插图」。阅读代理读插图位置前的正文，自行查找相关人物和地点的描写，再设计场景、生成图片并检查实际画面；通过后自动插入正文。每张插图约 6 次请求，新书默认上限 60 次，用完时可在面板中提高并继续。未通过的图片可查看原因并重新生成。实现与边界见 [自动创作实施记录](design/19-automatic-creation.md)。
- **图片**：导入封面和自己的插图，填写图注，选择剧情范围，确认后使用。

「小说设定」里可以逐项核对模型整理的人物、地点和场景，管理人物参考图，画地图与关系图，或安排批量制作计划。

## 正文

切到「正文」修改标题、所属卷和段落，移动、拆分或合并章节，清理空格；「对照原文」并排显示原文和现在的文字，可以逐段恢复。TXT 支持自动识别 UTF-8、带 BOM 的 UTF-16 和 GB18030，也可在「添加书籍」菜单里指定编码。章节分得不对时，用侧栏顶部的「检查章节结构」。

连载有了新章节，或换了新版原文，在「书籍信息」里点「更新或追加章节」，核对三方对照后应用。

`⌘/Ctrl+S` 保存项目，`⌘/Ctrl+O` 打开项目。阅读以外的视图里，`⌘/Ctrl+Z` 撤销本次会话中的上一步编辑（输入文字时撤销的是输入）。

当前书籍自动保存草稿，切换书籍前会保留其书架快照。迁移和备份使用 `.bookloom` 文件。

## EPUB 校验

应用在导出时检查书名、正文、乱码、章节数量、导航、XML 和清单资源。独立规范检查使用 [W3C EPUBCheck](https://github.com/w3c/epubcheck)，不把快速结构检查等同于完整规范检查。

```sh
npm run fixtures
npm run validate:epub -- /absolute/path/to/epubcheck.jar
```

这会验证三种模板及自定义带图版本的全书和样章共八个文件，并把警告视为失败。EPUBCheck 需要 Java。临时验证结果位于 `output/epub-check/`。

用户提供的长篇可以单独运行完整测试：

```sh
npm run test:books
npm run validate:epub -- /absolute/path/to/epubcheck.jar output/real-books
```

测试检查 TXT 的每个非空原文行、EPUB 原目录与正文段落，并重新导入全书和样章核对内容。输出文件与统计位于 `output/real-books/`。输入目录可通过 `npm run test:books -- /path/to/test_books` 指定；普通测试和 CI 使用自建的精简回归数据，不依赖本地小说文件。

`sample_projects/Readest/` 保存阅读器界面与交互参考，`sample_projects/Sigil/` 保存 EPUB 编辑经验参考，`sample_projects/calibre/` 保存 EPUB 输出与检查的兼容做法参考。产品重点是快速制作精排书，参考范围和处理思路见 [参考项目与真实书籍验证](design/09-reference-and-real-book-tests.md)。这两个本地资料目录与测试成品不进入 Git 提交。

## 当前边界

- 安装包只做了 Apple 芯片的 macOS 版，使用本地签名，没有 Apple 公证。Windows 版还没有安装包和自动更新，发现新版本时只给出下载页面。
- EPUB 导入用于正文重新排版。原来的图片、媒体、交互与复杂版式不进入新成品；原始 EPUB 完整保存在项目中，并在导出前提示此限制。不支持 DRM 文件和固定版式的保真转换。
- 已实现 Codex App Server 连接和章节分析审阅；ChatGPT 订阅的真实文本分析已验证。人物状态、导入参考与图片候选的制作流程已实现；真实生图尚未返回图片，连续性实测仍待进行。地图和关系图已支持有据的示意绘图；自动关系整理与艺术背景继续开发。风格包素材打包和小说专属设定仍待实现；图片范围由用户标注，尚无模型语义审阅。
- 首批目标是可重排 EPUB；尚未完成 Apple Books、Kindle 转换及其他实体阅读器的兼容性验收。
- 单个原始文件上限 80 MB；项目原文与图片合计上限 160 MB，项目文件最大 256 MB。项目数据和会话撤销当前主要驻留内存，大书的内存与导出耗时还需专项优化。

实现结构与技术取舍见 [基础实施记录](design/08-implementation.md)、[风格与图片实施记录](design/11-style-and-media-implementation.md)、[账户与分析实施记录](design/12-codex-and-analysis-implementation.md)、[人物与图片实施记录](design/13-character-and-image-implementation.md)、[人物校正与状态范围](design/14-identity-and-state-corrections.md)、[制作计划](design/15-production-plans.md)、[原文更新](design/16-source-updates.md) 和 [地图与关系图](design/17-diagrams.md)。项目 v9 自动迁移 v1–v8 文件，每张图片上限 20 MB。源代码以 [GNU AGPL v3](LICENSE) 或更高版本（AGPL-3.0-or-later）发布，与 Readest 相同；第三方依赖保留各自许可证。
