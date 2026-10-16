import JSZip from "jszip";
import { newId, type Project } from "./model";
import { revise } from "./edit";
import { designFor } from "./templates";
import { stylePackSchema, type StylePack } from "./style-schema";
import { imageTaskCurrent } from "./visuals";
import { readZipEntry } from "./zip-entry";

export function createStylePack(project: Project, name: string): StylePack {
  return stylePackSchema.parse({
    formatVersion: 1,
    id: project.stylePack?.id || newId(),
    name,
    author: project.stylePack?.author || "",
    version: project.stylePack?.version || "1.0.0",
    description: project.stylePack?.description || "",
    license: project.stylePack?.license || "",
    baseTemplateId: project.templateId,
    typography: structuredClone(project.typography),
    design: structuredClone(designFor(project)),
    visualDirection: project.stylePack?.visualDirection || "",
    prompts: project.stylePack?.prompts || {
      cover: "",
      character: "",
      scene: "",
      revision: "",
    },
  });
}

export function applyStylePack(project: Project, pack: StylePack): Project {
  const parsed = stylePackSchema.safeParse(pack);
  if (!parsed.success) throw new Error("风格包设置无效，请检查文件。");
  return revise(
    project,
    `套用风格包「${parsed.data.name}」${parsed.data.version}`,
    (draft) => {
      const visualChanged =
        (project.stylePack?.visualDirection || "") !==
          parsed.data.visualDirection ||
        (
          Object.keys(parsed.data.prompts) as (keyof StylePack["prompts"])[]
        ).some(
          (key) =>
            (project.stylePack?.prompts[key] || "") !==
            parsed.data.prompts[key],
        );
      draft.templateId = parsed.data.baseTemplateId;
      draft.typography = structuredClone(parsed.data.typography);
      draft.stylePack = structuredClone(parsed.data);
      if (visualChanged)
        for (const asset of draft.assets) {
          const task = draft.production.imageTasks.find(
            (t) => t.resultAssetId === asset.id,
          );
          if (
            asset.review === "confirmed" &&
            (!task || !imageTaskCurrent(draft, task))
          )
            asset.review = "needs-review";
        }
    },
  );
}

export async function serializeStylePack(pack: StylePack): Promise<Uint8Array> {
  const parsed = stylePackSchema.safeParse(pack);
  if (!parsed.success) throw new Error("请检查风格包名称与设置。");
  const zip = new JSZip();
  zip.file("style.json", JSON.stringify(parsed.data, null, 2));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

export async function openStylePack(bytes: Uint8Array): Promise<StylePack> {
  if (bytes.byteLength > 1024 * 1024)
    throw new Error("此排版风格包超过 1 MB，请检查文件。");
  try {
    const zip = await JSZip.loadAsync(bytes);
    const file = zip.file("style.json");
    if (!file) throw new Error("风格包缺少清单。");
    // 100,000 UTF-16 code units take at most 300,000 UTF-8 bytes.
    const text = new TextDecoder().decode(
      await readZipEntry(file, 300_000, "风格包清单过大。"),
    );
    if (text.length > 100_000) throw new Error("风格包清单过大。");
    const parsed = stylePackSchema.safeParse(JSON.parse(text));
    if (!parsed.success) throw new Error("风格包版本或设置暂不支持。");
    return parsed.data;
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("风格包"))
      throw error;
    throw new Error("无法读取风格包，请选择 .bookloom-style 文件。");
  }
}
