import { chartSpecSchema, chartSpecIssues } from "./chart/spec";
import { mapSpecSchema, mapSpecIssues, type MapSpec } from "./map/spec";

// Maps and charts are drawn from data here, never by an image model, so names
// and places come out exactly as given.
const WIDTH = 1200;

async function rasterize(
  svg: string,
  width: number,
  height: number,
  scale: number,
) {
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
const blobOf = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error("图片无法生成。"))),
      type,
      quality,
    ),
  );

export interface Printed {
  title: string;
  spec: unknown;
  // PNG for the book.
  bytes(): Promise<Uint8Array>;
  // Smaller, for a look before it is done.
  look(): Promise<string>;
}
const printed = (
  title: string,
  spec: unknown,
  svg: string,
  height: number,
): Printed => ({
  title,
  spec,
  async bytes() {
    const canvas = await rasterize(svg, WIDTH, height, 2);
    return new Uint8Array(
      await (await blobOf(canvas, "image/png")).arrayBuffer(),
    );
  },
  async look() {
    const canvas = await rasterize(svg, WIDTH, height, 1);
    return canvas.toDataURL("image/jpeg", 0.85);
  },
});
const complain = (issues: string[]) => {
  if (issues.length) throw new Error(issues.slice(0, 12).join("\n"));
};
const read = <T>(result: {
  success: boolean;
  data?: T;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
}): T => {
  if (!result.success)
    complain(
      result.error!.issues.map(
        (i) => `${i.path.join(".") || "spec"}: ${i.message}`,
      ),
    );
  return result.data!;
};
// The sheet takes the shape of the land it shows.
function sheetHeight({ world, view }: MapSpec) {
  if (world !== "earth" || !view) return 840;
  const middle = ((view.north + view.south) / 2) * (Math.PI / 180);
  const ratio =
    ((view.east - view.west) * Math.cos(middle)) /
    Math.max(0.01, Math.abs(view.north - view.south));
  return Math.round(Math.min(1500, Math.max(760, WIDTH / ratio + 40)));
}
export async function printMap(input: unknown): Promise<Printed> {
  const spec = read(mapSpecSchema.safeParse(input));
  complain(mapSpecIssues(spec));
  const [{ renderMap, lightMapTheme }, { loadGeo }] = await Promise.all([
    import("./map/render"),
    import("./map/geo"),
  ]);
  const wide = spec.view ? spec.view.east - spec.view.west > 40 : false;
  const geo =
    spec.world === "earth" ? await loadGeo(wide ? "50m" : "10m") : null;
  const height = sheetHeight(spec);
  const svg = renderMap(spec, geo, {
    width: WIDTH,
    height,
    theme: lightMapTheme,
  });
  return printed(spec.title, spec, svg, height);
}
export async function printChart(input: unknown): Promise<Printed> {
  const spec = read(chartSpecSchema.safeParse(input));
  complain(chartSpecIssues(spec));
  const { renderChart, lightMapTheme } = await import("./chart/render");
  const height = spec.people.length > 14 ? 1000 : 820;
  const svg = renderChart(spec, { width: WIDTH, height, theme: lightMapTheme });
  return printed(spec.title, spec, svg, height);
}
