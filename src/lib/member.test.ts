import { afterEach, expect, test, vi } from "vitest";
import { GUILD_ID } from "./services/discord/config";

const workers = vi.hoisted(() => ({ env: {} as Record<string, string> }));
vi.mock("cloudflare:workers", () => workers);

const { guildMember, membersById, MAX_LOOKUPS } = await import("./member");

const USER = "342850506328117249";
const CDN = "https://cdn.discordapp.com";

function mockDiscord(body: unknown, ok = true) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      ok
        ? new Response(JSON.stringify(body))
        : new Response(JSON.stringify({ code: 10007 }), { status: 404 }),
    ),
  );
}

/* insists the lookup succeeded, so a naming test cannot pass on "absent" */
async function profileOf(userId = USER) {
  const lookup = await guildMember(userId);
  if (lookup.status !== "member")
    throw new Error(`lookup was ${lookup.status}`);
  return lookup.profile;
}

afterEach(() => {
  for (const key of Object.keys(workers.env)) delete workers.env[key];
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("prefers the server nickname over every other name", async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  mockDiscord({
    roles: ["a"],
    nick: "Zach (EIC)",
    user: { username: "zsrobinson", global_name: "Zach" },
  });

  const profile = await profileOf();

  expect(profile.displayName).toBe("Zach (EIC)");
  expect(profile.username).toBe("zsrobinson");
});

test("falls back through the display name to the username", async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  mockDiscord({
    roles: [],
    user: { username: "zsrobinson", global_name: "Zach" },
  });
  expect((await profileOf()).displayName).toBe("Zach");

  mockDiscord({ roles: [], user: { username: "zsrobinson" } });
  expect((await profileOf()).displayName).toBe("zsrobinson");
});

test("prefers a per-server avatar over the account one", async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  mockDiscord({ roles: [], avatar: "guildhash", user: { avatar: "userhash" } });

  expect((await profileOf()).avatarUrl).toContain(
    `/guilds/${GUILD_ID}/users/${USER}/avatars/guildhash.png`,
  );
});

test("gives an account with no avatar one of discord's defaults", async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  mockDiscord({ roles: [], user: { username: "zsrobinson" } });

  expect((await profileOf()).avatarUrl).toMatch(/embed\/avatars\/[0-5]\.png$/);
});

test("serves an animated avatar as a gif", async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  mockDiscord({ roles: [], user: { avatar: "a_hash" } });

  expect((await profileOf()).avatarUrl).toContain(".gif");
});

test("is unreachable, not absent, when discord cannot be reached", async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("down");
    }),
  );
  vi.spyOn(console, "error").mockImplementation(() => {});

  expect(await guildMember(USER)).toEqual({ status: "unreachable" });
});

test("is absent when they have left the server", async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  mockDiscord(null, false);

  expect(await guildMember(USER)).toEqual({ status: "absent" });
});

/* the same 404 answers a wrong GUILD_ID or a removed bot */
test("is unreachable when the 404 is about the guild, not the member", async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    /* 10004 is Unknown Guild */
    vi.fn(
      async () =>
        new Response(JSON.stringify({ code: 10004 }), { status: 404 }),
    ),
  );

  expect(await guildMember(USER)).toEqual({ status: "unreachable" });
});

test("is unreachable when a 404 carries no error code to read", async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("<html>gateway</html>", { status: 404 })),
  );

  expect(await guildMember(USER)).toEqual({ status: "unreachable" });
});

/* a rate limit or a revoked token says nothing about whether they are here */
test("is unreachable when discord answers with an error", async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response("slow down", { status: 429 })),
  );

  expect(await guildMember(USER)).toEqual({ status: "unreachable" });
});

test("is unreachable when the body carries no roles", async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  vi.spyOn(console, "error").mockImplementation(() => {});
  mockDiscord({ user: { username: "zsrobinson" } });

  expect(await guildMember(USER)).toEqual({ status: "unreachable" });
});

test("is unreachable without a bot token, without asking discord", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);

  expect(await guildMember(USER)).toEqual({ status: "unreachable" });
  expect(fetchMock).not.toHaveBeenCalled();
});

/* the log's names: one lookup per id, never a read of the whole guild */
test("looks up each id once and leaves out who is not a member", async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  const fetchMock = vi.fn(async (url: string) =>
    url.endsWith("/members/1")
      ? new Response(
          JSON.stringify({
            roles: [],
            user: { id: "1", username: "zach", avatar: "abc" },
          }),
        )
      : new Response(JSON.stringify({ code: 10007 }), { status: 404 }),
  );
  vi.stubGlobal("fetch", fetchMock);

  const found = await membersById(["1", "2", "1"]);

  expect([...found.keys()]).toEqual(["1"]);
  expect(found.get("1")?.avatarUrl).toBe(`${CDN}/avatars/1/abc.png?size=64`);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
    `https://discord.com/api/v10/guilds/${GUILD_ID}/members/1`,
    `https://discord.com/api/v10/guilds/${GUILD_ID}/members/2`,
  ]);
});

/* the free plan allows 50 subrequests a request */
test(`looks up at most ${MAX_LOOKUPS} people for one page`, async () => {
  workers.env.DISCORD_BOT_TOKEN = "bot";
  const fetchMock = vi.fn(
    async () => new Response(JSON.stringify({ roles: [], user: {} })),
  );
  vi.stubGlobal("fetch", fetchMock);

  const ids = Array.from({ length: MAX_LOOKUPS + 10 }, (_, i) => String(i));
  expect((await membersById(ids)).size).toBe(MAX_LOOKUPS);
  expect(fetchMock).toHaveBeenCalledTimes(MAX_LOOKUPS);
});

test("does not ask discord without a bot token", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);

  expect(await membersById(["1"])).toEqual(new Map());
  expect(fetchMock).not.toHaveBeenCalled();
});
