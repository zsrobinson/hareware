import {
  useMutation,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { createElement } from "react";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import type { Edit } from "~/lib/credits/edits";
import { save, tellFailure } from "./write-sheet";

type Save = { edit: Edit; done?: string; undo?: Edit };

/* the row that offered Undo has usually gone by then, so it owns nothing */
async function undoWith(queryClient: QueryClient, edit: Edit) {
  try {
    await save(queryClient, () => edit);
    toast.success("Undone");
  } catch (error) {
    await tellFailure(queryClient, error, "Not undone");
  }
}

/**
 * Saves an edit to the Sheet, then reloads the archive so every page shows
 * it. `done` is the toast on success; a failure says what the server said.
 * An `undo` puts an Undo button on that toast. A removal does not come here:
 * `useRemovals` undoes it in the row it took away.
 */
export function useEdit() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ edit }: Save) => save(queryClient, () => edit),
    onSuccess: (_, { done, undo }) => {
      if (!done) return;
      if (!undo) return void toast.success(done);
      const id = toast.success(done, {
        /* long enough to reach for on a phone */
        duration: 8000,
        /* the outline Undo a removed row offers, not sonner's filled one */
        action: createElement(
          Button,
          {
            variant: "outline",
            size: "sm",
            className: "ml-auto",
            onClick: () => {
              toast.dismiss(id);
              void undoWith(queryClient, undo);
            },
          },
          "Undo",
        ),
      });
    },
    onError: (error) => tellFailure(queryClient, error),
  });
}
