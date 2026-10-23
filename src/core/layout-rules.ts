// Reference material sent to the model with every layout request. It is the
// model's typesetting knowledge for this task, not code Bookloom executes.
export const LAYOUT_MARKUP = `Bookloom 生成的页面结构（样式表只能使用这些类名和元素）：

扉页
<section class="bl-title-page" epub:type="titlepage">
  <h1 class="bl-book-title">书名</h1>
  <p class="bl-book-author">作者行</p>
</section>

内容简介（书前介绍）
<section class="bl-intro">
  <h1 class="bl-intro-title">内容简介</h1>
  <p>正文段落</p>
</section>

卷首页（每卷一页；嵌套的卷还带 bl-volume-level-2、-3）
<section class="bl-volume-page bl-volume-level-1">
  <h1 class="bl-volume-title"><span class="bl-volume-label">第一卷</span> <span class="bl-volume-name">卷名</span></h1>
  <p>卷首原有的介绍文字（可能没有）</p>
</section>

章节
<section class="bl-chapter">
  <h1 class="bl-chapter-title bl-two-line"><span class="bl-chapter-label">第一章</span> <span class="bl-chapter-name">章名</span></h1>
  <p class="bl-ornament">装饰符号（可能没有）</p>
  <p>正文段落</p>
  <h2 class="bl-subheading">章内小标题</h2>
  <p class="bl-scene-break">* * *</p>
  <p class="bl-end">完</p>
</section>

说明：
- 标题不能拆分时只有 bl-chapter-name（或 bl-volume-name）。不分两行时 h1 带 bl-one-line，而不是 bl-two-line。
- Bookloom 已提供结构样式：扉页和卷首页单独成页，bl-two-line 中的两个 span 各占一行，插图 figure 的尺寸。样式表只需负责视觉。
- 读者会在阅读器中调整字号、行距和夜间模式。`;

export const LAYOUT_RULES = `中文小说电子书精排规则：

一、正文
- 正文用宋体类衬线字体，font-family 写完整回退：Songti SC, STSong, SimSun, "Noto Serif CJK SC", "Source Han Serif SC", serif。
- 两端对齐（text-align: justify），首行缩进 2em，行高 1.6–1.9，段间距 0–0.4em。
- TXT 用全角空格表示缩进。缩进交给 CSS：leadingSpaces 选 remove。只有原文缩进有特殊含义时才选 keep。
- 不固定正文字号，不用 px，尺寸用 em 或 %。body 外边距很小或不写，留给阅读器。
- 正文段落不设背景色，文字颜色用深灰而不是纯黑；不要让正文在夜间模式下不可读。

二、标题层级
- 章节标题与正文用不同字体区分，常见做法：标题用楷体（Kaiti SC, STKaiti, KaiTi, "Noto Serif CJK SC", serif）或黑体（PingFang SC, "Heiti SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif）。
- 分两行时，序号（bl-chapter-label）小而轻，可加字距；章名（bl-chapter-name）更大、可用强调色。章名不超过 1.6em。
- 标题上方留 2–4em，下方 1–2em；居中或左对齐，全书一致。
- 全书只用一种强调色，另配一种弱化色。颜色与书的气质相符，例如古风用深红、黛蓝；科幻用冷蓝灰；悬疑用暗红或炭灰。

三、卷首页与扉页
- 扉页和卷首页单独成页，主体放在页面中上部（给 .bl-title-page、.bl-volume-page 设 margin-top 约 25%–35%）。卷序号小、卷名大，可用细线、字距或边框表现层次。
- 卷首页里来自原文的段落（.bl-volume-page p，常见的是卷名、题记或卷首语）居中、不缩进，字号略小，与卷标题保持同一视觉中心。
- 嵌套卷（如部→集）用 bl-volume-level-2 降低一级视觉强度。
- 扉页：书名大而醒目，作者行较小，例如“天蚕土豆 著”。作者行必须使用给定的作者名，不能编造；作者未知时留空。
- author：书开头明确写出的作者名，例如“作者：周澜”中的“周澜”；没有写明时留空。给定作者为空时，Bookloom 会用它补全作者。
- 卷首页、扉页可以设置浅色或深色底，但要同时设置文字颜色。

四、内容简介
- TXT 开头、第一章之前的文字通常是书名、作者和简介。简介单独成页，标题如“内容简介”。
- 只有 front.title 是占位的“正文”时才另起标题；开头部分已有标题（如“制作说明”“内容介绍”）时，heading 沿用原标题。
- 与扉页重复的书名、作者行放进 omitBlockIds（只能是与扉页内容相同的行），其余文字全部保留。
- 若开头其实是正文，不当作简介：intro.chapterId 为 null。

五、书末
- 只有故事已完结时才加结束标记：最后的章名出现“大结局”“完本”“终章”“尾声”“全书完”等，或最后几段明显是全书结尾。连载中的书不加。
- 结束标记放在最后一个正文章节之后；后记、完本感言、番外之前。原文已有“全书完”“（完）”之类的行时不重复添加。
- 文字简短，如“完”“全书完”“·完·”。

六、装饰
- 章名下可放一个小装饰符号（如 ✦ ❦ ◆ · ），或不用。不用表情符号，不堆砌。
- 场景分隔（bl-scene-break）居中、浅色、留白。

七、兼容
- 只用 CSS2.1 与常见 CSS3 属性。不用 position、float 布局、flex、grid，不依赖多看等阅读器私有属性。
- 不引用任何外部资源：不用 url()、@import、@font-face。
- 不得隐藏或改写正文：不用 display:none、visibility:hidden、透明文字、零字号；content 只用于 ::before 和 ::after 的装饰。

八、拆分标题
- headings.pattern 是 JavaScript 正则表达式（u 模式），用命名分组 label 和 name 匹配章节标题，例如 ^(?<label>第[〇零一二三四五六七八九十百千万两\\d]+[章回节])\\s*(?<name>.*)$。
- 用给出的章节标题检查：label 与 name 拼起来（不计空格）必须等于原标题。无法拆分的标题保持一行。
- volumes.pattern 同理，拆分卷名中的序号与名称。没有序号时用 null。`;
