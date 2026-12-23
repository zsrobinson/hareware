/* What Settings' sections share: the heading, and a list's look and buttons. */

import { PencilIcon, XIcon } from "lucide-react";
import { Button } from "~/components/ui/button";

export function Section({
  id,
  title,
  action,
  children,
}: {
  id?: string;
  title: string;
  /** at the end of the heading's row */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/* the bordered list each section keeps its rows in */
export const LIST = "divide-y rounded-lg border text-sm";
export const ROW = "flex min-h-11 items-center gap-x-3 py-1.5 pr-1.5 pl-3";

/** the row's own buttons: Edit where there is one, and Remove */
export function RowButtons({
  name,
  onEdit,
  onRemove,
  editRef,
  removeRef,
}: {
  name: string;
  onEdit?: () => void;
  onRemove: () => void;
  editRef?: (element: HTMLElement | null) => void;
  removeRef: (element: HTMLElement | null) => void;
}) {
  return (
    <span className="text-muted-foreground ml-auto flex">
      {onEdit && (
        <Button
          ref={editRef}
          variant="ghost"
          size="icon"
          aria-label={`Edit ${name}`}
          onClick={onEdit}
        >
          <PencilIcon />
        </Button>
      )}
      <Button
        ref={removeRef}
        variant="ghost"
        size="icon"
        aria-label={`Remove ${name}`}
        onClick={onRemove}
      >
        <XIcon />
      </Button>
    </span>
  );
}
