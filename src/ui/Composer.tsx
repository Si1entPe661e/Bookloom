import { ArrowUp, Square, X } from "lucide-react";
import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { account, cancelSignIn, signIn } from "../app/codex";
import { useStore } from "../app/store";
import { ui } from "../app/ui";
import { Button, IconButton, Spinner } from "./controls";

// Where a wish is written down for Codex. Without an account it offers to sign
// in, in the same place.
export default function Composer({
  value,
  placeholder,
  label,
  chip,
  busy = false,
  ref,
  onChange,
  onSend,
  onStop,
}: {
  value: string;
  placeholder: string;
  label: string;
  chip?: { text: ReactNode; onClear: () => void };
  busy?: boolean;
  ref?: Ref<HTMLTextAreaElement>;
  onChange: (value: string) => void;
  onSend: (value: string) => void;
  onStop?: () => void;
}) {
  const status = useStore(account, (state) => state.status);
  const message = useStore(account, (state) => state.message);
  const own = useRef<HTMLTextAreaElement>(null);
  // Grows with the words where the style sheet cannot do it.
  useEffect(() => {
    const field = own.current;
    if (!field || CSS.supports("field-sizing", "content")) return;
    field.style.height = "auto";
    field.style.height = `${field.scrollHeight}px`;
  }, [value]);
  if (["signedOut", "signingIn", "missing", "failed"].includes(status))
    return (
      <div className="composer sign-in">
        {status === "signingIn" ? (
          <>
            <Spinner />
            <span>请在浏览器中完成登录</span>
            <Button small onClick={() => void cancelSignIn()}>
              取消
            </Button>
          </>
        ) : status === "signedOut" ? (
          <>
            <span>{message || "使用 ChatGPT 账户"}</span>
            <Button small tone="primary" onClick={() => void signIn()}>
              登录
            </Button>
          </>
        ) : (
          <>
            <span>{message}</span>
            <Button small onClick={() => ui.set({ dialog: "settings" })}>
              设置
            </Button>
          </>
        )}
      </div>
    );
  const send = () => value.trim() && !busy && onSend(value.trim());
  return (
    <div className="composer">
      {chip && (
        <span className="chip">
          <span className="clip">{chip.text}</span>
          <IconButton label="取消选择" small onClick={chip.onClear}>
            <X size={13} />
          </IconButton>
        </span>
      )}
      <textarea
        ref={(node) => {
          own.current = node;
          if (typeof ref === "function") ref(node);
          else if (ref) ref.current = node;
        }}
        className="scroll"
        rows={1}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            send();
          }
        }}
      />
      {busy && onStop ? (
        <button
          type="button"
          className="send"
          aria-label="停止"
          onClick={onStop}
        >
          <Square size={11} fill="currentColor" />
        </button>
      ) : (
        <button
          type="button"
          className="send"
          aria-label="发送"
          disabled={!value.trim() || busy}
          onClick={send}
        >
          <ArrowUp size={17} />
        </button>
      )}
    </div>
  );
}
