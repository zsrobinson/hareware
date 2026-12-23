import { env, waitUntil } from "cloudflare:workers";
import { record } from "~/lib/log";
import { DISCORD_PUBLIC_KEY } from "~/lib/services/discord/config";
import {
  describePress,
  handleInteraction,
  type Interaction,
} from "~/lib/services/discord/interactions";
import { verifyInteraction } from "~/lib/services/discord/verify";

/* Discord's interactions endpoint. Answers nothing it cannot verify. */
export const POST = async (request: Request): Promise<Response> => {
  const body = await verifyInteraction(request, DISCORD_PUBLIC_KEY);

  // Discord checks for a 401 before it accepts the endpoint url
  if (body === undefined) {
    return new Response("invalid request signature", { status: 401 });
  }

  let interaction: unknown;
  try {
    interaction = JSON.parse(body);
  } catch {
    return new Response("malformed interaction", { status: 400 });
  }

  const press = interaction as Interaction;
  const reply = handleInteraction(press);
  if (!reply) return new Response("unhandled interaction", { status: 400 });

  const summary = describePress(press, reply);
  if (summary) {
    /* not awaited: Discord drops an answer that takes over three seconds, and
       a slow log must not cost somebody their press */
    waitUntil(
      record(env.DB, {
        source: "button",
        action: "mark-posted",
        outcome: "ok",
        summary,
        actor: press.member?.user?.id ?? press.user?.id,
      }),
    );
  }

  return Response.json(reply, {
    headers: { "cache-control": "private, no-store" },
  });
};
