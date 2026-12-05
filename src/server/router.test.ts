import { readdirSync } from "node:fs";
import { afterEach, expect, test, vi } from "vitest";

const workers = vi.hoisted(() => ({ env: {} as Record<string, string> }));
vi.mock("cloudflare:workers", () => workers);

const { route, ROUTES } = await import("./router");

afterEach(() => {
  for (const key of Object.keys(workers.env)) delete workers.env[key];
  vi.unstubAllGlobals();
});

const ask = (path: string, init?: RequestInit) =>
  route(new Request(`https://hareware.test${path}`, init));

test("every route module under src/server is in the table", () => {
  const files = (dir: string): string[] =>
    readdirSync(new URL(`./${dir}`, import.meta.url), {
      withFileTypes: true,
    }).flatMap((entry) =>
      entry.isDirectory()
        ? files(`${dir}/${entry.name}`)
        : entry.name.endsWith(".test.ts")
          ? []
          : [`/${dir}/${entry.name.replace(/\.ts$/, "")}`],
    );
  expect([...files("api"), ...files("auth")].sort()).toEqual(
    Object.keys(ROUTES).sort(),
  );
});

test("answers a route with the security headers the pages carry", async () => {
  const response = await ask("/api/session.json");

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ signedIn: false });
  expect(response.headers.get("content-security-policy")).toContain(
    "frame-ancestors 'none'",
  );
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
});

test("keeps the headers of a redirect, every cookie included", async () => {
  Object.assign(workers.env, {
    SESSION_SECRET: "s".repeat(32),
    DISCORD_CLIENT_SECRET: "client",
  });
  const response = await ask("/auth/discord?returnTo=/articles");

  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toMatch(/^https:\/\/discord\.com\//);
  expect(response.headers.getSetCookie()).toHaveLength(1);
  expect(response.headers.get("referrer-policy")).toBe(
    "strict-origin-when-cross-origin",
  );
});

test("an address with no route is a 404, with nothing asked", async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);

  for (const path of ["/api/.env", "/api", "/auth/discord/../../wp-login.php"])
    expect((await ask(path)).status, path).toBe(404);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("one trailing slash is the same address", async () => {
  expect((await ask("/api/session.json/")).status).toBe(200);
});

test("a method the route lacks is a 405 naming the ones it has", async () => {
  const response = await ask("/api/session.json", { method: "POST" });

  expect(response.status).toBe(405);
  expect(response.headers.get("allow")).toBe("GET");
  expect((await ask("/auth/logout")).status).toBe(405);
  expect((await ask("/api/sheet", { method: "DELETE" })).status).toBe(405);
});

test("HEAD is GET without the body", async () => {
  const response = await ask("/api/session.json", { method: "HEAD" });

  expect(response.status).toBe(200);
  expect(await response.text()).toBe("");
});

/* as Astro's checkOrigin did: sign-out is a form POST */
test("refuses a form posted from another site", async () => {
  const form = (headers: Record<string, string>) =>
    ask("/auth/logout", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        ...headers,
      },
      body: "returnTo=%2Farticles",
    });

  expect((await form({ origin: "https://evil.test" })).status).toBe(403);
  expect((await form({ "sec-fetch-site": "cross-site" })).status).toBe(403);

  const same = await form({
    origin: "https://hareware.test",
    "sec-fetch-site": "same-origin",
  });
  expect(same.status).toBe(302);
});

test("a route that throws is a 500 that says nothing of why", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  /* a body that is not a form makes sign-out's formData() throw */
  const response = await ask("/auth/logout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });

  expect(response.status).toBe(500);
  expect(await response.text()).toBe("Something went wrong");
});

test("forwards WordPress's answers before the table", async () => {
  const fetchMock = vi.fn(async () => Response.json([]));
  vi.stubGlobal("fetch", fetchMock);

  const response = await ask("/api/wordpress/wp/v2/posts?per_page=1");
  expect(response.status).toBe(200);
  expect(fetchMock).toHaveBeenCalledOnce();
});
