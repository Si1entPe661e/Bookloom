import { isTauri } from "@tauri-apps/api/core";

export interface PickedFile {
  name: string;
  bytes: Uint8Array;
}
export async function pickDesktopFile(
  extensions: string[],
): Promise<PickedFile | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const { readFile } = await import("@tauri-apps/plugin-fs");
  const path = await open({
    multiple: false,
    directory: false,
    filters: [{ name: "Bookloom", extensions }],
  });
  if (!path || Array.isArray(path)) return null;
  return { name: path.split(/[/\\]/).pop()!, bytes: await readFile(path) };
}
export async function saveFile(
  name: string,
  bytes: Uint8Array,
  extension: string,
): Promise<boolean> {
  if (isTauri()) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { writeFile } = await import("@tauri-apps/plugin-fs");
    const path = await save({
      defaultPath: name,
      filters: [{ name: extension.toUpperCase(), extensions: [extension] }],
    });
    if (!path) return false;
    await writeFile(path, bytes);
  } else {
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(bytes)], {
        type:
          { epub: "application/epub+zip", bookloom: "application/zip" }[
            extension
          ] || `image/${extension}`,
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
  return true;
}
export { isTauri };
