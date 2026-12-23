import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { Sheets } from "./sheets";

/* a key made for the test: Google is never asked */
let KEY: string;
beforeAll(async () => {
  const pair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const der = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", pair.privateKey),
  );
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`;
  KEY = JSON.stringify({
    client_email: "probe@invented.iam.gserviceaccount.com",
    private_key: pem,
  });
});

/* the Workers cache, as a map */
function sharedCache() {
  const stored = new Map<string, Response>();
  vi.stubGlobal("caches", {
    default: {
      match: async (key: string) => stored.get(key)?.clone(),
      put: async (key: string, response: Response) => {
        stored.set(key, response);
      },
    },
  });
  return stored;
}

/* Google, with these tabs; records what was asked */
function google(tabs: Record<string, string[][]>) {
  const asked: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input);
      asked.push(url.pathname.endsWith("/token") ? "token" : url.pathname);
      if (url.hostname === "oauth2.googleapis.com")
        return Response.json({
          access_token: "ya29.invented",
          expires_in: 3599,
        });
      if (url.pathname.endsWith(":batchGet")) {
        const ranges = url.searchParams
          .getAll("ranges")
          .map((range) => range.slice(1, -1));
        if (ranges.some((title) => !(title in tabs)))
          return new Response("Unable to parse range", { status: 400 });
        return Response.json({
          valueRanges: ranges.map((title) => ({ values: tabs[title] })),
        });
      }
      return Response.json({
        sheets: Object.keys(tabs).map((title) => ({ properties: { title } })),
      });
    }),
  );
  return asked;
}

afterEach(() => vi.unstubAllGlobals());

test("reads every tab in one call when they all exist", async () => {
  const asked = google({ Overrides: [["a"]], Views: [] });

  const found = await new Sheets(KEY, "sheet").read(["Overrides", "Views"]);

  expect(found).toEqual(
    new Map([
      ["Overrides", [["a"]]],
      ["Views", []],
    ]),
  );
  expect(asked).toEqual(["token", "/v4/spreadsheets/sheet/values:batchGet"]);
});

/* silent-failures.md: a missing tab and an empty one are different answers */
test("leaves a missing tab out, rather than reading it as empty", async () => {
  const asked = google({ Overrides: [["a"]] });

  const found = await new Sheets(KEY, "sheet").read(["Overrides", "Views"]);

  expect(found).toEqual(new Map([["Overrides", [["a"]]]]));
  expect(asked).toEqual([
    "token",
    "/v4/spreadsheets/sheet/values:batchGet",
    "/v4/spreadsheets/sheet",
    "/v4/spreadsheets/sheet/values:batchGet",
  ]);
});

test("any other refusal is an error, not an empty Sheet", async () => {
  google({});
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) =>
      input.includes("oauth2")
        ? Response.json({ access_token: "t", expires_in: 3599 })
        : new Response("not shared", { status: 403 }),
    ),
  );

  await expect(new Sheets(KEY, "sheet").read(["Overrides"])).rejects.toThrow(
    /answered 403: not shared/,
  );
});

/* a fresh isolate is a fresh client; the token is signed for once */
test("a second client reads the token the first one signed for", async () => {
  sharedCache();
  const asked = google({ Overrides: [] });

  await new Sheets(KEY, "sheet").read(["Overrides"]);
  await new Sheets(KEY, "sheet").read(["Overrides"]);

  expect(asked.filter((call) => call === "token")).toHaveLength(1);
});

test("a shared token about to expire is signed for again", async () => {
  const stored = sharedCache();
  const asked = google({ Overrides: [] });
  await new Sheets(KEY, "sheet").read(["Overrides"]);
  const [key] = stored.keys();
  stored.set(
    key!,
    Response.json({ value: "old", expires: Date.now() + 30_000 }),
  );

  await new Sheets(KEY, "sheet").read(["Overrides"]);

  expect(asked.filter((call) => call === "token")).toHaveLength(2);
});

test("a cache that fails only means signing again", async () => {
  vi.stubGlobal("caches", {
    default: {
      match: async () => {
        throw new Error("cache down");
      },
      put: async () => {
        throw new Error("cache down");
      },
    },
  });
  const asked = google({ Overrides: [] });

  await expect(
    new Sheets(KEY, "sheet").read(["Overrides"]),
  ).resolves.toBeInstanceOf(Map);
  expect(asked[0]).toBe("token");
});

/* a save writes back what it read, so tabs that only look empty would be
   emptied by the next one */
test("an answer in another shape is an error, not empty tabs", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) =>
      input.includes("oauth2")
        ? Response.json({ access_token: "ya29.invented", expires_in: 3599 })
        : Response.json({ ranges: [] }),
    ),
  );

  await expect(new Sheets(KEY, "sheet").read(["Overrides"])).rejects.toThrow(
    "without the tabs asked for",
  );
});
