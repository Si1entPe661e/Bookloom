import type { Project } from "../core/model";
import type { ContentPosition } from "../core/media-schema";

export default function PositionSelect({
  project,
  label,
  value,
  onChange,
  disabled = false,
}: {
  project: Project;
  label: string;
  value: ContentPosition;
  onChange: (at: ContentPosition) => void;
  disabled?: boolean;
}) {
  const chapter = project.chapters.find((c) => c.id === value.chapterId);
  return (
    <fieldset className="position-select">
      <legend>{label}</legend>
      <select
        aria-label={`${label}章节`}
        value={chapter?.id || ""}
        disabled={disabled}
        onChange={(e) => {
          const c = project.chapters.find((c) => c.id === e.target.value)!;
          onChange({
            chapterId: c.id,
            blockId: c.blocks[0]?.id,
            edge: value.edge,
          });
        }}
      >
        {project.chapters.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}
          </option>
        ))}
      </select>
      <select
        aria-label={`${label}段落`}
        value={value.blockId || ""}
        disabled={disabled || !chapter?.blocks.length}
        onChange={(e) =>
          onChange({ ...value, blockId: e.target.value || undefined })
        }
      >
        {!chapter?.blocks.length && <option value="">章首</option>}
        {chapter?.blocks.map((b, i) => (
          <option key={b.id} value={b.id}>
            第 {i + 1} 段 · {b.text.trim().slice(0, 24)}
          </option>
        ))}
      </select>
      <select
        aria-label={`${label}前后`}
        value={value.edge}
        disabled={disabled}
        onChange={(e) =>
          onChange({
            ...value,
            edge: e.target.value as ContentPosition["edge"],
          })
        }
      >
        <option value="before">段落之前</option>
        <option value="after">段落之后</option>
      </select>
    </fieldset>
  );
}
