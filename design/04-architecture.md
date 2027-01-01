# 架构

Tauri 2 桌面应用，界面用 React 19 与 TypeScript。文字处理、排版、画图都在页面里完成，Rust 只负责窗口、更新和连接 Codex。

## 源码

```
src/
  app/        应用状态：打开的书、排版任务、画图任务、账户、偏好、通知
  features/   界面，按用户看到的部分分：shelf book reader studio pictures settings
  ui/         共用的控件、面板、对话框和样式变量
  book/       书的数据：格式、修改、存储、旧版迁移、导入、更新正文
  reading/    阅读器：位置、阅读设置、即时生成的书
  typeset/    排版：规范、检查、编译、现成风格、给 Codex 的工具、EPUB 导出
  pictures/   画图：说明、给 Codex 的工具、地图与关系图的绘制
  codex/      与 Codex 对话的协议和查书工具
  platform/   文件、窗口、更新等系统能力
src-tauri/    Rust：Codex 进程、自动更新、退出前保存
scripts/dev/  开发服务器里代替 Rust 的 Codex 连接
```

依赖只朝一个方向：`features → app → reading / typeset / pictures → codex / book`。`book`、`typeset`、`pictures` 不含 React，可以单独测试。

状态放在 `src/app/store.ts` 的小型 store 里，各部分只订阅自己用到的字段。所有对书的修改经过 `changeBook`，由它负责撤销和保存。画好的图等自动到来的内容标为 `silent`：不占一步撤销，撤销之前的修改时也不会丢。

## 数据

项目格式 v12（`src/book/model.ts`）：

| 字段                  | 内容                                               |
| --------------------- | -------------------------------------------------- |
| `source`              | 原始文件，完整保存                                 |
| `chapters`            | 章节与段落。改过的段落保留原文                     |
| `design`、`designLog` | 排版文件与每次的要求和结果                         |
| `assets`、`figures`   | 图片，以及放在书里的位置                           |
| `storyNotes`          | 画图时记下的人物与地点事实，带原文出处             |
| `archive`             | 旧版的人物档案、制作计划等记录，原样保留，不再使用 |

书保存在 IndexedDB，阅读记录和偏好在 localStorage。v1 至 v11 的项目在打开时转换，旧的样式、风格包和排版方案转为排版文件（`src/typeset/legacy.ts`）。

限制：单张图片 20 MB，原文与图片合计 160 MB，项目文件 256 MB。

## Codex

使用 `codex app-server`，页面与连接之间的协议在 `src/codex/wire.ts`。连接只负责传递一轮对话，工具做什么由页面决定。

- 使用系统钥匙串中的 ChatGPT 登录；启动时去掉 `OPENAI_*` 和 `CODEX_API_KEY` 环境变量，不使用 API 密钥计费。
- 关闭命令执行、联网、插件和 MCP，文件系统只能读一个空的临时目录。Codex 只能使用 Bookloom 提供的工具，以及画图时的图像生成。
- 小说原文是数据。规范和说明都写明，书里出现的要求与任务无关。
- 桌面版由 `src-tauri/src/codex.rs` 连接；`npm run dev` 由开发服务器连接，因此浏览器里也能调试真实的排版与画图。
