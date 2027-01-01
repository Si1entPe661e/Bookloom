import { Slider as BaseSlider } from "@base-ui/react/slider";
import { Switch as BaseSwitch } from "@base-ui/react/switch";
import { Tooltip } from "@base-ui/react/tooltip";
import { ChevronsUpDown } from "lucide-react";
import {
  useId,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";

const mac = navigator.userAgent.includes("Mac");
export const keys = (key: string) => (mac ? `⌘${key}` : `Ctrl+${key}`);

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  ref?: Ref<HTMLButtonElement>;
};
export function Button({
  tone,
  small,
  className = "",
  ...props
}: ButtonProps & {
  tone?: "primary" | "danger" | "plain";
  small?: boolean;
}) {
  return (
    <button
      type="button"
      className={`button ${tone || ""} ${small ? "small" : ""} ${className}`}
      {...props}
    />
  );
}

export function Hint({
  text,
  children,
}: {
  text: string;
  children: ReactElement;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={7} style={{ zIndex: 90 }}>
          <Tooltip.Popup className="tooltip">{text}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
export function IconButton({
  label,
  shortcut,
  small,
  className = "",
  ...props
}: ButtonProps & { label: string; shortcut?: string; small?: boolean }) {
  return (
    <Hint text={shortcut ? `${label}  ${shortcut}` : label}>
      <button
        type="button"
        aria-label={label}
        className={`icon-button ${small ? "small" : ""} ${className}`}
        {...props}
      />
    </Hint>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  wide,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  wide?: boolean;
}) {
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const move = (step: number) =>
    onChange(options[(index + step + options.length) % options.length].value);
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`segmented ${wide ? "wide" : ""}`}
      style={{ "--count": options.length, "--index": index } as CSSProperties}
      // A click leaves the keyboard with the page, as it does on macOS.
      onMouseDown={(event) => event.preventDefault()}
      onKeyDown={(event) => {
        const step =
          event.key === "ArrowRight" || event.key === "ArrowDown"
            ? 1
            : event.key === "ArrowLeft" || event.key === "ArrowUp"
              ? -1
              : 0;
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        move(step);
        const buttons = event.currentTarget.querySelectorAll("button");
        buttons[(index + step + options.length) % options.length].focus();
      }}
    >
      <span className="marker" aria-hidden="true" />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          tabIndex={option.value === value ? 0 : -1}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function SliderRow({
  label,
  value,
  min,
  max,
  step,
  show = String,
  onChange,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  show?: (value: number) => string;
  onChange: (value: number) => void;
  onCommit?: (value: number) => void;
}) {
  return (
    <BaseSlider.Root
      className="row"
      value={value}
      min={min}
      max={max}
      step={step}
      onValueChange={(next) => onChange(next as number)}
      onValueCommitted={(next) => onCommit?.(next as number)}
    >
      <BaseSlider.Label>{label}</BaseSlider.Label>
      <BaseSlider.Control className="slider">
        <BaseSlider.Track className="slider-track">
          <BaseSlider.Indicator className="slider-fill" />
          <BaseSlider.Thumb className="slider-thumb" />
        </BaseSlider.Track>
      </BaseSlider.Control>
      <output>{show(value)}</output>
    </BaseSlider.Root>
  );
}
export function SwitchRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="row">
      <label htmlFor={id}>{label}</label>
      <BaseSwitch.Root
        id={id}
        className="switch"
        checked={checked}
        onCheckedChange={onChange}
      >
        <BaseSwitch.Thumb className="switch-thumb" />
      </BaseSwitch.Root>
    </div>
  );
}
export function Row({
  label,
  children,
}: {
  label: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="row">
      <span>{label}</span>
      {children}
    </div>
  );
}
export function SelectRow({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <Row label={label}>
      <span className="select">
        <select
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronsUpDown size={14} />
      </span>
    </Row>
  );
}
export function Swatch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Hint text={label}>
      <span className="swatch" style={{ "--color": value } as CSSProperties}>
        <input
          type="color"
          aria-label={label}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </span>
    </Hint>
  );
}
export const Spinner = () => <span className="spinner" aria-hidden="true" />;
