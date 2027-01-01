// Natural Earth, public domain. Run with node scripts/build-geo.mjs.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { topology } from "topojson-server";
import { presimplify, simplify, quantile } from "topojson-simplify";
import { quantize } from "topojson-client";

const folder = new URL("../public/geo/", import.meta.url);
const root =
  "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/";

// Neither river resolution currently includes name_zh. Translate by segment
// (upstream courses often have a different name).
const names = new Map(
  Object.entries({
    Huang: "黄河",
    Tuotuo: "沱沱河",
    Tongtian: "通天河",
    Jinsha: "金沙江",
    "Chang Jiang": "长江",
    Yangtze: "长江",
    Min: "岷江",
    Dadu: "大渡河",
    Yuan: "沅江",
    Gan: "赣江",
    Han: "汉江",
    Xiliao: "西辽河",
    Liao: "辽河",
    "Xar Moron": "西拉木伦河",
    Songhua: "松花江",
    Hailar: "海拉尔河",
    "Argun’": "额尔古纳河",
    Amur: "黑龙江",
    "Heilong Jiang": "黑龙江",
    Tarim: "塔里木河",
    Yarkant: "叶尔羌河",
    Konqi: "孔雀河",
    Ertix: "额尔齐斯河",
    Ertis: "额尔齐斯河",
    Irtysh: "额尔齐斯河",
    Yarlung: "雅鲁藏布江",
    Shiquan: "狮泉河",
    Maquan: "马泉河",
    Lancang: "澜沧江",
    Nu: "怒江",
    Hong: "红河",
    Nanpan: "南盘江",
    Hongshui: "红水河",
    Xun: "浔江",
    Xi: "西江",
    Mekong: "湄公河",
    Salween: "萨尔温江",
    Ayeyarwady: "伊洛瓦底江",
    Dihang: "迪杭河",
    Brahmaputra: "布拉马普特拉河",
    Ganges: "恒河",
    Yamuna: "亚穆纳河",
    Indus: "印度河",
    Sutlej: "萨特累季河",
    Chenab: "杰纳布河",
    Krishna: "克里希纳河",
    Ishikari: "石狩川",
    Tigris: "底格里斯河",
    Dicle: "底格里斯河",
    Euphrates: "幼发拉底河",
    Firat: "幼发拉底河",
    "Al Furat": "幼发拉底河",
    "Amu  Darya": "阿姆河",
    "Syr  Darya": "锡尔河",
    Jordan: "约旦河",
    Lena: "勒拿河",
    Angara: "安加拉河",
    Yenisey: "叶尼塞河",
    Ob: "鄂毕河",
    Selenga: "色楞格河",
    Volga: "伏尔加河",
    Don: "顿河",
    Dnipro: "第聂伯河",
    Dnepre: "第聂伯河",
    Danube: "多瑙河",
    Donau: "多瑙河",
    Rhine: "莱茵河",
    Rhein: "莱茵河",
    Rhin: "莱茵河",
    Seine: "塞纳河",
    Thames: "泰晤士河",
    Loire: "卢瓦尔河",
    Elbe: "易北河",
    Vistula: "维斯瓦河",
    Po: "波河",
    Rhône: "罗讷河",
    Ural: "乌拉尔河",
    Nile: "尼罗河",
    "El Bahr el Abyad": "白尼罗河",
    "El Bahr el Azraq": "青尼罗河",
    Abay: "青尼罗河",
    Congo: "刚果河",
    Niger: "尼日尔河",
    Zambezi: "赞比西河",
    Orange: "奥兰治河",
    Limpopo: "林波波河",
    Mississippi: "密西西比河",
    Missouri: "密苏里河",
    Colorado: "科罗拉多河",
    Columbia: "哥伦比亚河",
    Ohio: "俄亥俄河",
    "St. Lawrence": "圣劳伦斯河",
    Yukon: "育空河",
    Mackenzie: "麦肯齐河",
    Hudson: "哈得孙河",
    Niagara: "尼亚加拉河",
    Amazonas: "亚马孙河",
    Madeira: "马德拉河",
    Paraná: "巴拉那河",
    Orinoco: "奥里诺科河",
    Uruguay: "乌拉圭河",
    Murray: "墨累河",
    Darling: "达令河",
  }),
);

async function water(file) {
  const res = await fetch(root + "ne_" + file + ".geojson");
  if (!res.ok) throw Error(file + " " + res.status);
  const collection = await res.json();
  collection.features = collection.features
    .filter((f) => !file.includes("rivers") || f.properties.scalerank <= 6)
    .map(({ geometry, properties: p }) => ({
      type: "Feature",
      geometry,
      properties: {
        name_zh: p.name_zh || names.get(p.name) || "",
        scalerank: p.scalerank,
      },
    }));
  return collection;
}
function compact(input, keep) {
  const weighted = presimplify(input);
  return quantize(simplify(weighted, quantile(weighted, keep)), 200001);
}
const rivers = await water("10m_rivers_lake_centerlines");
const lakes = await water("50m_lakes");
const files = { water: compact(topology({ rivers, lakes }), 0.5) };
for (const scale of ["10m", "50m"]) {
  const land = JSON.parse(
    await readFile(
      new URL(import.meta.resolve("world-atlas/land-" + scale + ".json")),
      "utf8",
    ),
  );
  files["land-" + scale] = scale === "10m" ? compact(land, 0.58) : land;
}
const output = Object.entries(files).map(([key, value]) => [
  key,
  JSON.stringify(value),
]);
let size = 0;
for (const [key, data] of output) {
  size += Buffer.byteLength(data);
  console.log(key, Buffer.byteLength(data));
}
if (size >= 3500000) throw Error("Geography over budget: " + size);
await mkdir(folder, { recursive: true });
for (const [key, data] of output)
  await writeFile(new URL(key + ".json", folder), data);
