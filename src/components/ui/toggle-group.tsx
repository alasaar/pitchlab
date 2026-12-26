"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Hand-rolled ToggleGroup (no Radix dependency) with the shadcn-style API.
 * Supports single/multiple, controlled and uncontrolled usage.
 */

type Variant = "default" | "outline";
type Size = "default" | "sm";

interface ToggleGroupContextValue {
  value: string[];
  onToggle: (v: string) => void;
  size: Size;
  variant: Variant;
}

const ToggleGroupContext = React.createContext<ToggleGroupContextValue | null>(null);

function useToggleGroup(): ToggleGroupContextValue {
  const ctx = React.useContext(ToggleGroupContext);
  if (!ctx) throw new Error("ToggleGroupItem must be used inside ToggleGroup");
  return ctx;
}

interface ToggleGroupBaseProps {
  variant?: Variant;
  size?: Size;
  className?: string;
  children?: React.ReactNode;
}

interface ToggleGroupSingleProps extends ToggleGroupBaseProps {
  type: "single";
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
}

interface ToggleGroupMultipleProps extends ToggleGroupBaseProps {
  type: "multiple";
  value?: string[];
  defaultValue?: string[];
  onValueChange?: (value: string[]) => void;
}

export type ToggleGroupProps = ToggleGroupSingleProps | ToggleGroupMultipleProps;

function ToggleGroup(props: ToggleGroupProps) {
  const { type, value, defaultValue, onValueChange, variant = "default", size = "default", className, children } = props;
  const initial =
    type === "multiple"
      ? (defaultValue as string[] | undefined) ?? []
      : (defaultValue as string | undefined) !== undefined
        ? [defaultValue as string]
        : [];
  const [internal, setInternal] = React.useState<string[]>(initial);

  // Sync with controlled value when provided.
  React.useEffect(() => {
    if (value === undefined) return;
    setInternal(type === "multiple" ? (value as string[]) : value ? [value as string] : []);
  }, [value, type]);

  const current = value !== undefined ? internal : internal;

  const handleToggle = React.useCallback(
    (v: string) => {
      let next: string[];
      if (type === "single") {
        next = current.includes(v) ? [] : [v];
      } else {
        next = current.includes(v) ? current.filter((x) => x !== v) : [...current, v];
      }
      setInternal(next);
      if (type === "single") {
        (onValueChange as ((val: string) => void) | undefined)?.(next[0] ?? "");
      } else {
        (onValueChange as ((val: string[]) => void) | undefined)?.(next);
      }
    },
    [current, onValueChange, type],
  );

  const ctx = React.useMemo(
    () => ({ value: current, onToggle: handleToggle, size, variant }),
    [current, handleToggle, size, variant],
  );

  return (
    <ToggleGroupContext.Provider value={ctx}>
      <div
        role="group"
        className={cn(
          "flex items-center gap-0.5 rounded-xl border border-border bg-white/[0.03] p-0.5",
          variant === "outline" && "bg-transparent",
          className,
        )}
      >
        {children}
      </div>
    </ToggleGroupContext.Provider>
  );
}
ToggleGroup.displayName = "ToggleGroup";

export interface ToggleGroupItemProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "value"> {
  value: string;
}

const ToggleGroupItem = React.forwardRef<HTMLButtonElement, ToggleGroupItemProps>(
  ({ className, value, children, ...props }, ref) => {
    const { value: groupValue, onToggle, size, variant } = useToggleGroup();
    const isOn = groupValue.includes(value);
    return (
      <button
        ref={ref}
        type="button"
        role="radio"
        aria-checked={isOn}
        data-state={isOn ? "on" : "off"}
        onClick={() => onToggle(value)}
        className={cn(
          "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium text-muted-foreground transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 cursor-pointer hover:text-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
          size === "sm" ? "h-7 px-2.5 text-[11px]" : "h-8 px-3 text-xs",
          variant === "default" &&
            "data-[state=on]:bg-primary/15 data-[state=on]:text-primary data-[state=on]:shadow-[inset_0_0_0_1px_rgba(163,230,53,0.2)]",
          variant === "outline" && "border border-transparent data-[state=on]:border-primary/30",
          className,
        )}
        {...props}
      >
        {children}
      </button>
    );
  },
);
ToggleGroupItem.displayName = "ToggleGroupItem";

export { ToggleGroup, ToggleGroupItem };
