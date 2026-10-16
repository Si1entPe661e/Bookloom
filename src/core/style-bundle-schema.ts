import { z } from "zod";
import { stylePackSchema } from "./style-schema";
import { positionSchema } from "./media-schema";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
// Selected source excerpts help match different editions; full chapters and project IDs stay private.
export const styleAnchorSchema = z.strictObject({
  fileHash: hash,
  span: z.strictObject({
    path: z.string().max(1000),
    start: z.number().int().min(0),
    end: z.number().int().min(0),
  }),
  chapter: z.string().max(500),
  volume: z.string().max(500),
  blockHash: hash,
  edge: z.enum(["before", "after"]),
  quote: z
    .strictObject({
      hash,
      text: z.string().min(1).max(1000),
      start: z.number().int().min(0),
      end: z.number().int().min(1),
    })
    .nullable(),
});
export const styleSourceSchema = z.strictObject({
  title: z.string().max(500),
  author: z.string().max(500),
  sha256: hash,
  language: z.string().max(35),
});
const materialSchema = z.strictObject({
  id: z.string().uuid(),
  name: z.string().min(1).max(500),
  mime: z.enum(["image/png", "image/jpeg"]),
  sha256: hash,
  byteLength: z
    .number()
    .int()
    .min(1)
    .max(20 * 1024 * 1024),
  width: z.number().int().min(1).max(30_000),
  height: z.number().int().min(1).max(30_000),
  role: z.enum([
    "cover",
    "illustration",
    "reference",
    "map",
    "relationship",
    "decoration",
    "preview",
  ]),
  source: z.string().max(1000),
  license: z.string().max(1000),
  attribution: z.string().max(1000),
  usage: z.string().max(1000),
  scope: styleAnchorSchema.nullable(),
  until: styleAnchorSchema.nullable(),
  subject: z.string().max(100).nullable(),
});
const baseSetting = z.strictObject({
  id: z.string().uuid(),
  at: styleAnchorSchema,
  until: styleAnchorSchema.nullable(),
});
const factSetting = baseSetting.extend({
  type: z.literal("fact"),
  entityKey: z.string().uuid().nullable(),
  subject: z.string().min(1).max(100),
  entityKind: z.enum(["character", "place", "none"]),
  kind: z.enum(["identity", "state", "relationship", "location", "scene"]),
  value: z.string().min(1).max(1000),
  certainty: z.enum(["explicit", "uncertain"]),
  storyTime: z.string().max(300).nullable(),
  evidence: z.array(styleAnchorSchema).min(1).max(5),
});
const artSetting = baseSetting.extend({
  type: z.literal("art"),
  entityKey: z.string().uuid().nullable(),
  subject: z.string().min(1).max(100).nullable(),
  label: z.string().min(1).max(100),
  value: z.string().min(1).max(1000),
});
const stateSetting = baseSetting.extend({
  type: z.literal("state"),
  entityKey: z.string().uuid(),
  subject: z.string().min(1).max(100),
  label: z.string().min(1).max(100),
  storyTime: z.string().max(300).nullable(),
  factIds: z.array(z.string().uuid()).max(100),
  artIds: z.array(z.string().uuid()).max(100),
});
export const styleSettingSchema = z.discriminatedUnion("type", [
  factSetting,
  artSetting,
  stateSetting,
]);
export const styleBundleSchema = z.strictObject({
  formatVersion: z.literal(2),
  id: z.string().uuid(),
  style: stylePackSchema,
  requires: z.strictObject({ projectFormat: z.literal(9) }),
  novel: styleSourceSchema.nullable(),
  visualScope: styleAnchorSchema.nullable(),
  materials: z.array(materialSchema).max(200),
  settings: z.array(styleSettingSchema).max(2000),
});
export type StyleAnchor = z.infer<typeof styleAnchorSchema>;
export type StyleBundleManifest = z.infer<typeof styleBundleSchema>;
export type StyleMaterial = StyleBundleManifest["materials"][number];
export type StyleSetting = StyleBundleManifest["settings"][number];
export interface StyleBundle {
  manifest: StyleBundleManifest;
  bytes: Record<string, Uint8Array>;
}
// Imported scope is a dependency snapshot, not an unchecked numeric chapter position.
const mappedAnchor = z.object({
  at: positionSchema,
  blockHash: hash,
  text: z.string().max(2_000_000),
  quote: styleAnchorSchema.shape.quote,
});
export const styleImportSchema = z.object({
  id: z.string().uuid(),
  manifest: styleBundleSchema,
  archiveHash: hash,
  importedAt: z.string().datetime(),
  bookConfirmed: z.boolean(),
  visualScope: mappedAnchor.nullable(),
  materials: z
    .array(
      z.object({
        portableId: z.string().uuid(),
        assetId: z.string().uuid(),
        scope: mappedAnchor.nullable(),
        until: mappedAnchor.nullable(),
        enabled: z.boolean(),
      }),
    )
    .max(200),
  settings: z
    .array(
      z.object({
        portableId: z.string().uuid(),
        projectId: z.string().uuid().nullable(),
        anchors: z.array(mappedAnchor).max(7),
        status: z.enum(["unmatched", "candidate", "accepted", "ignored"]),
      }),
    )
    .max(2000),
});
export type StyleImport = z.infer<typeof styleImportSchema>;
export type MappedStyleAnchor = NonNullable<StyleImport["visualScope"]>;
