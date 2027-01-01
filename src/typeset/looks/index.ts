import type { DesignFiles } from "../../book/model";
import shared from "./shared.json";

// Looks that need no account. Each is an ordinary set of design files, so
// anything picked here can be taken further by request.
export interface Look {
  id: string;
  name: string;
  files: DesignFiles;
}
const names: [string, string][] = [
  ["sujian", "素笺"],
  ["shuju", "书局"],
  ["zhuyin", "朱印"],
  ["zhuqing", "竹青"],
  ["shice", "史册"],
  ["jianghu", "江湖"],
  ["xingtu", "星图"],
  ["dangan", "档案"],
  ["qingri", "晴日"],
  ["yehang", "夜航"],
];
const sources = import.meta.glob("./*/**/*.{json,css,html,svg}", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

export const looks: Look[] = names.map(([id, name]) => ({
  id,
  name,
  files: {
    ...Object.fromEntries(
      Object.entries(sources)
        .filter(([path]) => path.startsWith(`./${id}/`))
        .map(([path, text]) => [path.slice(id.length + 3), text]),
    ),
    "layout.json": JSON.stringify(shared, null, 2),
  },
}));
export const plainLook = looks[0];
export const lookOf = (files: DesignFiles | null) =>
  files
    ? looks.find((look) => {
        const names = Object.keys(look.files);
        return (
          names.length === Object.keys(files).length &&
          names.every((name) => look.files[name] === files[name])
        );
      })
    : undefined;
