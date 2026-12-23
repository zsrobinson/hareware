import { afterEach, expect, test, vi } from "vitest";

/* `cloudflare:workers` exists only in workerd, so it is stubbed per test */
const workers = vi.hoisted(() => ({ env: {} as Record<string, string> }));
vi.mock("cloudflare:workers", () => workers);

const { POST } = await import("./run");

const SECRET = "a".repeat(64);

const call = (
  env: Record<string, string>,
  auth?: string,
  query = "",
  body?: string,
) => {
  Object.assign(workers.env, env);
  return POST(
    new Request(`https://hareware.test/api/automations/run${query}`, {
      method: "POST",
      headers: auth ? { authorization: auth } : {},
      body,
    }),
  );
};

afterEach(() => {
  for (const key of Object.keys(workers.env)) delete workers.env[key];
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("does not exist until a secret is configured", async () => {
  expect((await call({})).status).toBe(404);
});

test("refuses a request with no credentials", async () => {
  const response = await call({ REMINDERS_TRIGGER_SECRET: SECRET });
  expect(response.status).toBe(401);
});

test("refuses the wrong secret", async () => {
  const response = await call(
    { REMINDERS_TRIGGER_SECRET: SECRET },
    `Bearer ${"b".repeat(64)}`,
  );
  expect(response.status).toBe(401);
});

test("refuses a prefix of the right secret", async () => {
  const response = await call(
    { REMINDERS_TRIGGER_SECRET: SECRET },
    `Bearer ${"a".repeat(63)}`,
  );
  expect(response.status).toBe(401);
});

/* the panel's own refusal: a Discord outage is not "unauthorized" */
test("says it could not check a signed-in editor during an outage", async () => {
  const { createSessionCookie } = await import("~/lib/session");
  const secret = "s".repeat(32);
  const cookie = (
    await createSessionCookie({ discordUserId: "342850506328117249" }, secret)
  ).split(";")[0]!;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("network");
    }),
  );
  Object.assign(workers.env, {
    REMINDERS_TRIGGER_SECRET: SECRET,
    SESSION_SECRET: secret,
    DISCORD_BOT_TOKEN: "bot",
  });

  const response = await POST(
    new Request("https://hareware.test/api/automations/run", {
      method: "POST",
      headers: { cookie },
    }),
  );
  vi.unstubAllGlobals();
  vi.restoreAllMocks();

  expect(response.status).toBe(503);
});

/* with nothing configured, each automation reports itself unset offline */
test("runs the reminder for a correct secret", async () => {
  const response = await call(
    { REMINDERS_TRIGGER_SECRET: SECRET },
    `Bearer ${SECRET}`,
  );

  expect(response.status).toBe(200);
  const report = await response.json();
  expect(Object.keys(report as object)).toEqual(["social-ping"]);
});

test("rejects an unknown reminder name", async () => {
  const response = await call(
    { REMINDERS_TRIGGER_SECRET: SECRET },
    `Bearer ${SECRET}`,
    "?only=nonsense",
  );

  expect(response.status).toBe(400);
});

/* Discord, and WordPress with an article since yesterday's 8am to announce */
async function runWithNews(query: string, body?: string) {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T15:00:00Z") });
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.includes("discord.com")) {
      sent.push(init!.body as string);
      return Response.json({});
    }
    return Response.json([
      {
        id: 1,
        date_gmt: "2026-12-23T11:00:00",
        link: "https://theumdhare.com/2026/12/23/an-article/",
        title: { rendered: "An article" },
        categories: [1],
      },
    ]);
  });
  const response = await call(
    { REMINDERS_TRIGGER_SECRET: SECRET, DISCORD_BOT_TOKEN: "bot-token" },
    `Bearer ${SECRET}`,
    query,
    body,
  );
  return { sent, response };
}

test("a run with no options posts, and pings", async () => {
  const { sent } = await runWithNews("");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toContain("<@&");
});

test.each(["?dry=1", "?dry", "?dry=", "?dry=0", "?dry=false", "?silent&dry"])(
  "%s reports without posting anything",
  async (query) => {
    const { sent, response } = await runWithNews(query);
    expect(sent).toEqual([]);
    expect(await response.text()).toContain("Would announce 1 article");
  },
);

test.each(["?silent=1", "?silent", "?silent=", "?silent=0"])(
  "%s posts and pings nobody",
  async (query) => {
    const { sent } = await runWithNews(query);
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toContain("<@&");
  },
);

test.each<[query: string, body?: string]>([
  ["?DRY=1"],
  ["?dry-run"],
  ["?dryRun=1"],
  ["?only=social?dry=1"],
  ["?only="],
  ["", "dry=1"],
])(
  "refuses what it does not understand, and posts nothing: %s %s",
  async (query, body) => {
    const { sent, response } = await runWithNews(query, body);
    expect(response.status).toBe(400);
    expect(sent).toEqual([]);
  },
);
