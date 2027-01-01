import { feature } from "topojson-client";
import type { FeatureCollection } from "geojson";
import type { GeometryCollection, Topology } from "topojson-specification";

type Properties = { name_zh: string; scalerank: number };
type Water = FeatureCollection<GeoJSON.Geometry, Properties>;
export type Geo = { land: FeatureCollection; rivers: Water; lakes: Water };
export type GeoScale = "10m" | "50m";
async function read(
  file: string,
): Promise<Topology<Record<string, GeometryCollection<Properties>>>> {
  const response = await fetch("/geo/" + file + ".json");
  if (!response.ok) throw Error("地图数据加载失败，请重试。");
  return response.json();
}
async function water() {
  const data = await read("water");
  return {
    rivers: feature(data, data.objects.rivers),
    lakes: feature(data, data.objects.lakes),
  };
}
let waters: ReturnType<typeof water> | undefined;
const cache = new Map<GeoScale, Promise<Geo>>();
export function loadGeo(scale: GeoScale = "10m"): Promise<Geo> {
  const previous = cache.get(scale);
  if (previous) return previous;
  waters ??= water().catch((error) => {
    waters = undefined;
    throw error;
  });
  const result = Promise.all([read("land-" + scale), waters])
    .then(([data, layers]) => ({
      land: feature(data, data.objects.land),
      ...layers,
    }))
    .catch(() => {
      cache.delete(scale);
      throw Error("地图数据加载失败，请重试。");
    });
  cache.set(scale, result);
  return result;
}
