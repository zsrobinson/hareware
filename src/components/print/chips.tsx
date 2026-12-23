/*
  One of a few, all in view: Mixam's paper weights, colour or grayscale,
  bindings. A radio group underneath, so the arrow keys move along it.
*/

import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { buttonVariants } from "~/components/ui/button";
import { cn } from "~/lib/utils";

export type ChipOption<T> = {
  id: T;
  label: string;
  /** a second line, for a card */
  note?: string;
  disabled?: boolean;
};

export function Chips<T extends string | number>({
  label,
  value,
  options,
  onChange,
  cards = false,
  disabled = false,
}: {
  label: string;
  value: T;
  options: ChipOption<T>[];
  onChange: (value: T) => void;
  /** larger, two to a row, with notes */
  cards?: boolean;
  disabled?: boolean;
}) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      disabled={disabled}
      onValueChange={(next) => onChange(next as T)}
      className={cn(
        cards ? "grid grid-cols-2 gap-2" : "flex flex-wrap gap-1.5",
      )}
    >
      {options.map((option) => (
        <Radio.Root
          key={option.id}
          value={option.id}
          disabled={option.disabled}
          className={cn(
            buttonVariants({ variant: "outline", size: cards ? "lg" : "sm" }),
            "group/chip data-checked:border-primary data-checked:bg-primary/10 data-checked:text-foreground dark:data-checked:border-primary dark:data-checked:bg-primary/15",
            cards &&
              "h-auto flex-col items-start gap-0.5 px-3 py-2 text-left whitespace-normal",
          )}
        >
          <span>{option.label}</span>
          {option.note && (
            <span className="text-muted-foreground group-data-checked/chip:text-foreground/70 text-xs font-normal tabular-nums">
              {option.note}
            </span>
          )}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}
