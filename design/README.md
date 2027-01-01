# Bookloom 设计文档

版本：1.0 · 更新：2026-12-31

Bookloom 是开源的桌面小说软件，有两件事：**阅读**和**排版**。打开 TXT 或 EPUB 就能读；想换一种样子，用一句话告诉 Codex，它按 Bookloom 的排版规范修改这本书。读到一半，也可以让它把眼前的局势画成地图。

| 文档                                        | 内容                                  |
| ------------------------------------------- | ------------------------------------- |
| [产品](01-product.md)                       | 定位、两个主要功能、取舍原则          |
| [阅读](02-reading.md)                       | 书页、位置、笔记、阅读设置            |
| [排版](03-typesetting.md)                   | 排版文件、给 Codex 的规范与约束、导出 |
| [架构](04-architecture.md)                  | 源码结构、数据、Codex 连接            |
| [画图](05-pictures.md)                      | 地图、关系图、插图，以及不剧透的做法  |
| [界面](06-interface.md)                     | 布局、动效、流畅度、文案              |
| [决策记录](07-roadmap-and-decisions.md)     | 用户已确认的事项与待定问题            |
| [安装包与更新](08-release-and-updates.md)   | 打包、自动更新                        |
| [测试](09-reference-and-real-book-tests.md) | 真实小说、参考项目、各类测试的写法    |
| [导入](10-import.md)                        | TXT 与 EPUB 的章节识别                |
| [早期记录](history/README.md)               | 0.1 至 0.2 各版的设计与实施记录       |

给 Codex 看的两份说明随源码维护，是产品的一部分：排版规范 [`src/typeset/SPEC.md`](../src/typeset/SPEC.md)，画图说明 [`src/pictures/GUIDE.md`](../src/pictures/GUIDE.md)。
