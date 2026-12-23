import { useLayoutEffect, useRef, useState } from "react";
import { RotateCcw, Scissors } from "lucide-react";
import type { Block } from "../core/model";

export default function ParagraphEditor({
  block,
  index,
  disabled,
  onChange,
  onSplit,
}: {
  block: Block;
  index: number;
  disabled: boolean;
  onChange: (text: string) => void;
  onSplit: () => void;
}) {
  const [text, setText] = useState(block.text);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    setText(block.text);
  }, [block.text]);
  useLayoutEffect(() => {
    const input = ref.current!;
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  }, [text]);
  return (
    <div className={`paragraph-editor ${block.kind}`}>
      <span className="paragraph-number">{index + 1}</span>
      <textarea
        ref={ref}
        rows={1}
        value={text}
        aria-label={`第 ${index + 1} 段`}
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        onBlur={() => {
          if (text !== block.text) onChange(text);
        }}
      />
      <div className="paragraph-actions">
        {block.text !== block.sourceText && (
          <button
            className="icon-button"
            title="恢复本段原文"
            aria-label={`恢复第 ${index + 1} 段原文`}
            onClick={() => onChange(block.sourceText)}
          >
            <RotateCcw size={14} />
          </button>
        )}
        {index > 0 && (
          <button
            className="icon-button"
            title="从此分章"
            aria-label={`从第 ${index + 1} 段分章`}
            onClick={onSplit}
          >
            <Scissors size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
