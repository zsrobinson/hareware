import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { EDITORIAL_BOARD_ROLE_ID } from "./services/discord/config";
import { inventedProduct } from "./services/mixam/invented-product";
import { quotesQuery, type Spec } from "./services/mixam/quote";
import { createSessionCookie } from "./session";

const workers = vi.hoisted(() => ({ env: {} as Record<string, string> }));
vi.mock("cloudflare:workers", () => workers);

const { answerPrint } = await import("./print-api");

const SECRET = "s".repeat(32);

const spec: Spec = {
  size: "IN_5_5_X_8_5",
  orientation: "PORTRAIT",
  colours: "PROCESS",
  paper: 1,
  weight: 8,
  binding: "STAPLED",
  cover: null,
};

const OFFER = {
  currency: { currencyCode: "USD" },
  offerTable: [
    {
      price: 97.5,
      date: Date.parse("2026-12-14T06:00:00Z"),
      printType: "DIGITAL",
    },
  ],
};

/* Discord says the asker has `roles`; Mixam answers its description, and a
   price, or `offer`'s status for a price. Records what Mixam was asked */
function remote(
  roles: string[],
  offer: () => Response = () => Response.json(OFFER),
) {
  const asked: {
    url: string;
    body?: { itemSpecification: { copies: number } };
  }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://discord.com/"))
        return Response.json({ roles });
      asked.push({
        url,
        body:
          typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      });
      return url.includes("/api/products/")
        ? Response.json(inventedProduct)
        : offer();
    }),
  );
  return asked;
}

/* the Workers cache, as a Map */
let kept: Map<string, string>;
beforeEach(() => {
  kept = new Map();
  vi.stubGlobal("caches", {
    open: async () => ({
      match: async (key: string) =>
        kept.has(key) ? new Response(kept.get(key)) : undefined,
      put: async (key: string, response: Response) => {
        kept.set(key, await response.text());
      },
    }),
  });
});

afterEach(() => {
  for (const key of Object.keys(workers.env)) delete workers.env[key];
  vi.unstubAllGlobals();
});

async function ask(path: string, signedIn = true) {
  Object.assign(workers.env, {
    SESSION_SECRET: SECRET,
    DISCORD_BOT_TOKEN: "bot",
  });
  const headers = new Headers();
  if (signedIn)
    headers.set(
      "cookie",
      (await createSessionCookie({ discordUserId: "1" }, SECRET)).split(
        ";",
      )[0]!,
    );
  return answerPrint(new Request(`https://hareware.test${path}`, { headers }));
}

const quotes = (copies: number[], pages = [8]) =>
  `/api/print/quotes?${quotesQuery(spec, copies, pages)}`;

test("asks the gate before Mixam, and says no as the other gated APIs do", async () => {
  const asked = remote([]);

  expect((await ask("/api/print/catalog", false)).status).toBe(401);
  expect((await ask(quotes([100]))).status).toBe(403);
  expect(asked).toEqual([]);
});

test("answers the board Mixam's options, read once", async () => {
  const asked = remote([EDITORIAL_BOARD_ROLE_ID]);

  const first = await ask("/api/print/catalog");
  expect(first.status).toBe(200);
  expect(first.headers.get("cache-control")).toBe("private, no-store");
  expect(((await first.json()) as { sizes: unknown[] }).sizes).toHaveLength(3);
  await ask("/api/print/catalog");
  expect(asked.map((a) => a.url)).toEqual([
    "https://mixam.com/api/products/1/100007?santaType=QUOTE",
  ]);
});

test("prices each point with one request to Mixam, and keeps the curve", async () => {
  const asked = remote([EDITORIAL_BOARD_ROLE_ID]);

  const response = await ask(quotes([10, 100]));
  expect(await response.json()).toEqual([
    {
      copies: 10,
      pages: 8,
      offers: [{ price: 97.5, ships: "2026-12-14", press: "DIGITAL" }],
    },
    {
      copies: 100,
      pages: 8,
      offers: [{ price: 97.5, ships: "2026-12-14", press: "DIGITAL" }],
    },
  ]);
  const offers = () =>
    asked
      .filter((a) => a.url === "https://mixam.com/api/offer")
      .map((a) => a.body!.itemSpecification.copies);
  expect(offers()).toEqual([10, 100]);

  await ask(quotes([10, 100]));
  expect(offers()).toEqual([10, 100]);
});

test("sends Mixam nothing for a magazine its own page couldn't ask for", async () => {
  const asked = remote([EDITORIAL_BOARD_ROLE_ID]);

  const response = await ask(quotes([100], [9]));
  expect(response.status).toBe(400);
  expect(asked.some((a) => a.url.endsWith("/api/offer"))).toBe(false);
  expect((await ask("/api/print/everything")).status).toBe(404);
});

test("a point Mixam won't print says so, and is kept", async () => {
  const asked = remote(
    [EDITORIAL_BOARD_ROLE_ID],
    () => new Response(null, { status: 400 }),
  );

  const response = await ask(quotes([100]));
  expect(await response.json()).toEqual([
    { copies: 100, pages: 8, problem: "Mixam won't print this" },
  ]);
  await ask(quotes([100]));
  expect(asked.filter((a) => a.url.endsWith("/api/offer"))).toHaveLength(1);
});

test("Mixam not answering is a failure, and is asked again next time", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const asked = remote(
    [EDITORIAL_BOARD_ROLE_ID],
    () => new Response("busy", { status: 503 }),
  );

  expect((await ask(quotes([100]))).status).toBe(502);
  expect((await ask(quotes([100]))).status).toBe(502);
  expect(asked.filter((a) => a.url.endsWith("/api/offer"))).toHaveLength(2);
});
