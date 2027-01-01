import { label, n, widthOf, type MapTheme, type Space } from "./print";
import type { MapSpec } from "./spec";
import type { GeoProjection } from "d3-geo";

export function legend(
  s: MapSpec,
  space: Space,
  t: MapTheme,
  colors: Map<string, string>,
) {
  const items = s.factions
    .filter((f) =>
      [...s.territories, ...s.places, ...s.routes].some(
        (a) => a.faction === f.id,
      ),
    )
    .map((f) => ({
      name: f.name,
      mark: `<rect x="-9" y="-5" width="18" height="10" fill="${colors.get(f.id)}"/>`,
    }));
  if (s.territories.some((a) => a.certainty === "influence"))
    items.push({
      name: "势力范围",
      mark: `<path d="M-10 0H10" stroke="${t.ink}" stroke-width="2" stroke-dasharray="5 3"/>`,
    });
  if (s.territories.some((a) => a.certainty === "contested"))
    items.push({
      name: "争夺中",
      mark: `<path d="M-10 5l6 -10M-4 5l6 -10M2 5l6 -10" stroke="${t.ink}" stroke-width="2"/>`,
    });
  if (s.places.some((p) => p.approximate))
    items.push({
      name: "位置为推测",
      mark: `<circle r="6" fill="none" stroke="${t.ink}" stroke-dasharray="2 3"/>`,
    });
  if (!items.length) return "";
  const w = Math.max(...items.map((a) => widthOf(a.name, 15))) + 62,
    h = items.length * 25 + 18;
  for (const x of [30, space.w - w - 30])
    for (const y of [space.h - h - 30, 30, (space.h - h) / 2]) {
      if (!space.take({ x: x + w / 2, y: y + h / 2, w: w + 6, h: h + 6 }))
        continue;
      return (
        `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${t.paper}" opacity=".93" stroke="${t.line}" stroke-width=".6"/>` +
        items
          .map(
            ({ mark, name }, i) =>
              `<g transform="translate(${x + 23} ${y + 22 + i * 25})">${mark}${label(name, 21 + widthOf(name, 15) / 2, 0, 15, t.ink, "none")}</g>`,
          )
          .join("")
      );
    }
  return "";
}
export function scaleBar(space: Space, t: MapTheme, globe: GeoProjection) {
  for (const x of [space.w - 110, space.w / 2, 110])
    for (const y of [space.h - 52, 50]) {
      const kmPerPixel =
        (6371 * Math.cos((globe.invert!([x, y])![1] * Math.PI) / 180)) /
        globe.scale();
      const unit = 10 ** Math.floor(Math.log10(145 * kmPerPixel));
      const km = [5, 2, 1]
        .map((i) => i * unit)
        .find((d) => d <= 145 * kmPerPixel)!;
      const w = n(km / kmPerPixel);
      if (!space.take({ x, y, w: 164, h: 50 })) continue;
      return `<g transform="translate(${x} ${y})"><rect x="${-w / 2}" y="4" width="${w}" height="6" stroke="${t.ink}" fill="${t.paper}"/><path fill="${t.ink}" d="M${-w / 2} 4h${w / 4}v6h-${w / 4}ZM0 4h${w / 4}v6H0Z"/>${label(km >= 1 ? km + " 公里" : Math.round(km * 1000) + " 米", 0, -10, 14, t.ink, t.paper)}</g>`;
    }
  return "";
}
