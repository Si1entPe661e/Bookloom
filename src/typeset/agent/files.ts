import type { DesignFiles } from "../../book/model";
import { readDesign, type Issue } from "../design";

// The files Codex is working on. They are always a design that can be shown:
// a change that would break it is refused as a whole.
const LIMIT = 40;
export class DesignDraft {
  files: DesignFiles;
  constructor(
    start: DesignFiles,
    private changed: (files: DesignFiles) => void,
  ) {
    this.files = start;
  }
  apply(next: DesignFiles): Issue[] {
    if (Object.keys(next).length > LIMIT)
      throw new Error(`文件太多，最多 ${LIMIT} 个。`);
    const { issues } = readDesign(next);
    const errors = issues.filter((issue) => issue.level === "error");
    if (errors.length)
      throw new Error(
        `没有保存，原来的文件不变：\n${errors.map((issue) => `- ${issue.file}：${issue.message}`).join("\n")}`,
      );
    this.files = next;
    this.changed(next);
    return issues;
  }
  write(files: { path: string; content: string }[]) {
    return this.apply({
      ...this.files,
      ...Object.fromEntries(files.map(({ path, content }) => [path, content])),
    });
  }
  edit(path: string, find: string, replace: string, all: boolean) {
    if (!Object.hasOwn(this.files, path)) throw new Error(`没有 ${path}`);
    const text = this.files[path];
    const count = find ? text.split(find).length - 1 : 0;
    if (!count) throw new Error(`${path} 里找不到要替换的内容`);
    if (count > 1 && !all)
      throw new Error(
        `${path} 里有 ${count} 处相同，请多写一些上下文，或设 all 为 true`,
      );
    return this.apply({
      ...this.files,
      [path]: text.split(find).join(replace),
    });
  }
  remove(path: string) {
    if (!Object.hasOwn(this.files, path)) throw new Error(`没有 ${path}`);
    const { [path]: _, ...rest } = this.files;
    return this.apply(rest);
  }
}
