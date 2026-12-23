import { afterEach, expect, test, vi } from "vitest";
import { testLog } from "~/lib/db/test-log";
import { recent, record } from "~/lib/log";
import { ALL, runAutomations, runScheduled } from "./run";
import { announcedWindow, sendSocialPing } from "./social";
import { SOCIAL_ROLE_IDS } from "./config";
import { postedId } from "~/lib/services/discord/posted-button";

const env = { DISCORD_BOT_TOKEN: "bot-token" } as unknown as Env;

/** 2026-09-03 was a thursday; 12:00 utc is 8am eastern */
const eightAm = new Date("2026-09-03T12:00:00Z");

/** a post as the REST API returns one: `date_gmt` carries no Z */
const post = (title: string, dateGmt: string, slug: string, id = 1) => ({
  id,
  date_gmt: dateGmt,
  link: `https://theumdhare.com/2026/09/03/${slug}/`,
  title: { rendered: title },
  categories: [103],
});

function mockWordPress(posts: unknown[] | string) {
  const discord = vi.fn();
  const wordpress = vi.fn();

  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      if (String(input).includes("discord.com")) {
        discord(JSON.parse(init!.body as string));
        return new Response(JSON.stringify({ components: Array(40).fill({}) }));
      }
      wordpress(String(input));
      return new Response(
        typeof posts === "string" ? posts : JSON.stringify(posts),
      );
    }),
  );

  return { discord, wordpress };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("pings the day's role with what published since the last run", async () => {
  const { discord } = mockWordPress([
    post(
      "Looney&#8217;s line wraps around Earth",
      "2026-09-03T10:00:00",
      "looneys",
    ),
  ]);

  const result = await sendSocialPing(env, eightAm);
  expect(result.summary).toBe(
    "Announced 1 article published since Wed, Sep 2, 8:00 AM",
  );

  const body = discord.mock.calls[0]![0];
  expect(body.components[0].content).toContain(
    `<@&${SOCIAL_ROLE_IDS.Thursday}>`,
  );
  expect(body.components[0].content).toContain(
    "**Looney’s line wraps around Earth**",
  );
  expect(body.allowed_mentions.roles).toEqual([SOCIAL_ROLE_IDS.Thursday]);
});

test.each([
  /* when it runs, and the window's two ends */
  ["at 8am", "2026-09-03T12:00:00Z", "2026-09-02T12", "2026-09-03T12"],
  ["just after", "2026-09-03T12:00:09Z", "2026-09-02T12", "2026-09-03T12"],
  ["that night", "2026-09-04T03:59:00Z", "2026-09-02T12", "2026-09-03T12"],
  ["at 7am", "2026-09-03T11:00:00Z", "2026-09-01T12", "2026-09-02T12"],
  /* clocks go back on November 1 and forward on March 14 */
  [
    "the day clocks go back",
    "2026-11-01T13:00:00Z",
    "2026-10-31T12",
    "2026-11-01T13",
  ],
  ["7am that day", "2026-11-01T12:00:00Z", "2026-10-30T12", "2026-10-31T12"],
  ["its second 1am", "2026-11-01T06:30:00Z", "2026-10-30T12", "2026-10-31T12"],
  ["the day after", "2026-11-02T13:00:00Z", "2026-11-01T13", "2026-11-02T13"],
  [
    "the day clocks go forward",
    "2027-03-14T12:00:00Z",
    "2027-03-13T13",
    "2027-03-14T12",
  ],
  ["7am that day", "2027-03-14T11:00:00Z", "2027-03-12T13", "2027-03-13T13"],
  ["the day after", "2027-03-15T12:00:00Z", "2027-03-14T12", "2027-03-15T12"],
])("announces the day up to the last 8am: run %s", (_, now, since, until) => {
  expect(announcedWindow(new Date(now))).toEqual({
    since: new Date(`${since}:00:00Z`),
    until: new Date(`${until}:00:00Z`),
  });
});

