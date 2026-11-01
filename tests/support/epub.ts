import JSZip from "jszip";

const xml = (text: string, type: DOMParserSupportedType = "application/xml") =>
  new DOMParser().parseFromString(text, type);
const resolve = (base: string, href: string) =>
  decodeURIComponent(new URL(href, `https://book.invalid/${base}`).pathname)
    .slice(1)
    .split("#")[0];

export type ReadingItem =
  | { type: "block"; id: string; text: string; doc: string }
  | { type: "figure"; id: string; image: string; doc: string };

// An EPUB read the way a reading system does: package, spine, navigation and
// the paragraphs and figures in reading order. Exported paragraphs carry
// `b-<blockId>` and figures `illustration-<id>`, which map them back to the
// project.
export async function readEpub(bytes: Uint8Array | ArrayBuffer) {
  const zip = await JSZip.loadAsync(bytes);
  const string = (path: string) => zip.file(path)?.async("string");
  const container = xml((await string("META-INF/container.xml"))!);
  const opfPath = container
    .getElementsByTagName("rootfile")[0]
    .getAttribute("full-path")!;
  const opf = xml((await string(opfPath))!);
  const manifest = [...opf.getElementsByTagName("item")].map((item) => ({
    id: item.getAttribute("id")!,
    path: resolve(opfPath, item.getAttribute("href")!),
    mediaType: item.getAttribute("media-type")!,
    properties: (item.getAttribute("properties") || "").split(/\s+/),
  }));
  const byId = new Map(manifest.map((item) => [item.id, item]));
  const spine = [...opf.getElementsByTagName("itemref")].map(
    (ref) => byId.get(ref.getAttribute("idref")!)!.path,
  );
  const docs = new Map<string, Document>();
  for (const path of spine)
    docs.set(path, xml((await string(path))!, "application/xhtml+xml"));

  const sequence: ReadingItem[] = [];
  for (const [path, doc] of docs)
    for (const element of doc.querySelectorAll("[id]")) {
      const id = element.getAttribute("id")!;
      if (id.startsWith("b-"))
        sequence.push({
          type: "block",
          id: id.slice(2),
          text: element.textContent || "",
          doc: path,
        });
      else if (id.startsWith("illustration-"))
        sequence.push({
          type: "figure",
          id: id.slice("illustration-".length),
          image: resolve(
            path,
            element.querySelector("img")?.getAttribute("src") || "",
          ),
          doc: path,
        });
    }

  const meta = (name: string) =>
    opf.getElementsByTagNameNS("http://purl.org/dc/elements/1.1/", name)[0]
      ?.textContent || "";
  const navItem = manifest.find((item) => item.properties.includes("nav"));
  const navPath = navItem?.path;
  const nav = navPath ? xml((await string(navPath))!) : undefined;
  const tocNav = nav
    ? [...nav.getElementsByTagName("nav")].find((n) =>
        /\btoc\b/.test(
          n.getAttributeNS("http://www.idpf.org/2007/ops", "type") || "",
        ),
      )
    : undefined;
  const toc = tocNav
    ? [...tocNav.getElementsByTagName("a")].map((a) => ({
        label: (a.textContent || "").trim(),
        path: resolve(navPath!, a.getAttribute("href")!),
        fragment: a.getAttribute("href")!.split("#")[1] || "",
        depth: ancestors(a, "ol") - 1,
      }))
    : [];
  const coverMeta = [...opf.getElementsByTagName("meta")]
    .find((m) => m.getAttribute("name") === "cover")
    ?.getAttribute("content");
  const cover =
    manifest.find((item) => item.properties.includes("cover-image")) ||
    (coverMeta ? byId.get(coverMeta) : undefined);

  return {
    zip,
    opf,
    opfPath,
    manifest,
    spine,
    docs,
    toc,
    cover,
    metadata: {
      title: meta("title"),
      creator: meta("creator"),
      language: meta("language"),
      identifier: meta("identifier"),
    },
    sequence,
    blockIds: sequence.filter((i) => i.type === "block").map((i) => i.id),
    figures: sequence.filter((i) => i.type === "figure"),
    // All text a reader sees in the spine documents.
    text: [...docs.values()]
      .map((doc) => doc.documentElement.textContent || "")
      .join("\n"),
    // Every text file in the archive, for checks that nothing private ships.
    async allText() {
      const files = Object.values(zip.files).filter(
        (f) =>
          !f.dir && !/\.(png|jpe?g|gif|webp|otf|ttf|woff2?)$/i.test(f.name),
      );
      return (await Promise.all(files.map((f) => f.async("string")))).join(
        "\n",
      );
    },
    bytes: (path: string) => zip.file(path)?.async("uint8array"),
    string,
  };
}
export type Epub = Awaited<ReturnType<typeof readEpub>>;

function ancestors(element: Element, tag: string) {
  let count = 0;
  for (let node = element.parentElement; node; node = node.parentElement)
    if (node.localName === tag) count++;
  return count;
}

// The paragraphs on either side of a figure in reading order.
export function figureNeighbours(epub: Epub, illustrationId: string) {
  const index = epub.sequence.findIndex(
    (item) => item.type === "figure" && item.id === illustrationId,
  );
  if (index < 0) return undefined;
  const blockBefore = epub.sequence
    .slice(0, index)
    .reverse()
    .find((item) => item.type === "block");
  const blockAfter = epub.sequence
    .slice(index + 1)
    .find((item) => item.type === "block");
  return { before: blockBefore?.id, after: blockAfter?.id };
}
