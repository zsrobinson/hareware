import { env } from "cloudflare:workers";
import { AUTOMATIONS, type Automation } from "~/lib/automations/registry";
import { dayBefore, easternInstant, easternNow } from "~/lib/eastern";
import { recent } from "~/lib/log";

/*
  Whether each automation last ran when it should have, for a check that lives
  outside Cloudflare and Discord (.github/workflows/reminder-check.yml). The
  alert in ~/lib/automations/alert is posted by the same Worker with the same
  bot token, so a cron that never fires, or a revoked token, is one it cannot
  report.

  Public, unlike everything else that reads the log, so it answers with when and
  how a run ended and never the row's summary or who was behind it.
*/

/** a patient run can take a quarter of an hour, and is not late until then */
const GRACE_MS = 30 * 60_000;

/** the last time it should have run by `now` */
function lastDue(automation: Automation, now: Date): Date {
  const eastern = easternNow(new Date(now.getTime() - GRACE_MS));
  const day =
    eastern.hour >= automation.hour ? eastern.date : dayBefore(eastern.date);
  return easternInstant(day, automation.hour);
}

async function check(db: D1Database, automation: Automation, now: Date) {
  const due = lastDue(automation, now);
  const rows = await recent(db, [automation.action], 20);
  const since = rows.filter((row) => row.at * 1000 >= due.getTime());
  /* a run by hand that worked makes up for one that did not */
  const worked = since.find(
    (row) => row.outcome === "ok" || row.outcome === "skipped",
  );
  const ran = worked ?? since[0];

  return {
    automation: automation.id,
    healthy: worked !== undefined,
    due: due.toISOString(),
    ran: ran ? new Date(ran.at * 1000).toISOString() : null,
    outcome: ran?.outcome ?? "did not run",
  };
}

export const GET = async (): Promise<Response> => {
  const now = new Date();
  try {
    if (!env.DB) throw new Error("no log is bound");
    const db = env.DB;
    const checks = await Promise.all(AUTOMATIONS.map((a) => check(db, a, now)));
    const healthy = checks.every((one) => one.healthy);
    return Response.json(checks, {
      status: healthy ? 200 : 503,
      headers: {
        /* anyone may ask, so the edge answers most of them */
        "cache-control": healthy
          ? "public, max-age=0, s-maxage=60"
          : "no-store",
      },
    });
  } catch (error) {
    console.error("[health] could not read the log", error);
    return new Response("could not read the log", {
      status: 503,
      headers: { "cache-control": "no-store" },
    });
  }
};
