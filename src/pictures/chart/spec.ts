import { z } from "zod";
const text = z.string();
export const chartSpecSchema = z.object({
  title: text,
  subtitle: text,
  groups: z.array(z.object({ id: text, name: text })),
  people: z
    .array(
      z.object({
        name: text,
        group: text.nullable(),
        role: z.enum(["self", "major", "minor"]),
        note: text,
        source: z.object({ blockId: text, quote: text }).nullable(),
      }),
    )
    .max(40),
  links: z.array(
    z.object({
      from: text,
      to: text,
      label: text.max(12),
      kind: z.enum(["kin", "love", "ally", "enemy", "lord", "other"]),
      directed: z.boolean(),
    }),
  ),
});
export type ChartSpec = z.infer<typeof chartSpecSchema>;
export function chartSpecIssues(s: ChartSpec): string[] {
  const issues: string[] = [];
  const groups = new Set<string>(),
    people = new Set<string>();
  if (!s.people.length) issues.push("Add at least one person.");
  if (s.people.length > 40) issues.push("Limit the chart to 40 people.");
  s.groups.forEach(({ id, name }, i) => {
    if (!id.trim() || !name.trim())
      issues.push(`groups[${i}] needs an id and name`);
    if (groups.has(id)) issues.push(`Duplicate group id "${id}"`);
    groups.add(id);
  });
  s.people.forEach(({ name, group }, i) => {
    if (!name.trim()) issues.push(`people[${i}] needs a name`);
    if (people.has(name)) issues.push(`Duplicate person "${name}"`);
    if (group !== null && !groups.has(group))
      issues.push(`people[${i}] (${name}) references unknown group "${group}"`);
    people.add(name);
  });
  s.links.forEach(({ from, to, label }, i) => {
    for (const name of [from, to])
      if (!people.has(name))
        issues.push(`links[${i}] references unknown person "${name}"`);
    if (from === to) issues.push(`links[${i}] links "${from}" to itself`);
    if (label.length > 12)
      issues.push(`Shorten links[${i}].label to 12 characters or fewer`);
  });
  return issues;
}
