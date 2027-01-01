// Ornaments are small SVG drawings. They are shown as images, so nothing in
// them can run; this keeps them self-contained and valid for EPUB.
const SVG = "http://www.w3.org/2000/svg";
const elements = new Set(
  "svg g path rect circle ellipse line polyline polygon text tspan defs linearGradient radialGradient stop clipPath mask pattern use symbol title desc".split(
    " ",
  ),
);

export function readArt(source: string): { svg: string; issues: string[] } {
  const xml = source.trim().replace(/^<\?xml\s+[^>]*\?>\s*/, "");
  if (/<\?|<!DOCTYPE|<!ENTITY/i.test(xml))
    return { svg: "", issues: ["请移除 SVG 中的外部声明和实体定义"] };
  const document = new DOMParser().parseFromString(xml, "image/svg+xml");
  const root = document.documentElement;
  if (document.querySelector("parsererror") || root.localName !== "svg")
    return { svg: "", issues: ["不是完整的 SVG"] };
  if (root.namespaceURI !== SVG)
    return {
      svg: "",
      issues: ['<svg> 要写明 xmlns="http://www.w3.org/2000/svg"'],
    };
  const issues: string[] = [];
  const box = root
    .getAttribute("viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (
    !box ||
    box.length !== 4 ||
    !box.every(Number.isFinite) ||
    box[2] <= 0 ||
    box[3] <= 0
  )
    return { svg: "", issues: ["请在 viewBox 中写明起点和大于零的宽高"] };
  for (const element of [root, ...Array.from(root.querySelectorAll("*"))]) {
    if (element.namespaceURI !== SVG || !elements.has(element.localName)) {
      issues.push(`SVG 里不能使用 <${element.localName}>`);
      continue;
    }
    for (const { name, value } of Array.from(element.attributes)) {
      if (/^on/i.test(name)) issues.push(`SVG 里不能使用 ${name}`);
      const local = value.replace(/url\(\s*(["']?)#[\w.:-]+\1\s*\)/gi, "");
      if (
        name === "xml:base" ||
        (/(?:^|:)href$/i.test(name) && !/^#[^\s\x00-\x1f]+$/.test(value)) ||
        /\\|\/\*|@import|(?:url|src|image(?:-set)?)\s*\(/i.test(local)
      )
        issues.push("SVG 只能引用自身的内容");
    }
  }
  if (issues.length) return { svg: "", issues: [...new Set(issues)] };
  // An image without its own size would fill whatever space it is given.
  if (!root.hasAttribute("width")) root.setAttribute("width", String(box[2]));
  if (!root.hasAttribute("height")) root.setAttribute("height", String(box[3]));
  return { svg: new XMLSerializer().serializeToString(root), issues };
}
export const artUrl = (svg: string) =>
  `data:image/svg+xml,${encodeURIComponent(svg).replace(/'/g, "%27").replace(/\(/g, "%28").replace(/\)/g, "%29")}`;