/* yesterday's 8am never ran, and somebody makes up for it at each of these */
test.each([
  ["at 10am", "2026-09-02T14:00:00Z"],
  ["at 7am, just before the next", "2026-09-03T11:00:00Z"],
])("a missed morning made up %s: every article once", async (_, byHand) => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const { discord } = mockWordPress([
    post("Before", "2026-09-02T11:00:00", "before-the-missed-run", 1),
    post("Between", "2026-09-02T13:00:00", "after-the-missed-run", 2),
    post("Early", "2026-09-03T10:30:00", "early-next-morning", 3),
  ]);

  vi.useFakeTimers({ now: new Date(byHand) });
  await runAutomations(env, new Date(), ALL);
  await runScheduled(
    {
      scheduledTime: eightAm.getTime(),
      cron: "0 * * * *",
    } as ScheduledController,
    env,
  );

  const slugs = (call: number) =>
    JSON.stringify(discord.mock.calls[call]![0]).match(/posted:[\w-]+/g);
  expect(slugs(0)).toEqual([postedId("before-the-missed-run")]);
  expect(slugs(1)).toEqual([
    postedId("after-the-missed-run"),
    postedId("early-next-morning"),
  ]);
});

test("a run later in the day says which day it looked at", async () => {
  mockWordPress([post("Nine", "2026-09-03T13:00:00", "nine")]);

  const tenAm = new Date("2026-09-03T14:00:00Z");
  expect((await sendSocialPing(env, tenAm)).summary).toBe(
    "Nothing new between Wed, Sep 2, 8:00 AM and Thu, Sep 3, 8:00 AM",
  );
});

test("a post from after yesterday's 8am is announced; one from before is not", async () => {
  /* the API is asked for a day early, so it can hand back both */
  const { discord } = mockWordPress([
    post("Already announced", "2026-09-02T11:59:00", "old", 1),
    post("Went up at 9am yesterday", "2026-09-02T13:00:00", "nine", 2),
  ]);

  await sendSocialPing(env, eightAm);

  const body = JSON.stringify(discord.mock.calls[0]![0]);
  expect(body).toContain("Went up at 9am yesterday");
  expect(body).not.toContain("Already announced");
});

test("asks WordPress for posts after the window, early enough for its local dates", async () => {
  const { wordpress } = mockWordPress([]);

  await sendSocialPing(env, eightAm);

  const url = new URL(wordpress.mock.calls[0]![0]);
  expect(url.pathname).toBe("/wp-json/wp/v2/posts");
  expect(Date.parse(url.searchParams.get("after")!)).toBeLessThan(
    Date.parse("2026-09-02T12:00:00Z"),
  );
});

test("offers marking posted, and a link into the post generator", async () => {
  const { discord } = mockWordPress([
    post("A headline", "2026-09-03T10:00:00", "a-headline"),
  ]);

  await sendSocialPing(env, eightAm);

  const [mark, open] = discord.mock.calls[0]![0].components[1].components;
  expect(mark.label).toBe("Not posted");
  expect(mark.style).toBe(4);
  expect(mark.custom_id).toBe(postedId("a-headline"));
  expect(open.url).toContain("/generate?article=a-headline");
});

test("each article gets its own button, separated", async () => {
  const { discord } = mockWordPress([
    post("One", "2026-09-03T10:00:00", "one", 1),
    post("Two", "2026-09-03T11:00:00", "two", 2),
  ]);

  await sendSocialPing(env, eightAm);

  const components = discord.mock.calls[0]![0].components;
  expect(components.map((c: { type: number }) => c.type)).toEqual([
    10, 1, 14, 10, 1,
  ]);
  expect(components[1].components[0].custom_id).toBe(postedId("one"));
  expect(components[4].components[0].custom_id).toBe(postedId("two"));
});

test("a quiet day is skipped, not failed", async () => {
  const { discord } = mockWordPress([]);

  const result = await sendSocialPing(env, eightAm);

  expect(result.outcome).toBe("skipped");
  expect(result.summary).toBe("Nothing new since Wed, Sep 2, 8:00 AM");
  expect(discord).not.toHaveBeenCalled();
});

