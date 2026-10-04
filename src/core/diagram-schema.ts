import { z } from "zod";
import { positionSchema } from "./media-schema";

const basis = z.object({
  factId: z.string().uuid(),
  version: z.number().int().min(1),
});
const node = z.object({
  id: z.string().uuid(),
  name: z.string().min(1).max(100),
  basis,
  entityId: z.string().uuid().nullable(),
  entityVersion: z.number().int().min(1).nullable(),
  x: z.number().finite().min(-100_000).max(100_000),
  y: z.number().finite().min(-100_000).max(100_000),
});
const edge = z.object({
  id: z.string().uuid(),
  source: z.string().uuid(),
  target: z.string().uuid(),
  label: z.string().min(1).max(160),
  direction: z.enum(["forward", "both", "none"]),
  basis: basis.nullable(),
  allowedFrom: positionSchema,
});
export const diagramDataSchema = z.object({
  id: z.string().uuid(),
  kind: z.enum(["map", "relationship"]),
  name: z.string().min(1).max(100),
  version: z.number().int().min(1),
  boundary: positionSchema,
  nodes: z.array(node).max(200),
  edges: z.array(edge).max(500),
});
export const diagramSchema = diagramDataSchema.extend({
  history: z.array(diagramDataSchema).max(20).default([]),
});
export type Diagram = z.infer<typeof diagramSchema>;
export type DiagramNode = Diagram["nodes"][number];
export type DiagramEdge = Diagram["edges"][number];
