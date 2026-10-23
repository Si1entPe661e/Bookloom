# 参考项目与真实书籍验证

记录日期：2026-10-03。

## 用户确认的范围

Bookloom 的主要目标是让用户快速获得一本精排书。`sample_projects/Sigil/` 是 AI 和开发实施的 EPUB 经验参考，帮助判断哪些结构、文本、目录和排版问题可以修订。它不表示需要复刻 Sigil 的通用编辑器功能。

主流程继续围绕导入、结构检查、选择模板、制作样章、审阅和导出组织。源码、CSS 和资源清单的通用编辑工作台不属于当前实施范围。后续 AI 提出修订时，应给出问题位置、原文依据和可审阅的修改，用户接受后再应用；原文与艺术设定仍分别保存。

## Sigil 的借鉴点

本轮查看了本地源码，参考其处理思路，继续复用 Bookloom 已接入的 EPUB.js、JSZip 和导出引擎。

| 参考位置 | 处理思路 | Bookloom 的落实方式 |
| --- | --- | --- |
| [ImportTXT.cpp](../sample_projects/Sigil/src/Importers/ImportTXT.cpp) | 文本转段落与安全转义；导入后建立导航资源 | 按真实 TXT 的卷章结构识别，保留解码原文位置；导出统一 XHTML 和目录 |
| [Headings.h](../sample_projects/Sigil/src/BookManipulation/Headings.h)、[NavProcessor.h](../sample_projects/Sigil/src/ResourceObjects/NavProcessor.h) | 标题、标题属性、层级、资源路径和锚点共同描述目录 | 通过 EPUB.js 读取 EPUB 2 NCX／EPUB 3 导航，以锚点拆分同文件中的多章；保留章内小节及原始顺序 |
| [ImportEPUB.cpp](../sample_projects/Sigil/src/Importers/ImportEPUB.cpp) | 导入时检查资源、结构和修复结果，并记录具体问题 | 缺失目录锚点产生提示，保留全部可提取正文；遇到无法读取的正文拒绝导入，不默默跳过 |
| [CleanSource.h](../sample_projects/Sigil/src/BookManipulation/CleanSource.h) | 区分结构修复、XML 检查和格式整理 | 文本清理先展示差异，可撤销、可恢复；内容纠错和自动结构修复需要独立审阅 |
| [README.md](../sample_projects/Sigil/README.md) 的 Checkpoint Compare、Validation 示例 | 比较修订前后与校验成品 | 原文对照、稳定内容位置和导出快照；完整性测试与独立 EPUBCheck 分开运行 |

参考源码保留自身许可证，本轮没有复制 Sigil 的实现代码。

## 真实测试输入

这两个目录作为本机参考资料使用，由 `.gitignore` 排除。测试不会修改原始小说，也不会把它们打包进应用。

| 输入 | 观察到的结构 | 验证重点 |
| --- | --- | --- |
| `test_books/斗破苍穹.txt` | GB18030，10,781,475 字节；1,648 个以“正文”开头的编号章名，部分带问号或叹号；另有书前介绍 | 编码、章名识别、排除叙述句误识别、每个非空原文行及原文位置 |
| `test_books/无限恐怖 (zhttty).epub` | EPUB 2，7,042,560 字节；80 个 spine 文件、818 个目录条目；多章共享 XHTML，通过锚点导航；24,593 个非空原文段落元素 | 原目录、嵌套标题、目录相对路径、同文件拆章、隐藏标题属性、段落与源媒体提示 |
| `test_books/晚明.epub` | EPUB 2，9,543,778 字节；583 个 spine 文件，卷→章两级目录；12 张图片、5 个内嵌字体、114 条多看弹出注释 | 精排成品参考：卷首页、章首题图、标题层级、引文与注释样式 |

前两者中，TXT 导入为书前介绍加 1,648 章，共 1,649 项；无限恐怖依据 818 个原目录条目整理。制作说明、版权信息、卷首、后记等原始内容都保留，删除需要用户明确操作。

开发模式下，书架「添加书籍」菜单和创作欢迎页列出 `test_books/` 中的 TXT／EPUB，可直接打开；该入口由开发服务器提供，发布版本不包含，也不打包这些文件。原先内置的示例小说已移除，其短文本只作为 CI 测试数据保留在 `tests/fixtures/novel.ts`。

## 自动化验证

日常回归使用自建的精简数据，覆盖真实书籍暴露的模式，不复制小说正文到测试代码中：

- TXT 的“正文”前缀、章名末尾标点、叙述句误识别与原始标题。
- EPUB 2／3 的多章同文件、目录相对路径、编码锚点、空标题的 `title` 属性与章内小节。
- 目录锚点缺失时保留正文并报告问题。
- 标题中的 `<br>` 和空格不产生重复章名；原始标题仍单独保留。
- 切换视图和面板时复用字数统计，进度更新不重新扫描上一部书的全文。

本机完整测试：

```sh
npm run test:books
npm run validate:epub -- /absolute/path/to/epubcheck.jar output/real-books
```

`tests/real-books.test.ts` 核对 TXT 全部非空原文行与位置、EPUB 全部原目录条目与段落顺序，分别导出全书和样章，再重新导入核对正文哈希。生成的四个 EPUB 和统计位于 `output/real-books/`；测试未开启时不会读取本地书籍。统计只记录文件指纹、数量、大小、耗时和正文哈希。

## 本轮实测

- 26 项日常回归和 2 项真实长篇完整测试通过；TypeScript 与前端构建通过。
- TXT 导入 1,649 项、79,671 个正文段落；EPUB 导入 818 项、24,622 个正文块。原始文件长度与 SHA-256 一致，全部测试范围的导出正文重新导入后哈希一致。
- 两本书的全书／样章共四个文件使用 EPUBCheck 5.4.0 的 `--failonwarnings` 检查，零错误、零警告。
- 4 项 Chrome 制书流程回归通过；另外实际查看了真实 TXT／EPUB 的阅读工作区和 EPUB.js 样章。字数缓存修正后，本机一次 TXT → EPUB 切换导入约 8.6 秒；这是单次实测，不作为跨设备性能保证。
- macOS release 应用已更新打包；Windows、系统文件对话框和目标阅读器的验收仍待完成。

完整测试验证可重排正文，原 EPUB 中的图片、字体、复杂装饰和交互仍只保留在项目原始文件中，尚未进入重新排版成品。通过 EPUBCheck 也不能代替目标阅读器实测。

## Readest 阅读参考（2026-10-15）

用户要求以 Readest 的设计和美学作为阅读前端的主要依据。仓库已克隆到 `sample_projects/Readest/`。本轮查看阅读截图、书架和阅读工具栏、目录／笔记／书签侧栏与排版设置，按相近布局实现本项目组件，继续复用既有解析与持久化依赖。阅读范围、数据存储与回归检查见 [阅读器与本地书架](18-reader-and-library.md)。
