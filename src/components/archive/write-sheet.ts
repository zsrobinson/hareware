/*
  Sending a change to the Sheet, and what the answer means. An edit says what
  it changes and what that was, so the Worker can refuse it where someone else
  changed the same thing; what is told apart here is a change that was refused
  and one nobody can say landed.
*/

import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { Edit } from "~/lib/credits/edits";
import type { SheetPayload } from "~/lib/credits/load";
import { fetchWithin } from "~/lib/fetch-within";
import { failureOf, GATED_LIMIT_MS, Refused } from "~/lib/gated";
import { readSheetPayload, SHEET_KEY } from "./archive-data";

/** someone else changed the same thing first, so nothing was written */
export class Conflict extends Error {}

/** the answer was lost: the Sheet may hold the change, or not */
export class Unconfirmed extends Error {}

/** what /api/sheet answered; throws what it, or the network, said instead */
export async function post(edit: Edit): Promise<{ updatedAt?: unknown }> {
  const response = await fetchWithin(
    "/api/sheet",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(edit),
    },
    { limit: GATED_LIMIT_MS },
  ).catch((error: unknown) => {
    throw new Unconfirmed(
      error instanceof Error ? error.message : String(error),
    );
  });
  type Body = { updatedAt?: unknown; conflict?: string };
  if (response.ok) return (await response.json().catch(() => ({}))) as Body;
  if (response.status === 409) {
    const { conflict } = (await response.json().catch(() => ({}))) as Body;
    throw new Conflict(conflict ?? "Someone changed this meanwhile");
  }
  const error = await failureOf(response);
  /* the route answers below 500 when it wrote nothing (~/server/api/sheet),
     and the gate refuses before it. Any other 5xx, Cloudflare's own among
     them, may be a write cut off on the way */
  if (response.status < 500 || error instanceof Refused) throw error;
  throw new Unconfirmed(error.message);
}

/* one change at a time from this window, whatever kind it is: two at once
   would each read the tab before the other wrote it. The page already shows
   those still waiting as made, so closing it before they are sent asks first */
let last: Promise<unknown> = Promise.resolve();
let unsent = 0;
const askFirst = (event: BeforeUnloadEvent) => event.preventDefault();
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (unsent++ === 0) window.addEventListener("beforeunload", askFirst);
  const next = last.then(work).finally(() => {
    if (--unsent === 0) window.removeEventListener("beforeunload", askFirst);
  });
  last = next.catch(() => {});
  return next;
}

/**
 * Writes one edit and rereads the Sheet, before the next is worked out: so
 * `edit` is made when its turn comes, from what the page then holds
 */
export const save = (queryClient: QueryClient, edit: () => Edit) =>
  inTurn(async () => {
    await post(edit());
    await queryClient.invalidateQueries({ queryKey: SHEET_KEY });
  });

/**
 * The Sheet as it is now, put on the page. A read already on its way may be
 * from before a write, so it is dropped rather than joined. Throws if the
 * Sheet cannot be read, leaving the page and what is typed in it alone
 */
export async function reread(queryClient: QueryClient): Promise<SheetPayload> {
  await queryClient.cancelQueries({ queryKey: SHEET_KEY });
  const payload = await readSheetPayload();
  if (payload.sheet.status === "failed") throw new Error(payload.sheet.reason);
  queryClient.setQueryData(SHEET_KEY, payload);
  return payload;
}

/**
 * What a refusal says. Someone whose session ran out was let in, and keeps
 * the page and what they typed, to save once signed in again. For anyone
 * else, asking the gate again puts the refusal in place of the page, rather
 * than leaving names on screen that they may no longer see
 */
export function refusedWords(queryClient: QueryClient, error: Refused): string {
  if (error.body.denial === "signed-out")
    return "you're signed out. Sign in from another tab, then try again here";
  void queryClient.invalidateQueries({ queryKey: SHEET_KEY });
  return error.message;
}

/** says why a change was not made, or that nobody can tell */
export async function tellFailure(
  queryClient: QueryClient,
  failure: unknown,
  not = "Not saved",
) {
  const error = failure as Error;
  if (error instanceof Refused)
    return void toast.error(`${not}: ${refusedWords(queryClient, error)}`);
  if (!(error instanceof Conflict || error instanceof Unconfirmed))
    return void toast.error(`${not}: ${error.message}`);

  const now = await reread(queryClient).then(
    () => "The page now shows what the Sheet holds",
    () => "Reload the page to see what the Sheet holds",
  );
  if (error instanceof Conflict)
    toast.error(`${not}: ${error.message}. ${now}.`);
  else
    toast.warning(
      `HareWare can't tell whether that went through (${error.message}). ${now}: check before trying again.`,
    );
}
