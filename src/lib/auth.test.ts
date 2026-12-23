import { readFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import {
  beginDiscordSignIn,
  completeDiscordSignIn,
  completeDiscordSignOut,
} from "./auth";
import { returnToOf } from "./return-to";

/* `safeReturnTo`, through the sign-out route's Location header */
async function redirectedTo(returnTo: string) {
  const body = new FormData();
  body.set("returnTo", returnTo);

  const response = await completeDiscordSignOut(
    new Request("https://hareware.test/auth/logout", { method: "POST", body }),
  );

  return response.headers.get("location");
}

test("keeps a path on this site, with its query and hash", async () => {
  expect(await redirectedTo("/admin/log")).toBe("/admin/log");
  expect(await redirectedTo("/generate?article=x#y")).toBe(
    "/generate?article=x#y",
  );
});

test("refuses a protocol-relative url", async () => {
  expect(await redirectedTo("//evil.example")).toBe("/generate");
  expect(await redirectedTo("///evil.example")).toBe("/generate");
});

test("refuses one that becomes protocol-relative after normalisation", async () => {
  /* `url.pathname` normalises these to `//evil.example` */
  expect(await redirectedTo("/..//evil.example")).toBe("/generate");
  expect(await redirectedTo("/./..//evil.example")).toBe("/generate");
  expect(await redirectedTo("/x/..//evil.example#f")).toBe("/generate");
  expect(await redirectedTo("/..//evil.example/path?x=1")).toBe("/generate");
});

test("refuses an absolute url and a javascript one", async () => {
  expect(await redirectedTo("https://evil.example")).toBe("/generate");
  expect(await redirectedTo("javascript:alert(1)")).toBe("/generate");
});

test("refuses a backslash, which some browsers read as a slash", async () => {
  expect(await redirectedTo("/\\evil.example")).toBe("/generate");
  expect(await redirectedTo("/\\@evil.example")).toBe("/generate");
});

test("signs out whatever the destination", async () => {
  const body = new FormData();
  body.set("returnTo", "/..//evil.example");

  const response = await completeDiscordSignOut(
    new Request("https://hareware.test/auth/logout", { method: "POST", body }),
  );

  // the cookie is cleared even when the redirect is rejected
  expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
});

test("falls back when returnTo is absent or not a string", async () => {
  const response = await completeDiscordSignOut(
    new Request("https://hareware.test/auth/logout", {
      method: "POST",
      body: new FormData(),
    }),
  );

  expect(response.headers.get("location")).toBe("/generate");
  vi.restoreAllMocks();
});

test("the sign-in page's returnTo is held to the same rule", () => {
  const signInAt = (returnTo: string) =>
    returnToOf(
      new URL(
        `https://hareware.test/sign-in?${new URLSearchParams({ returnTo })}`,
      ),
    );

  expect(signInAt("/log?x=1")).toBe("/log?x=1");
  expect(signInAt("//evil.example")).toBe("/generate");
  expect(signInAt("/..//evil.example")).toBe("/generate");
  expect(returnToOf(new URL("https://hareware.test/sign-in"))).toBe(
    "/generate",
  );
});

/* the page redirects a signed-in member straight to it, so reading the raw
   query anywhere on that page is an open redirect on the login path */
test("the sign-in page reads returnTo only through returnToOf", () => {
  /* a static page now, so the reading happens in its island */
  const page = readFileSync(
    new URL("../components/sign-in.tsx", import.meta.url),
    "utf8",
  );

  expect(page).toContain("returnToOf(url)");
  expect(page).not.toContain('get("returnTo")');
});

const config = {
  clientId: "c",
  clientSecret: "s",
  sessionSecret: "x".repeat(32),
};
const discord = {
  exchangeCode: vi.fn(async () => "token"),
  getCurrentUser: async () => ({ id: "342850506328117249" }),
};

/* a browser: one jar of cookies, whatever number of tabs */
function browser() {
  const jar = new Map<string, string>();
  const visit = async (
    path: string,
    answer: (request: Request) => Promise<Response>,
  ) => {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`);
    const response = await answer(
      new Request(`https://hareware.test${path}`, {
        headers: { cookie: cookie.join("; ") },
      }),
    );
    for (const set of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(set)!;
      if (set.includes("Max-Age=0")) jar.delete(name!);
      else jar.set(name!, value!);
    }
    return new URL(response.headers.get("location")!, "https://hareware.test");
  };
  return {
    jar,
    /** leaves for Discord from `returnTo`, with the state Discord hands back */
    begin: async (returnTo: string) =>
      (
        await visit(
          `/auth/discord?${new URLSearchParams({ returnTo })}`,
          (request) => beginDiscordSignIn(request, config),
        )
      ).searchParams.get("state")!,
    /** comes back from Discord, and is sent on */
    finish: (query: Record<string, string>) =>
      visit(`/auth/discord/callback?${new URLSearchParams(query)}`, (request) =>
        completeDiscordSignIn(request, config, discord),
      ),
  };
}

test("two tabs signing in at once: the later one still can", async () => {
  const { begin, finish, jar } = browser();
  const first = await begin("/articles");
  const second = await begin("/people");

  const refused = await finish({ code: "1", state: first });
  expect(refused.pathname).toBe("/sign-in");
  expect(refused.searchParams.get("error")).toBe("invalid_state");
  expect(discord.exchangeCode).not.toHaveBeenCalled();

  expect((await finish({ code: "2", state: second })).pathname).toBe("/people");
  /* used once, and only the session is left */
  expect(jar.size).toBe(1);
});

test("an answer to nothing we asked is refused", async () => {
  const { finish, jar } = browser();
  for (const query of [{ code: "1" }, { code: "1", state: "guessed" }])
    expect((await finish(query as Record<string, string>)).search).toBe(
      "?error=invalid_state",
    );
  expect(jar.size).toBe(0);
});

const VIEW = "/articles?view=by-section&x=1";
test.each([
  ["cancelled", { error: "access_denied" }],
  ["discord", { error: "server_error" }],
  ["discord", { code: "refused" }],
  ["invalid_state", {}],
])(
  "after %s, trying again still leads to the page asked for",
  async (error, query) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    discord.exchangeCode.mockRejectedValueOnce(new Error("refused"));
    const { begin, finish } = browser();
    const state = await begin(VIEW);

    const landed = await finish({
      ...(query as Record<string, string>),
      state,
    });

    expect(landed.pathname).toBe("/sign-in");
    expect(landed.searchParams.get("error")).toBe(error);
    /* what the sign-in page reads for its button */
    expect(returnToOf(landed)).toBe(VIEW);

    discord.exchangeCode.mockReset().mockResolvedValue("token");
    vi.restoreAllMocks();
  },
);
