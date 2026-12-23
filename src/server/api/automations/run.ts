import { env } from "cloudflare:workers";
import { adminAccess } from "~/lib/admin";
import { refusal } from "~/lib/admin-api";
import { ALL, runAutomations, type Which } from "~/lib/automations/run";
import { automation } from "~/lib/automations/registry";

/** a constant-time comparison */
function matches(given: string, expected: string) {
  if (given.length !== expected.length) return false;

  let difference = 0;
  for (let i = 0; i < given.length; i++) {
    difference |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  }

  return difference === 0;
}

const OPTIONS = new Set(["only", "dry", "silent"]);

/*
  Fires the automations by hand: a bearer secret from a terminal, or an
  @Editorial Board session. The secret goes in the header because Cloudflare
  logs urls.
*/
export const POST = async (request: Request): Promise<Response> => {
  const expected = env.REMINDERS_TRIGGER_SECRET;

  if (!expected) {
    return new Response("manual trigger is not configured", { status: 404 });
  }

  const given = request.headers.get("authorization")?.replace(/^Bearer /, "");
  let actor: string | undefined;

  if (!(given && matches(given, expected))) {
    const access = await adminAccess(request);
    /* the same refusals as every gated API, so an outage is a 503 */
    if (!access.allowed) return refusal(access.denial, access.who?.profile);
    actor = access.who.session.discordUserId;
  }

  const query = new URL(request.url).searchParams;

  /* a misspelt or misplaced "dry" would otherwise post for real */
  const unknown = [...query.keys()].find((key) => !OPTIONS.has(key));
  if (unknown !== undefined) {
    return new Response(`unknown option: ${unknown}`, { status: 400 });
  }
  if (await request.text()) {
    return new Response("options go in the address, not the body", {
      status: 400,
    });
  }

  /* `?only=<id>` fires one; all by default */
  const only = query.get("only");
  if (only !== null && !automation(only)) {
    return new Response(`unknown automation: ${only}`, { status: 400 });
  }

  const which: Which = only === null ? ALL : new Set([automation(only)!.id]);

  /* `?dry` posts nothing and `?silent` pings nobody, for this request only
     (docs/agents/silent-failures.md). Naming one is asking for it, whatever its
     value, `0` included: a ping cannot be taken back, and leaving it out is how
     to post for real */
  const options: Env = {
    ...env,
    ...(query.has("dry") ? { REMINDERS_DRY_RUN: "1" } : {}),
    ...(query.has("silent") ? { REMINDERS_NO_PING: "1" } : {}),
  };

  const report = await runAutomations(
    options,
    new Date(),
    which,
    "manual",
    actor,
  );

  return new Response(JSON.stringify(report, null, 2), {
    headers: {
      "content-type": "application/json",
      "cache-control": "private, no-store",
    },
  });
};
