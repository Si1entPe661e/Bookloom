import { z } from "zod";

export type Point = [number, number];
// Homogeneous items work in structured output without JSON Schema prefixItems.
const point = z.array(z.number()).length(2) as unknown as z.ZodType<Point>;
const text = z.string();
const source = z.object({ blockId: text, quote: text }).nullable();
export const mapSpecSchema = z.object({
  title: text,
  subtitle: text,
  world: z.enum(["earth", "imagined"]),
  view: z
    .object({
      west: z.number(),
      south: z.number(),
      east: z.number(),
      north: z.number(),
    })
    .nullable(),
  factions: z.array(
    z.object({
      id: text,
      name: text,
      role: z.enum(["self", "ally", "enemy", "other"]),
    }),
  ),
  territories: z.array(
    z.object({
      faction: text,
      outline: z.array(point),
      certainty: z.enum(["held", "influence", "contested"]),
      label: text,
    }),
  ),
  places: z.array(
    z.object({
      name: text,
      kind: z.enum([
        "capital",
        "city",
        "town",
        "fort",
        "port",
        "pass",
        "camp",
        "island",
        "mountain",
        "region",
      ]),
      at: point,
      faction: text.nullable(),
      note: text,
      approximate: z.boolean(),
      important: z.boolean(),
      source,
    }),
  ),
  routes: z.array(
    z.object({
      kind: z.enum(["march", "sail", "supply", "retreat", "travel"]),
      faction: text.nullable(),
      points: z.array(point),
      label: text,
    }),
  ),
  terrain: z.array(
    z.object({
      kind: z.enum([
        "land",
        "sea",
        "lake",
        "river",
        "mountains",
        "forest",
        "desert",
        "marsh",
        "wall",
      ]),
      points: z.array(point),
      label: text,
    }),
  ),
  hideModernRivers: z.boolean(),
  here: point.nullable(),
});
export type MapSpec = z.infer<typeof mapSpecSchema>;

export function ring(points: Point[]) {
  return points.length > 1 && String(points[0]) === String(points.at(-1))
    ? points.slice(0, -1)
    : points;
}
export function inside([x, y]: Point, points: Point[]) {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [a, b] = points[i],
      [c, d] = points[j];
    if (b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a) hit = !hit;
  }
  return hit;
}
function cross(a: Point, b: Point, c: Point) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
}
function intersects(a: Point, b: Point, c: Point, d: Point) {
  return (
    [0, 1].every(
      (k) =>
        Math.max(Math.min(a[k], b[k]), Math.min(c[k], d[k])) <=
        Math.min(Math.max(a[k], b[k]), Math.max(c[k], d[k])),
    ) &&
    cross(a, b, c) * cross(a, b, d) <= 0 &&
    cross(c, d, a) * cross(c, d, b) <= 0
  );
}
export function inFrame(p: Point[], closed: boolean, corners: Point[]) {
  if (!corners.length) return p.length > 0;
  const [left, top] = corners[0],
    [right, bottom] = corners[2];
  return (
    p.some(
      ([x, y]) =>
        x >= left &&
        x <= right &&
        y >= Math.min(top, bottom) &&
        y <= Math.max(top, bottom),
    ) ||
    (closed && inside(corners[0], p)) ||
    p.some(
      (a, i) =>
        (closed || i + 1 < p.length) &&
        corners.some((b, j) =>
          intersects(a, p[(i + 1) % p.length], b, corners[(j + 1) % 4]),
        ),
    )
  );
}
function crossing(p: Point[]) {
  for (let i = 0; i < p.length; i++)
    for (let j = i + 2; j < p.length; j++) {
      if (i === 0 && j === p.length - 1) continue;
      if (intersects(p[i], p[i + 1], p[j], p[(j + 1) % p.length]))
        return [i, j];
    }
}

export function mapSpecIssues(s: MapSpec): string[] {
  const issues: string[] = [];
  const earth = s.world === "earth";
  const ids = new Set<string>();
  s.factions.forEach(({ id, name }, i) => {
    if (!id.trim() || !name.trim())
      issues.push(`factions[${i}] needs an id and name`);
    if (ids.has(id)) issues.push(`Duplicate faction id "${id}"`);
    ids.add(id);
  });
  function faction(id: string | null, path: string) {
    if (id !== null && !ids.has(id))
      issues.push(`${path} references unknown faction "${id}"`);
  }
  function check([x, y]: Point, path: string) {
    if (
      earth
        ? Math.abs(x) > 180 || Math.abs(y) > 90
        : x < 0 || x > 1000 || y < 0 || y > 700
    )
      issues.push(
        `${path} [${x}, ${y}] outside ${earth ? "longitude -180..180, latitude -90..90" : "x 0..1000, y 0..700"}`,
      );
  }
  const v = s.view;
  const corners: Point[] = v
    ? [
        [v.west, v.south],
        [v.east, v.south],
        [v.east, v.north],
        [v.west, v.north],
      ]
    : [];
  if (v) {
    check(corners[0], "view west/south");
    check(corners[2], "view east/north");
    if (v.west >= v.east || v.north === v.south || (earth && v.north < v.south))
      issues.push(
        "Invalid view bounds: west must precede east and north must be above south",
      );
  }
  let visible = false;
  function inView([x, y]: Point) {
    return (
      !v ||
      (x >= v.west &&
        x <= v.east &&
        y >= Math.min(v.south, v.north) &&
        y <= Math.max(v.south, v.north))
    );
  }
  function shape(points: Point[], path: string, closed: boolean) {
    points.forEach((p, i) => check(p, `${path}[${i}]`));
    const p = closed ? ring(points) : points;
    const min = closed ? 3 : 2;
    if (new Set(p.map(String)).size < min) {
      issues.push(`${path} needs at least ${min} distinct points`);
      return;
    }
    if (closed) {
      const edges = crossing(p);
      if (edges)
        issues.push(`${path} crosses itself at edges ${edges.join(" and ")}`);
      else if (!p.some((q) => cross(p[0], p[1], q)))
        issues.push(`${path} has zero area`);
    }
    visible ||= inFrame(p, closed, corners);
  }
  const sites = new Map<string, number>();
  s.places.forEach(({ name, at, faction: id }, i) => {
    const path = `places[${i}] (${name})`;
    if (!name.trim()) issues.push(`${path} needs a name`);
    check(at, path);
    faction(id, path);
    if (sites.has(String(at)))
      issues.push(
        `${path} overlaps places[${sites.get(String(at))}] at [${at}]. Merge or move one.`,
      );
    sites.set(String(at), i);
    visible ||= inView(at);
  });
  s.territories.forEach((t, i) => {
    faction(t.faction, `territories[${i}]`);
    shape(t.outline, `territories[${i}].outline`, true);
  });
  s.routes.forEach((r, i) => {
    faction(r.faction, `routes[${i}]`);
    shape(r.points, `routes[${i}].points`, false);
  });
  s.terrain.forEach((t, i) => {
    const path = `terrain[${i}].points`;
    if (earth && ["land", "sea"].includes(t.kind)) {
      t.points.forEach((p) => check(p, path));
      if (t.label && t.points.some(inView)) visible = true;
    } else shape(t.points, path, ["land", "sea", "lake"].includes(t.kind));
  });
  if (s.here) {
    check(s.here, "here");
    visible ||= inView(s.here);
  }
  if (!visible)
    issues.push(
      "Nothing visible. Add a place, territory, route, terrain or here within the view.",
    );
  return issues;
}
