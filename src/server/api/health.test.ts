import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { record } from "~/lib/log";

const workers = vi.hoisted(() => ({ env: {} as { DB?: D1Database } }));
vi.mock("cloudflare:workers", () => workers);

const { GET } = await import("./health");

/* D1 is SQLite: the real migrations and the real queries, behind as much of
   D1's interface as ~/lib/log uses */
function log(): D1Database {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")))
    db.exec(readFileSync(new URL(file, dir), "utf8"));

  const prepare = (sql: string) => ({
    bind: (...values: (string | number | null)[]) => ({
      run: async () => db.prepare(sql).run(...values),
      all: async () => ({ results: db.prepare(sql).all(...values) }),
    }),
  });
  return { prepare } as unknown as D1Database;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  workers.env.DB = log();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Outcome = "ok" | "skipped" | "misconfigured" | "failed";
const ran = async (
  at: string,
  outcome: Outcome,
  source: "cron" | "manual" = "cron",
) => {
  vi.setSystemTime(new Date(at));
  await record(workers.env.DB, {
    source,
    action: "social-ping",
    outcome,
    summary: "a private summary",
    actor: "342850506328117249",
  });
};

const askAt = (at: string) => {
  vi.setSystemTime(new Date(at));
  return GET();
};

/* 13:00 UTC is 8am Eastern in winter */
test("a morning that ran is healthy, whether or not it had anything to post", async () => {
  await ran("2026-12-22T13:00:25Z", "ok");
  expect((await askAt("2026-12-22T14:17:00Z")).status).toBe(200);

  await ran("2026-12-23T13:00:25Z", "skipped");
  expect((await askAt("2026-12-23T14:17:00Z")).status).toBe(200);
});

test("a morning that never ran is noticed the same morning", async () => {
  await ran("2026-12-22T13:00:25Z", "ok");
  const response = await askAt("2026-12-23T14:17:00Z");

  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual([
    {
      automation: "social",
      healthy: false,
      due: "2026-12-23T13:00:00.000Z",
      ran: null,
      outcome: "did not run",
    },
  ]);
});

test.each(["failed", "misconfigured"] as const)(
  "a run that %s is unhealthy until one by hand works",
  async (outcome) => {
    await ran("2026-12-23T13:00:25Z", outcome);
    const response = await askAt("2026-12-23T14:17:00Z");
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject([{ outcome }]);

    await ran("2026-12-23T15:00:00Z", "ok", "manual");
    expect((await askAt("2026-12-23T15:01:00Z")).status).toBe(200);
  },
);

test("is not late while a slow run may still be going", async () => {
  await ran("2026-12-22T13:00:25Z", "ok");
  expect((await askAt("2026-12-23T13:15:00Z")).status).toBe(200);
  expect((await askAt("2026-12-23T13:31:00Z")).status).toBe(503);
});

/* 8am moves from 12:00 UTC to 13:00 on November 1 */
test("expects the run at 8am Eastern on the day the clocks change", async () => {
  await ran("2026-10-31T12:00:25Z", "ok");
  expect((await askAt("2026-11-01T12:45:00Z")).status).toBe(200);
  expect((await askAt("2026-11-01T14:17:00Z")).status).toBe(503);

  await ran("2026-11-01T13:00:25Z", "ok");
  expect((await askAt("2026-11-01T14:17:00Z")).status).toBe(200);
});

test("hands out nothing else from the log", async () => {
  await ran("2026-12-23T13:00:25Z", "ok");
  const body = await (await askAt("2026-12-23T14:17:00Z")).text();

  expect(body).not.toContain("private");
  expect(body).not.toContain("342850506328117249");
});

test("a log that cannot be read is not a healthy one, and says no more", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  workers.env.DB = {
    prepare: () => {
      throw new Error("D1_ERROR: internal detail");
    },
  } as unknown as D1Database;

  const response = await askAt("2026-12-23T14:17:00Z");
  expect(response.status).toBe(503);
  expect(await response.text()).toBe("could not read the log");
});
