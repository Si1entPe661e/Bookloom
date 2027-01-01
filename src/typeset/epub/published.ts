import JSZip from "jszip";
import type { Book } from "../../book/model";

const DC = "http://purl.org/dc/elements/1.1/";
const text = (element?: Element) =>
  element?.textContent?.replace(/\s+/g, " ").trim() ?? "";
const directory = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);
const suffix = { "image/png": "png", "image/jpeg": "jpg" } as Record<
  string,
  string
>;

// An EPUB that is read as it was published leaves the same way. Only the title,
// the author and the cover can differ, and those are written into its package.
export async function exportPublished({ project, source, pictures }: Book) {
  const cover = project.assets.find((asset) => asset.id === project.coverId);
  const newCover = cover && cover.origin !== "book" ? cover : undefined;
  const zip = await JSZip.loadAsync(source);
  const read = async (path: string) =>
    new DOMParser().parseFromString(
      (await zip.file(path)?.async("string")) ?? "",
      "application/xml",
    );
  const container = await read("META-INF/container.xml");
  const path = container
    .getElementsByTagNameNS("*", "rootfile")[0]
    ?.getAttribute("full-path");
  if (!path) return source;
  const opf = await read(path);
  const metadata = opf.getElementsByTagNameNS("*", "metadata")[0];
  const manifest = opf.getElementsByTagNameNS("*", "manifest")[0];
  if (!metadata || !manifest) return source;

  let changed = false;
  for (const [name, value] of [
    ["title", project.title],
    ["creator", project.author],
  ]) {
    const [element] = metadata.getElementsByTagNameNS(DC, name);
    if (text(element) === value.trim() || (!element && !value.trim())) continue;
    changed = true;
    if (!value.trim()) element.remove();
    else if (element) element.textContent = value.trim();
    else
      metadata.append(
        Object.assign(opf.createElementNS(DC, "dc:" + name), {
          textContent: value.trim(),
        }),
      );
  }
  if (newCover && pictures[newCover.id]) {
    changed = true;
    const items = [...manifest.children];
    const metas = [...metadata.children].filter(
      (element) => element.getAttribute("name") === "cover",
    );
    for (const item of items) {
      const rest = (item.getAttribute("properties") ?? "")
        .split(/\s+/)
        .filter((property) => property && property !== "cover-image");
      if (rest.length) item.setAttribute("properties", rest.join(" "));
      else item.removeAttribute("properties");
    }
    metas.forEach((meta) => meta.remove());
    const id = "bookloom-cover";
    const href = `${id}.${suffix[newCover.mime] ?? "img"}`;
    items.find((item) => item.id === id)?.remove();
    const item = opf.createElementNS(manifest.namespaceURI, "item");
    item.setAttribute("id", id);
    item.setAttribute("href", href);
    item.setAttribute("media-type", newCover.mime);
    if (opf.documentElement.getAttribute("version")?.startsWith("3"))
      item.setAttribute("properties", "cover-image");
    manifest.append(item);
    const meta = opf.createElementNS(metadata.namespaceURI, "meta");
    meta.setAttribute("name", "cover");
    meta.setAttribute("content", id);
    metadata.append(meta);
    zip.file(directory(path) + href, pictures[newCover.id], {
      compression: "STORE",
    });
  }
  if (!changed) return source;
  const body = new XMLSerializer().serializeToString(opf.documentElement);
  zip.file(path, `<?xml version="1.0" encoding="utf-8"?>\n${body}`);
  const mimetype = await zip.file("mimetype")?.async("string");
  // The mimetype has to stay the first entry, uncompressed.
  const next = new JSZip();
  next.file("mimetype", mimetype ?? "application/epub+zip", {
    compression: "STORE",
  });
  for (const [name, file] of Object.entries(zip.files))
    if (name !== "mimetype" && !file.dir)
      next.file(name, await file.async("uint8array"));
  return next.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
