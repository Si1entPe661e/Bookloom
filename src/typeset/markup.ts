// The HTML a design may use, and the templates written with it.

export const escapeXml = (text: string) =>
  text
    // Characters XML cannot hold.
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu, "")
    .replace(
      /[&<>"]/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!,
    );

const XHTML = "http://www.w3.org/1999/xhtml";
const EPUB = "http://www.idpf.org/2007/ops";

const elements = new Set(
  "section div header footer h1 h2 h3 h4 h5 h6 p span em strong b i u small br hr img figure figcaption blockquote ul ol li table tbody tr td ruby rt rp sup sub".split(
    " ",
  ),
);
export const className = /^-?[_a-zA-Z\u4e00-\u9fff][\w\u4e00-\u9fff-]*$/;

export const artPath = /^art\/[a-z0-9][a-z0-9-]{0,40}\.svg$/;

// Parses a piece of design markup and reports what is not allowed in it.
export function readMarkup(source: string): {
  root: Element | null;
  issues: string[];
  art: string[];
} {
  const issues: string[] = [];
  const art = new Set<string>();
  // These XML constructs are interpreted differently by HTML previews.
  if (/<\?|<!\[CDATA\[|<!DOCTYPE|<!---?>/i.test(source))
    return { root: null, issues: ["请只写页面元素和文字"], art: [] };
  const document = new DOMParser().parseFromString(
    `<body xmlns="${XHTML}" xmlns:epub="${EPUB}">${source.replace(/&nbsp;/g, "&#160;")}</body>`,
    "application/xhtml+xml",
  );
  const broken = document.querySelector("parsererror");
  if (broken)
    return {
      root: null,
      issues: [
        `不是完整的 XHTML（标签要闭合，<br/> <img/> <hr/> 要自闭合）：${(broken.textContent || "").replace(/\s+/g, " ").slice(0, 160)}`,
      ],
      art: [],
    };
  for (const element of Array.from(
    document.documentElement.querySelectorAll("*"),
  )) {
    const tag = element.localName;
    if (element.namespaceURI !== XHTML || !elements.has(tag)) {
      issues.push(
        tag === "svg"
          ? "不能直接写 <svg>，请放进 art/名称.svg 后用 <img> 引用"
          : `不能使用 <${tag}>`,
      );
      continue;
    }
    for (const attribute of Array.from(element.attributes)) {
      const { name, value } = attribute;
      if (name === "class") {
        for (const item of value.split(/\s+/).filter(Boolean))
          if (!className.test(item)) issues.push(`类名“${item}”无效`);
      } else if (name === "src" && tag === "img") {
        if (artPath.test(value)) art.add(value);
        else issues.push(`图片只能引用 art/ 下的 SVG：${value.slice(0, 80)}`);
      } else if (
        ![
          "alt",
          "lang",
          "xml:lang",
          "epub:type",
          "aria-hidden",
          "colspan",
          "rowspan",
        ].includes(name) &&
        !name.startsWith("xmlns")
      )
        issues.push(`<${tag}> 不能带属性 ${name}`);
    }
    if (tag === "img" && !element.hasAttribute("src"))
      issues.push("<img> 缺少 src");
    if (["img", "br", "hr"].includes(tag) && element.hasChildNodes())
      issues.push(`<${tag}> 里不能放内容，请写成 <${tag}/>`);
    if (tag === "img" && !element.hasAttribute("alt"))
      element.setAttribute("alt", "");
  }
  return { root: document.documentElement, issues, art: [...art] };
}
export function innerMarkup(root: Element) {
  // Keep namespace declarations on the wrapper and leave literal text alone.
  const xml = new XMLSerializer().serializeToString(root);
  return xml.slice(xml.indexOf(">") + 1, xml.lastIndexOf("</"));
}

// {{name}} shows a value, {{#name}}…{{/name}} shows its content only when the
// value is there, {{^name}}…{{/name}} only when it is not.
export const slots = [
  "title",
  "label",
  "name",
  "number",
  "book",
  "author",
  "volume",
  "volume.label",
  "volume.name",
  "volume.number",
  "picture",
  "content",
] as const;
export type Slot = (typeof slots)[number];
// Already markup, everything else is text.
const markupSlots = new Set<Slot>(["picture", "content"]);

type Part =
  | { type: "text"; html: string }
  | { type: "slot"; slot: Slot }
  | { type: "when"; slot: Slot; present: boolean; parts: Part[] };
export interface Template {
  parts: Part[];
  slots: Set<Slot>;
}

const token = /\{\{\s*([#^/]?)\s*([a-z.]+)\s*\}\}/g;

export function readTemplate(source: string): {
  template: Template | null;
  issues: string[];
  art: string[];
} {
  const { root, issues, art } = readMarkup(source);
  if (!root) return { template: null, issues, art };
  const used = new Set<Slot>();
  let contents = 0;
  for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
    for (const attribute of Array.from(element.attributes))
      if (attribute.value.includes("{{"))
        issues.push("{{…}} 只能写在文字位置，不能写在属性里");
    // A condition has to open and close inside the same element, or leaving it
    // out would break the markup.
    const open: string[] = [];
    for (const node of Array.from(element.childNodes)) {
      const text = node.nodeValue || "";
      if (node.nodeType !== 3) {
        if (text.includes("{{")) issues.push("注释里不能使用 {{…}}");
        continue;
      }
      for (const [, sign, name] of text.matchAll(token)) {
        if (!(slots as readonly string[]).includes(name)) {
          issues.push(`没有名为 {{${name}}} 的内容`);
          continue;
        }
        const slot = name as Slot;
        if (sign === "/") {
          if (open.pop() !== name) issues.push(`{{/${name}}} 没有对应的开头`);
          continue;
        }
        if (sign) {
          open.push(name);
          continue;
        }
        used.add(slot);
        if (slot === "content") contents++;
        if (
          markupSlots.has(slot) &&
          !["section", "div"].includes(element.localName)
        )
          issues.push(`{{${name}}} 要直接放在 section 或 div 里`);
        if (slot === "content" && element.closest('[aria-hidden="true" i]'))
          issues.push("请移除正文外层的 aria-hidden");
      }
      if (/\{\{|\}\}/.test(text.replace(token, "")))
        issues.push(`{{…}} 写法有误：${text.trim().slice(0, 60)}`);
    }
    for (const name of open)
      issues.push(`{{#${name}}} 要在同一个元素里用 {{/${name}}} 结束`);
  }
  if (contents > 1) issues.push("{{content}} 只能出现一次");
  if (issues.length) return { template: null, issues, art };
  const template = { parts: parts(innerMarkup(root), issues), slots: used };
  return { template: issues.length ? null : template, issues, art };
}
function parts(html: string, issues: string[]): Part[] {
  const top: Part[] = [];
  const stack: Part[][] = [top];
  let last = 0;
  for (const match of html.matchAll(token)) {
    const [whole, sign, name] = match;
    const before = html.slice(last, match.index);
    if (before) stack.at(-1)!.push({ type: "text", html: before });
    last = match.index + whole.length;
    if (sign === "/") stack.pop();
    else if (sign) {
      if (stack.length > 100) {
        issues.push("条件嵌套过深，请减少到 100 层以内");
        return [];
      }
      const inner: Part[] = [];
      stack.at(-1)!.push({
        type: "when",
        slot: name as Slot,
        present: sign === "#",
        parts: inner,
      });
      stack.push(inner);
    } else {
      if (name === "content" && stack.length > 1)
        issues.push("请把 {{content}} 放在条件之外，确保正文始终显示");
      stack.at(-1)!.push({ type: "slot", slot: name as Slot });
    }
  }
  if (last < html.length) top.push({ type: "text", html: html.slice(last) });
  return top;
}
export type SlotValues = Partial<Record<Slot, string>>;
export function fillTemplate(template: Template, values: SlotValues): string {
  const render = (list: Part[]): string =>
    list
      .map((part) => {
        if (part.type === "text") return part.html;
        const value = values[part.slot] || "";
        if (part.type === "when")
          return !!value.trim() === part.present ? render(part.parts) : "";
        return markupSlots.has(part.slot) ? value : escapeXml(value);
      })
      .join("");
  return render(template.parts);
}