test("a throttled WordPress is a failure, not a quiet day", async () => {
  /* wordpress.com's throttle page can come back with a 200 */
  mockWordPress("<html>429 Too Many Requests</html>");

  const result = await sendSocialPing(env, eightAm);

  expect(result.outcome).toBe("failed");
  expect(result.summary).toContain("Could not read WordPress");
});

test("says what is unset rather than throwing", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);

  const result = await sendSocialPing({} as Env, eightAm);

  expect(result.outcome).toBe("misconfigured");
  expect(result.summary).toBe("Not set up: DISCORD_BOT_TOKEN is unset");
  expect(fetchMock).not.toHaveBeenCalled();
});

test("a day with no poster role is not set up, and posts nothing", async () => {
  const { discord } = mockWordPress([
    post("A headline", "2026-09-03T10:00:00", "a-headline"),
  ]);
  const thursday = SOCIAL_ROLE_IDS.Thursday;
  SOCIAL_ROLE_IDS.Thursday = undefined;

  const result = await sendSocialPing(env, eightAm).finally(() => {
    SOCIAL_ROLE_IDS.Thursday = thursday;
  });

  expect(result.outcome).toBe("misconfigured");
  expect(result.summary).toBe("Not set up: no poster role for Thursday");
  expect(discord).not.toHaveBeenCalled();
});

test("articles past the limit are counted at the end of the message", async () => {
  const { discord } = mockWordPress(
    Array.from({ length: 12 }, (_, i) =>
      post(`Article ${i}`, "2026-09-03T10:00:00", `article-${i}`, i),
    ),
  );

  const result = await sendSocialPing(env, eightAm);

  const components = discord.mock.calls[0]![0].components;
  const buttons = components.filter((c: { type: number }) => c.type === 1);
  expect(buttons).toHaveLength(7);
  expect(components.at(-1)).toEqual({ type: 10, content: "+5 more" });
  expect(result.summary).toBe(
    "Announced 12 articles published since Wed, Sep 2, 8:00 AM (7 listed, +5 more)",
  );
});

test("a busy morning stays inside Discord's forty components, buttons included", async () => {
  const { discord } = mockWordPress(
    Array.from({ length: 30 }, (_, i) =>
      post(`Article ${i}`, "2026-09-03T10:00:00", `article-${i}`, i),
    ),
  );

  await sendSocialPing(env, eightAm);

  type Node = { components?: Node[] };
  const count = (nodes: Node[]): number =>
    nodes.reduce((n, node) => n + 1 + count(node.components ?? []), 0);
  expect(count(discord.mock.calls[0]![0].components)).toBeLessThanOrEqual(40);
});

test("a full message has no count at the end", async () => {
  const { discord } = mockWordPress(
    Array.from({ length: 7 }, (_, i) =>
      post(`Article ${i}`, "2026-09-03T10:00:00", `article-${i}`, i),
    ),
  );

  await sendSocialPing(env, eightAm);

  expect(JSON.stringify(discord.mock.calls[0]![0])).not.toContain("more");
});

/* `inert()` has its own tests; this checks the ping calls it */
test("a headline cannot ping the server through the ping", async () => {
  const { discord } = mockWordPress([
    post("@everyone read this", "2026-09-03T10:00:00", "x"),
  ]);

  await sendSocialPing(env, eightAm);

  const body = JSON.stringify(discord.mock.calls[0]?.[0]);
  expect(body).toContain("everyone");
  expect(body).toContain(`<@&${SOCIAL_ROLE_IDS.Thursday}>`);
  expect(body).not.toContain("@everyone");
});

test("a headline keeps its own asterisks, inside the bold", async () => {
  const { discord } = mockWordPress([
    post("&#8220;Oh f**k it&#8221;", "2026-09-03T10:00:00", "x"),
  ]);

  await sendSocialPing(env, eightAm);

  expect(discord.mock.calls[0]![0].components[0].content).toBe(
    `<@&${SOCIAL_ROLE_IDS.Thursday}> **“Oh f\\*\\*k it”**`,
  );
});

