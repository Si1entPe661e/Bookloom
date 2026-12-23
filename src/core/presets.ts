import type { Project, TemplateId, Typography } from "./model";
import { reviseStyle } from "./edit";
import type { BookDesign, StylePack } from "./style-schema";
import { createStylePack } from "./styles";
import { defaultTypography, designFor, templates } from "./templates";

export interface StylePreset {
  id: string;
  name: string;
  templateId: TemplateId;
  design: BookDesign;
}
const press = designFor({ templateId: "press" });
export const stylePresets: StylePreset[] = [
  ...templates.map((template) => ({
    id: template.id,
    name: template.name,
    templateId: template.id,
    design: designFor({ templateId: template.id }),
  })),
  {
    id: "6f1d6f0e-6d0f-4f43-9a51-0c3f8f1f7a01",
    name: "旧书",
    templateId: "press",
    design: {
      ...press,
      fontFamily: "fangsong",
      paper: "#f3e9d2",
      ink: "#42362a",
      accent: "#7d4b33",
      ornament: "❖",
    },
  },
  {
    id: "6f1d6f0e-6d0f-4f43-9a51-0c3f8f1f7a02",
    name: "竹青",
    templateId: "press",
    design: {
      ...press,
      fontFamily: "kai",
      paper: "#eef3ea",
      ink: "#26332b",
      accent: "#3d7157",
      headingAlign: "start",
      ornament: "",
    },
  },
  {
    id: "6f1d6f0e-6d0f-4f43-9a51-0c3f8f1f7a03",
    name: "朱红",
    templateId: "press",
    design: {
      ...press,
      paper: "#fffdf7",
      ink: "#2b2624",
      accent: "#a5312a",
      headingSize: 1.7,
      headingSpace: 2.5,
      ornament: "◆",
    },
  },
];

const sameDesign = (a: BookDesign, b: BookDesign) =>
  (Object.keys(a) as (keyof BookDesign)[]).every((key) => a[key] === b[key]);
// The preset the book looks like now; none once any part of it was adjusted.
export function currentPreset(project: Project) {
  if (project.layout.active) return undefined;
  const design = designFor(project);
  return stylePresets.find((preset) => sameDesign(preset.design, design));
}

// Directions for illustrations live in the style pack too. They describe the
// pictures, so a different page style keeps them.
const drawsPictures = (pack: StylePack | undefined) =>
  !!pack &&
  (!!pack.visualDirection || Object.values(pack.prompts).some(Boolean));

function withDesign(
  project: Project,
  design: BookDesign,
  typography: Typography,
  name: string,
  id?: string,
): StylePack {
  const pack = createStylePack(project, name);
  return { ...pack, ...(id && { id }), design, typography };
}

// Size, spacing and indents belong to the reader of this book, so choosing a
// preset changes everything except them.
export function applyPreset(project: Project, preset: StylePreset): Project {
  const template = templates.some((item) => item.id === preset.id);
  return reviseStyle(project, `选用样式「${preset.name}」`, {
    templateId: preset.templateId,
    layout: { ...project.layout, active: null },
    stylePack:
      template && !drawsPictures(project.stylePack)
        ? undefined
        : withDesign(
            project,
            preset.design,
            project.typography,
            preset.name,
            template ? undefined : preset.id,
          ),
  });
}

export function changeDesign(
  project: Project,
  change: Partial<BookDesign>,
): Project {
  return reviseStyle(project, "调整排版", {
    stylePack: withDesign(
      project,
      { ...designFor(project), ...change },
      project.typography,
      project.stylePack?.name || "自定样式",
    ),
  });
}

export function changeTypography(
  project: Project,
  change: Partial<Typography>,
): Project {
  const typography = { ...project.typography, ...change };
  return reviseStyle(project, "调整排版", {
    typography,
    ...(project.stylePack && {
      stylePack: { ...project.stylePack, typography },
    }),
  });
}

export function styleChanged(project: Project) {
  const t = project.typography;
  return (
    !!project.layout.active ||
    currentPreset(project)?.id !== "press" ||
    (Object.keys(defaultTypography) as (keyof Typography)[]).some(
      (key) => t[key] !== defaultTypography[key],
    )
  );
}

// Back to the look the book was imported with; an EPUB shows its own pages
// again when nothing else was changed.
export function resetStyle(project: Project): Project {
  return reviseStyle(project, "恢复默认排版", {
    templateId: "press",
    typography: { ...defaultTypography },
    layout: { ...project.layout, active: null },
    stylePack: drawsPictures(project.stylePack)
      ? withDesign(project, press, { ...defaultTypography }, templates[0].name)
      : undefined,
  });
}
