import { env } from "cloudflare:workers";
import { adminAccess } from "~/lib/admin";
import { applyEdit, describeEdit, parseEdit } from "~/lib/credits/edits";
import { sheetsClient } from "~/lib/credits/load";
import { refusal } from "~/lib/admin-api";
import { record } from "~/lib/log";
import { SheetConflict } from "~/lib/credits/sheet";
import { Sheets, Unanswered } from "~/lib/services/google/sheets";

/* Every change the signed-in pages make to the Sheet comes through here. A
   change to views answers with the `updated at` it wrote, which the page
   reads back before it says Saved. A 409 is a conflict, with what someone
   changed; a 424 wrote nothing; a 504 may have, as Google was sent the write
   and did not say. The page takes any 5xx to mean "may have", since
   Cloudflare answers with them for a Worker it stopped partway. */
export const POST = async (request: Request): Promise<Response> => {
  const access = await adminAccess(request);
  if (!access.allowed) {
    return refusal(access.denial, access.who?.profile);
  }

  const edit = parseEdit(await request.json().catch(() => undefined));
  if ("error" in edit) return new Response(edit.error, { status: 400 });

  const client = sheetsClient();
  if (!(client instanceof Sheets))
    return new Response(
      `The Sheet is not connected: ${client.missing.join(", ")} unset`,
      { status: 424 },
    );

  const who = access.who.profile?.displayName ?? "someone";
  let updatedAt: string | void;
  try {
    updatedAt = await applyEdit(client, edit, who);
  } catch (error) {
    if (error instanceof SheetConflict) {
      await record(env.DB, {
        source: "manual",
        action: "sheet-edit",
        outcome: "skipped",
        summary: `changed since it was opened, so not: ${describeEdit(edit)}`,
        actor: access.who.session.discordUserId,
      });
      return Response.json({ conflict: error.message }, { status: 409 });
    }
    const unanswered = error instanceof Unanswered;
    await record(env.DB, {
      source: "manual",
      action: "sheet-edit",
      outcome: "failed",
      summary: `${unanswered ? "may not have saved" : "could not save"}: ${describeEdit(edit)}`,
      actor: access.who.session.discordUserId,
    });
    return new Response(
      String(error instanceof Error ? error.message : error),
      { status: unanswered ? 504 : 424 },
    );
  }

  await record(env.DB, {
    source: "manual",
    action: "sheet-edit",
    outcome: "ok",
    summary: describeEdit(edit),
    actor: access.who.session.discordUserId,
  });
  return updatedAt
    ? Response.json({ updatedAt })
    : new Response(null, { status: 204 });
};
