import { useEffect, useState } from "react";
import { Button } from "./controls";
import { Dialog } from "./layers";

// Asks for one line of words.
export default function TextDialog({
  open,
  title,
  label,
  value,
  action = "完成",
  empty = false,
  suggestions = [],
  onDone,
  onClose,
}: {
  open: boolean;
  title: string;
  label: string;
  value: string;
  action?: string;
  // Whether leaving it empty means something.
  empty?: boolean;
  suggestions?: string[];
  onDone: (value: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(value);
  useEffect(() => {
    if (open) setText(value);
  }, [open, value]);
  const done = () => {
    if (!empty && !text.trim()) return;
    onDone(text.trim());
    onClose();
  };
  return (
    <Dialog
      open={open}
      title={title}
      width={400}
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button
            tone="primary"
            disabled={!empty && !text.trim()}
            onClick={done}
          >
            {action}
          </Button>
        </>
      }
    >
      <input
        autoFocus
        className="field"
        aria-label={label}
        placeholder={label}
        list={suggestions.length ? "text-dialog-list" : undefined}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) =>
          event.key === "Enter" && !event.nativeEvent.isComposing && done()
        }
      />
      {suggestions.length > 0 && (
        <datalist id="text-dialog-list">
          {suggestions.map((item) => (
            <option key={item} value={item} />
          ))}
        </datalist>
      )}
    </Dialog>
  );
}
