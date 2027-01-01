# 测试

## 真实小说

`test_books/` 是本机的真实小说，不进入 Git，也不打包。没有这些文件时相关测试自动跳过。

| 文件                            | 特点                                        | 用来验证                     |
| ------------------------------- | ------------------------------------------- | ---------------------------- |
| `斗破苍穹.txt`                  | GB18030，10.8 MB，1,649 章                  | 编码、章名识别、长篇的流畅度 |
| `晚明.txt`                      | 575 章，有卷名、小节和无编号的标题          | 按书的习惯识别标题           |
| `晚明.epub`                     | EPUB 2，卷与章两级目录，12 张图片，弹出注释 | 原版显示、重新排版后保留图片 |
| `无限恐怖 (zhttty).txt` `.epub` | 部、卷、章三级；多章共用一个文件            | 目录锚点、层级、拆章         |

手动检查也用这些书，不用示例小说。开发服务器的书架在「＋」菜单里列出它们。检查后不要留在用户自己的书架上。

## 运行

```sh
npm run check        # 类型检查、单元测试、构建
npm run test:e2e     # 浏览器流程，无界面运行
npm run test:books   # 只跑真实小说
cargo test --manifest-path src-tauri/Cargo.toml
```

`BOOKLOOM_E2E_PORT` 可以另起端口，不影响正在使用的开发服务器。检查尽量用无界面的浏览器完成；确实要看桌面应用时，用单独的应用标识构建一份，避免碰到用户的书架：

```sh
npx tauri build --debug --bundles app --config '{"identifier":"studio.bookloom.review","productName":"Bookloom Review"}'
```

## 写法

- 针对业务规则和数据，不比对界面文案、提示词措辞、CSS 类名和具体标签。
- 每个修复都要有能在修复前失败的测试。
- 真实模型的结果不进入自动测试。浏览器测试用 `tests/browser/app.ts` 的 `fakeCodex` 代替 Codex：它按脚本调用工具，工具本身是真的。
- 防剧透：检查给出的内容只含读到的位置之前的文字，位置无法确定时拒绝。
- 导出：重新打开成品，与书中正文逐段比较。

| 目录             | 内容                                         |
| ---------------- | -------------------------------------------- |
| `tests/book`     | 导入、修改、更新正文、存储、旧版迁移         |
| `tests/typeset`  | 排版文件的检查、编译、现成风格、EPUB         |
| `tests/reading`  | 位置、阅读设置、记录不丢失                   |
| `tests/pictures` | 地图与关系图的检查与绘制、阅读范围           |
| `tests/codex`    | 查书工具与连接                               |
| `tests/app`      | 撤销与保存、插图进出书                       |
| `tests/browser`  | 阅读、排版、Codex 三条流程，以及长篇的流畅度 |

## EPUB 规范检查

导出时应用自己检查正文、目录和资源。独立检查使用 [W3C EPUBCheck](https://github.com/w3c/epubcheck)，需要 Java；CI 会自动下载运行。

```sh
npm run fixtures
npm run validate:epub -- /path/to/epubcheck.jar
```

`fixtures` 用每种现成风格各导出一本带封面和插图的书。本机装有 Calibre 时，单元测试还会运行它的 Check Book。

## 参考项目

`sample_projects/` 是本机的参考源码，不进入 Git：Sigil（EPUB 结构、目录与校验）、Readest（阅读体验）、Calibre（兼容各种阅读器的输出）。参考其思路，复用代码时保留原许可证。通用的 EPUB 编辑器功能不是本项目的目标。