test("posts that lost their dates are a failure, not a quiet day", async () => {
  const { date_gmt: _, ...undated } = post("A headline", "", "a-headline");
  mockWordPress([undated]);

  const result = await sendSocialPing(env, eightAm);

  expect(result.outcome).toBe("failed");
  expect(result.summary).toContain("has no date");
});

/* WordPress out for the first `minutes` after 8am, then back with an article */
function outage(minutes: number) {
  vi.useFakeTimers({ now: eightAm });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { discord } = mockWordPress([
    post("A headline", "2026-09-03T10:00:00", "a-headline"),
  ]);
  const answering = fetch;
  const back = eightAm.getTime() + minutes * 60_000;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) =>
    Date.now() < back
      ? new Response(null, { status: 503 })
      : answering(input, init),
  );
  return discord;
}

async function runThroughOutage(minutes: number, patient: boolean) {
  const discord = outage(minutes);
  let took = 0;
  const run = sendSocialPing(env, eightAm, patient).finally(() => {
    took = Date.now() - eightAm.getTime();
  });
  await vi.runAllTimersAsync();
  return { result: await run, discord, took };
}

test("the scheduled run waits out a short WordPress outage, and posts once", async () => {
  const { result, discord } = await runThroughOutage(5, true);

  expect(result.outcome).toBe("ok");
  expect(discord).toHaveBeenCalledOnce();
});

test("a longer outage fails the run well inside a cron's 15 minutes", async () => {
  const { result, discord, took } = await runThroughOutage(60, true);

  expect(result.outcome).toBe("failed");
  expect(discord).not.toHaveBeenCalled();
  expect(took).toBeLessThan(10 * 60_000);
});

test("a run by hand answers at once rather than waiting", async () => {
  const { result, took } = await runThroughOutage(5, false);

  expect(result.outcome).toBe("failed");
  expect(took).toBeLessThan(10_000);
});

/* the morning's cron, and somebody who sees no reminder `minutes` later and
   runs it; WordPress is back after three */
async function runByHandMeanwhile(db: D1Database, minutes: number) {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  const discord = outage(3);
  const live = { ...env, DB: db } as Env;

  const cron = runScheduled(
    {
      scheduledTime: eightAm.getTime(),
      cron: "0 * * * *",
    } as ScheduledController,
    live,
  );
  await vi.advanceTimersByTimeAsync(minutes * 60_000);
  expect(discord).not.toHaveBeenCalled();
  const hand = runAutomations(live, new Date(), ALL);
  await vi.advanceTimersByTimeAsync(10_000);
  await hand;
  const byHand = discord.mock.calls.length;

  await vi.runAllTimersAsync();
  await cron;
  return { byHand, all: discord.mock.calls.length };
}

test("a reminder sent by hand during the wait is not sent again", async () => {
  const db = testLog();
  expect(await runByHandMeanwhile(db, 4)).toEqual({ byHand: 1, all: 1 });

  const [cron, hand] = await recent(db, ["social-ping"]);
  expect(hand).toMatchObject({ source: "manual", outcome: "ok" });
  expect(cron).toMatchObject({
    source: "cron",
    outcome: "skipped",
    summary: "Already sent by hand this morning",
  });
});

test("a run by hand that failed during the wait leaves the cron to post", async () => {
  const db = testLog();
  expect(await runByHandMeanwhile(db, 1)).toEqual({ byHand: 0, all: 1 });

  const [cron, hand] = await recent(db, ["social-ping"]);
  expect(hand).toMatchObject({ source: "manual", outcome: "failed" });
  expect(cron).toMatchObject({ source: "cron", outcome: "ok" });
});

test("yesterday's reminder does not count as this morning's", async () => {
  const db = testLog();
  vi.useFakeTimers({ now: eightAm.getTime() - 24 * 3600_000 });
  await record(db, {
    source: "cron",
    action: "social-ping",
    outcome: "ok",
    summary: "",
  });

  const discord = outage(3);
  const run = sendSocialPing({ ...env, DB: db }, eightAm, true);
  await vi.runAllTimersAsync();

  expect((await run).outcome).toBe("ok");
  expect(discord).toHaveBeenCalledOnce();
});
