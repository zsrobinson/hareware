import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { testLog } from "~/lib/db/test-log";

const workers = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("cloudflare:workers", () => workers);

const { reminderView } = await import("./reminder-view");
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
