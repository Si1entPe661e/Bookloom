# 阅读引擎与 EPUB 兼容

更新：2026-10-23。

用户指出阅读器显示 EPUB 不如 Readest：导入的 EPUB 只剩文字。要求直接沿用 Readest 的阅读设计与体验；随后补充，最终排版的 EPUB 要有普遍兼容性，结合 Calibre 与 Readest 的长处：Readest 前端更好，Calibre 功能更强。Calibre 源码放在 `sample_projects/calibre/`（9.12 版，本机另装有 calibre.app）。

## 阅读引擎

阅读器改用 Readest 的渲染引擎 [foliate-js](https://github.com/readest/foliate-js)（MIT），固定在 Readest 当前使用的提交 `a1319f4`，从 GitHub 压缩包安装。本轮界面与交互按 Readest 的做法重写，没有复制其源码。同日起 Bookloom 改为 AGPL-3.0-or-later，与 Readest 相同，之后可以直接复用 Readest 的代码，复用时保留其版权与许可声明。

- 读者看到的是 EPUB 文件本身。导入的 EPUB 保持出版排版：自带样式、图片、封面、字体、作者、多级目录和注释都按原书显示。TXT 与已经制作过的书（排版方案、模板或风格、已审阅插图或封面、改过的正文）显示 Bookloom 导出的同一个 EPUB，与成品一致。规则见 `src/core/reader-book.ts` 的 `readerEdition`。「创作」与编辑器的预览（`src/components/BookPreview.tsx`）打开同一个 EPUB，使用同一引擎与阅读设置；书的内容变化时才重新生成，任务记录和进度不会触发。
- 沿用 Readest 的阅读方式：单／双页与滚动、页面左右三分之一点击翻页、滚轮翻页、键盘翻页、目录树（卷可折叠、当前章自动展开）、边看边搜的全书搜索、书签、五色高亮及底色／下划线／波浪线三种样式、笔记、注释弹窗、点图查看大图、章节剩余页数与全书进度。
- 阅读设置与 Readest 一致：书籍自带的字体、版式和颜色优先，「覆盖书籍字体」「覆盖版面布局」「覆盖书籍颜色」可改用阅读器设置；另有两端对齐、最大列宽、上下边距、栏间距与翻页动画。夜间类配色会重设页面文字和背景。
- 书页是独立文档，应用随附的霞鹜文楷、Noto 黑体和 Inter 字体规则会写入每一页，断网、未安装这些字体时也能显示。
- 书架显示导入 EPUB 自带的封面；早先加入书架的书在打开书架时补上。

## 阅读位置与笔记

位置、书签和笔记保存 EPUB CFI，并附带所在章节和一小段原文。Bookloom 成品的每个阅读顺序项都带有由章节 ID 生成的固定 ID，新增或删除前面的章节不会让位置错位。CFI 指向的文字对不上（原文修改，或在原书与成品两种显示之间切换）时，按记下的原文在该章内重新找到；找不到的笔记仍留在列表中，标注「正文已修改，找不到原位置」。

旧版阅读器按段落 ID 和字符偏移保存的记录在首次打开时转换，原有书签、高亮和笔记不会丢失。

## 导出兼容（参考 Calibre）

导出不再使用 epub-gen-memory，改由 `src/core/epub-package.ts` 直接打包。原因：Bookloom 原本已在其输出上改写书籍信息、导航、插图和版权声明，而 Calibre 式的兼容处理需要控制文件结构；直接生成也更快，《斗破苍穹》全书导出（含校验）从约 15 秒降到约 5 秒。

参照 Calibre `ebooks/conversion/plugins/epub_output.py`、`oeb/transforms/cover.py` 与 `split.py`，成品是带 EPUB 2 兼容结构的 EPUB 3：

- 同时提供 EPUB 3 导航（含 landmarks）和 NCX；`<guide>` 标出封面、目录与正文起点。
- 有封面时写入 `<meta name="cover">` 和 cover-image，首页是 Calibre 式 SVG 封面页，保持比例。
- 标识符为 `urn:uuid:` 加项目 ID，同一本书多次导出保持一致。
- 超过 260 KB 的章节文件按段落拆分（Adobe RMSDK 的上限），各部分保留外层结构，目录指向第一部分。Bookloom 自身导入时，会把同标题、无标题与目录项的续接文件并回前一章，Calibre 拆分的书同样适用。
- 样式表补上 HTML5 分区元素的块级显示和 CSS 2 的 `page-break-*` 写法，供旧阅读器使用。

## 检查

- `tests/epub-compatibility.test.ts`：封面、guide、标识符、NCX、landmarks、固定阅读顺序 ID、拆分与重新导入、阅读用副本只含已审阅插图；本机装有 Calibre 时运行其 Check Book（`calibre-debug`），要求零问题。
- `tests/reader.test.ts`、`tests/library.test.ts`：设置与 Readest 默认值、损坏记录的保留、旧记录转换、跨版本重新定位、显示规则、书架封面。
- `tests/browser/reader.spec.ts`：原书样式／图片／封面／作者／多级目录、注释弹窗、成品的翻页／目录／搜索／书签／配色／刷新恢复、滚动模式、高亮与笔记、原书高亮在制作后重新定位、窄屏；`reader-fonts.spec.ts` 检查书页内的随附字体；`reader-realbooks.spec.ts` 用三部真实长篇检查打开、跳到末章、书签与刷新恢复。

修复期间发现并补了回归：

- foliate-js 在目标章未加载时会保留隔一章的旧视图，经目录跳过一章后向前翻页，会显示更早一章的结尾。用 patch-package 修正（`patches/`），修正前该浏览器回归失败。最新的 foliate-js 仍有此问题，适合报给上游。
- foliate-js 报告的阅读比例可能略大于 1，旧的记录校验会因此丢掉整条位置。现在限制在 0–1 之间。
- 兼容样式中的块级显示曾让隐藏的 landmarks 列表出现在书页上，已补 `[hidden]` 规则。

## 当前边界

- 一章短于一屏时，双页中会同时显示上一章结尾，页眉按屏幕起点显示上一章标题，这是 foliate-js 连续排版的行为，Readest 相同。
- 阅读器只开 EPUB 与 TXT；PDF 等格式未接入。
- 导入 EPUB 一旦有制作内容即显示成品，成品仍按 Bookloom 导入的文字重排，原书图片不进入成品。
- 本机没有 EPUBCheck，本轮只运行了 Calibre Check Book；`npm run validate:epub` 仍可在装有 EPUBCheck 时使用。
