# Bookloom

面向个人使用的小说制书工作室，目标平台为 macOS 和 Windows。产品方向见 [design/](design/README.md)。

当前实现了基础制书闭环、本地风格包、人工带图样章、人物状态与参考审阅，以及 ChatGPT / Codex 连接、有原文依据的设定审阅与批量制作计划：TXT／EPUB 导入、正文编辑、模板与风格交换、图片审阅、暂停／恢复、新版原文比较与连载追加、真实 EPUB 预览、可迁移项目与 EPUB 3 导出。完整设计的落实状态见 [开发清单](design/10-delivery-checklist.md)。

## 运行

需要 Node.js 22.12+（推荐 24）、Rust stable，以及 [Tauri 平台开发环境](https://v2.tauri.app/start/prerequisites/)。

```sh
npm ci
npm run desktop:dev
```

浏览器开发与体验：

```sh
npm run dev
```

打开 `http://127.0.0.1:1420`。可导入小说，也可打开内置示例。浏览器版用于本地制书；模型连接在桌面版的「账户与模型」中完成。

```sh
npm run desktop:build       # 打包当前平台的桌面应用
npm run build               # 检查 TypeScript 并构建前端
npm run test                # 编码、结构、编辑、持久化、EPUB 回归测试
cargo test --manifest-path src-tauri/Cargo.toml # 桌面协议回归
npm run test:e2e            # 真实浏览器制书流程；本机使用 Chrome
npm run test:books          # 使用本机 test_books/ 中的两本长篇验证导入与导出
```

浏览器回归测试在 CI 中使用 Chromium；本机未安装 Chrome 时可将 `playwright.config.ts` 的 channel 改为已安装的浏览器，或使用 Playwright 提供的 Chromium。

## 使用

1. 导入 TXT 或 EPUB。TXT 支持自动识别 UTF-8、带 BOM 的 UTF-16 和 GB18030，也可指定编码。
2. 在章节列表查看结构。进入「正文编辑」可修改标题、所属卷、正文、顺序，或拆分、合并章节。空格清理先展示修改内容，确认后执行。
3. 选择模板或导入 `.bookloom-style`。在「调整书页」中预览设计，保存风格包用于其他书籍。
4. 在「插图」中导入封面／插图，选择剧情范围和位置，确认使用。修改依据正文后重新审阅。
5. 可在「账户与模型」连接已安装的 Codex CLI，通过官方浏览器登录 ChatGPT 订阅并刷新。在「小说设定」选择截止段落，分析、核对引用并确认候选。艺术选择独立保存。
6. 在「小说设定 → 人物与插图」确认剧情状态和艺术选择，导入、审阅人物主参考。可校正人物身份，设置状态阅读范围，修改艺术选择并保留旧版本；旧图可绑定当前状态重新审阅。可导出当前范围的制作提示词；订阅图片请求仍待真实能力验证。
7. 在「小说设定 → 制作计划」选择章节范围、分析模型和请求／时间上限，确认预留后执行。可加入图片任务，暂停后续提交、核对未知结果或释放预留。已有有效成果直接复用；图片扩大制作前先确认样图。
8. 在「书籍 → 原文更新」选择全书新版或追加文件，核对三方对照、章节匹配和手工修改。可创建增量分析草稿；原始文件和各版来源随项目保存。
9. 在「小说设定 → 地图与关系图」添加有原文依据的名称与连线，拖动或自动布局。核对后保存并插入正文，也可导出 SVG；地图中的画布位置是示意布局，地理坐标保持未知。
10. 点击「制作样章」生成当前章节的实际 EPUB，在 EPUB.js 中阅读。保存 `.bookloom` 项目，或导出完整／指定章节范围的 EPUB。

`⌘/Ctrl+S` 保存项目，`⌘/Ctrl+O` 打开项目。在正文输入框外，`⌘/Ctrl+Z` 撤销本次会话中的上一步编辑。原文对照和逐段恢复不依赖撤销栈。

自动草稿保存在当前应用或浏览器的 IndexedDB，只保留当前一本书。切换书籍前可保存项目；迁移和备份使用 `.bookloom` 文件。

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

`sample_projects/Sigil/` 保存 EPUB 编辑经验参考。产品重点是快速制作精排书，参考范围和处理思路见 [参考项目与真实书籍验证](design/09-reference-and-real-book-tests.md)。这两个本地资料目录与测试成品不进入 Git 提交。

## 当前边界

- 当前完成 P1 的核心功能；macOS／Windows 双平台验收仍需继续。GitHub Actions 已配置两平台构建与浏览器回归，尚未在托管仓库执行。
- EPUB 导入用于正文重新排版。原来的图片、媒体、交互与复杂版式不进入新成品；原始 EPUB 完整保存在项目中，并在导出前提示此限制。不支持 DRM 文件和固定版式的保真转换。
- 已实现 Codex App Server 连接和章节分析审阅；ChatGPT 订阅的真实文本分析已验证。人物状态、导入参考与图片候选的制作流程已实现；真实生图尚未返回图片，连续性实测仍待进行。地图和关系图已支持有据的示意绘图；自动关系整理与艺术背景继续开发。风格包素材打包和小说专属设定仍待实现；图片范围由用户标注，尚无模型语义审阅。
- 首批目标是可重排 EPUB；尚未完成 Apple Books、Kindle 转换及其他实体阅读器的兼容性验收。
- 单个原始文件上限 80 MB；项目上限 160 MB。项目数据和会话撤销当前主要驻留内存，大书的内存与导出耗时还需专项优化。

实现结构与技术取舍见 [基础实施记录](design/08-implementation.md)、[风格与图片实施记录](design/11-style-and-media-implementation.md)、[账户与分析实施记录](design/12-codex-and-analysis-implementation.md)、[人物与图片实施记录](design/13-character-and-image-implementation.md)、[人物校正与状态范围](design/14-identity-and-state-corrections.md)、[制作计划](design/15-production-plans.md)、[原文更新](design/16-source-updates.md) 和 [地图与关系图](design/17-diagrams.md)。项目 v8 自动迁移 v1–v7 文件，每张图片上限 20 MB。源代码采用 MIT 许可证；第三方依赖保留各自许可证。
