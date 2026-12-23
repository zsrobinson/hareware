import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { testLog } from "~/lib/db/test-log";

const workers = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("cloudflare:workers", () => workers);

const { reminderView } = await import("./reminder-view");
const { record } = await import("./log");
const { runScheduled } = await import("./automations/run");

const post = (slug: string, dateGmt: string) => ({
  id: 1,
  date_gmt: dateGmt,
  link: `https://theumdhare.com/2026/12/23/${slug}/`,
  title: { rendered: slug },
  categories: [1],
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.spyOn(console, "log").mockImplementation(() => {});
  workers.env = { DISCORD_BOT_TOKEN: "bot", DB: testLog() };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/* WordPress.com keeps an answer by its address, and hands it out past its time */
test("an article published after somebody looked at the page is still announced", async () => {
  const published = [post("early", "2026-12-23T11:00:00")];
  const cache = new Map<string, string>();
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    if (url.includes("discord.com")) {
      sent.push(init!.body as string);
      return Response.json({});
    }
    if (!cache.has(url)) cache.set(url, JSON.stringify(published));
    return new Response(cache.get(url));
  });

  vi.setSystemTime(new Date("2026-12-23T12:57:00Z"));
  await reminderView();
  await reminderView();
  expect(cache.size, "the page is answered from the cache").toBe(1);

  published.push(post("published-at-7-58", "2026-12-23T12:58:00"));
  vi.setSystemTime(new Date("2026-12-23T13:00:05Z"));
  await runScheduled(
    {
      scheduledTime: Date.parse("2026-12-23T13:00:00Z"),
      cron: "0 * * * *",
    } as ScheduledController,
    workers.env as unknown as Env,
  );

  expect(sent.join()).toContain("published-at-7-58");
});

/* clocks go forward at 2am on March 14, 2027, and back on November 1, 2026 */
test.each([
  [
    "11:30pm the night before clocks go forward",
    "2027-03-14T04:30:00Z",
    "Sun, Mar 14",
  ],
  [
    "11:30pm the night before they go back",
    "2026-11-01T03:30:00Z",
    "Sun, Nov 1",
  ],
  ["12:30am the day they go back", "2026-11-01T04:30:00Z", "Sun, Nov 1"],
  ["just after 8am that day", "2026-11-01T13:01:00Z", "Mon, Nov 2"],
  ["just before 8am", "2026-12-23T12:59:00Z", "Wed, Dec 23"],
])("the next run seen at %s", async (_, now, day) => {
  vi.stubGlobal("fetch", async () => Response.json([]));
  vi.setSystemTime(new Date(now));

  expect((await reminderView()).next.at).toBe(`${day}, 8:00 AM`);
});

test("names are looked up while WordPress is still answering", async () => {
  await record(workers.env.DB as D1Database, {
    source: "button",
    action: "mark-posted",
    outcome: "ok",
    summary: "",
    actor: "42",
  });
  let answer!: (response: Response) => void;
  const wordpress = new Promise<Response>((resolve) => (answer = resolve));
  const lookedUp = vi.fn(() =>
    Response.json({ roles: [], nick: "Riley Real", user: { username: "r" } }),
  );
  vi.stubGlobal("fetch", async (url: string) =>
    url.includes("discord.com") ? lookedUp() : wordpress,
  );

  const view = reminderView();
  await vi.waitFor(() => expect(lookedUp).toHaveBeenCalledOnce());
  answer(Response.json([]));

  expect((await view).names).toEqual({ "42": "Riley Real" });
});
