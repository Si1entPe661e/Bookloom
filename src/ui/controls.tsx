import {
  useId,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type InputHTMLAttributes,
  type ReactNode,
} from "react";

export function IconButton({
  label,
  hint,
  className = "",
  children,
  ...rest
}: {
  label: string;
  hint?: string;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={`icon-button ${className}`}
      aria-label={label}
      title={hint || label}
      {...rest}
    >
      {children}
    </button>
  );
}

// One choice out of a few, always all visible.
export function ToggleGroup<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
  className = "",
}: {
  label: string;
  value: T;
  options: readonly {
    value: T;
    label: string;
    icon?: ReactNode;
    // Shows the icon alone; the label stays its accessible name.
    iconOnly?: boolean;
  }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div
      className={`toggle-group ${className}`}
      role="radiogroup"
      aria-label={label}
      onKeyDown={(event) => {
        const step = {
          ArrowRight: 1,
          ArrowDown: 1,
          ArrowLeft: -1,
          ArrowUp: -1,
        }[event.key];
        if (!step || disabled) return;
        event.preventDefault();
        event.stopPropagation();
        const index = options.findIndex((option) => option.value === value);
        const next = (index + step + options.length) % options.length;
        onChange(options[next].value);
        (
          event.currentTarget.children[next] as HTMLElement | undefined
        )?.focus();
      }}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          aria-label={option.iconOnly ? option.label : undefined}
          title={option.iconOnly ? option.label : undefined}
          tabIndex={option.value === value ? 0 : -1}
          disabled={disabled}
          onClick={() => {
            if (option.value !== value) onChange(option.value);
          }}
        >
          {option.icon}
          {!option.iconOnly && <span>{option.label}</span>}
        </button>
      ))}
    </div>
  );
}

export function Range({
  value,
  min,
  max,
  style,
  ...rest
}: {
  value: number;
  min: number;
  max: number;
} & Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "value" | "min" | "max" | "type"
>) {
  return (
    <input
      type="range"
      className="scale"
      value={value}
      min={min}
      max={max}
      style={
        {
          ...style,
          "--fill": `${((value - min) / (max - min)) * 100}%`,
        } as CSSProperties
      }
      {...rest}
    />
  );
}

export function SliderRow({
  label,
  name = label,
  value,
  shown,
  onChange,
  ...rest
}: {
  label: string;
  // The accessible name when the visible label is too short on its own.
  name?: string;
  value: number;
  shown: string;
  min: number;
  max: number;
  step: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="slider-row">
      <span>{label}</span>
      <output>{shown}</output>
      <Range
        aria-label={name}
        aria-valuetext={shown}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        {...rest}
      />
    </label>
  );
}

export function SwitchRow({
  label,
  detail,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  detail?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="row switch-row">
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        className="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
    </label>
  );
}

export function Row({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="row">
      <span>{label}</span>
      {children}
    </div>
  );
}

export function Section({
  title,
  action,
  children,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="section" aria-labelledby={title ? id : undefined}>
      {title && (
        <header>
          <h2 id={id}>{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function StatusPage({
  icon,
  title,
  children,
}: {
  icon?: ReactNode;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="status-page">
      {icon}
      <h1>{title}</h1>
      {children}
    </div>
  );
}
