import { library } from "../../app/library";
import { notify, notifyError } from "../../app/notify";
import { createStore } from "../../app/store";
import { fileName } from "../../book/model";
import { saveFile } from "../../platform/files";
import { readerEdition } from "../../reading/position";

export const saving = createStore<{ label: string; part: number }>({
  label: "",
  part: 0,
});
async function save(
  label: string,
  extension: string,
  make: () => Promise<Uint8Array>,
) {
  const { book } = library.get();
  if (!book || saving.get().label) return;
  saving.set({ label, part: 0 });
  try {
    const bytes = await make();
    if (
      await saveFile(
        `${fileName(book.project.title)}.${extension}`,
        bytes,
        extension,
      )
    )
      notify("已保存。");
  } catch (error) {
    notifyError(error, "没有保存成功，请再试一次。");
  } finally {
    saving.set({ label: "" });
  }
}
export const saveEpub = () =>
  save("正在导出", "epub", async () => {
    const published = library.get().book!;
    if (readerEdition(published.project) === "source") {
      const { exportPublished } = await import("../../typeset/epub/published");
      return exportPublished(published);
    }
    const [{ exportEpub }, { verifyEpub }] = await Promise.all([
      import("../../typeset/epub/export"),
      import("../../typeset/epub/verify"),
    ]);
    const { book } = library.get();
    const bytes = await exportEpub(book!, {
      onProgress: (done, total) => saving.set({ part: (done / total) * 0.8 }),
    });
    const problems = await verifyEpub(bytes, book!);
    if (problems.length) throw new Error(problems[0]);
    return bytes;
  });
export const saveProject = () =>
  save("正在保存", "bookloom", async () => {
    const { packBook } = await import("../../book/file");
    return packBook(library.get().book!);
  });
