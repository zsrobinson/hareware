import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { fakeGoogle, madeKey } from "~/test/fake-google";
import { Sheets, Unanswered, type Rows } from "./sheets";

let KEY: string;
beforeAll(async () => {
  KEY = await madeKey();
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

/* Google, with these tabs */
function google(tabs: Record<string, Rows>, tabRows?: number) {
  const fake = fakeGoogle(tabs, tabRows);
  vi.stubGlobal("fetch", vi.fn(fake.answer));
  return fake;
}

afterEach(() => vi.unstubAllGlobals());

test("reads every tab in one call when they all exist", async () => {
  const { log: asked } = google({ Overrides: [["a"]], Views: [] });

  const found = await new Sheets(KEY, "sheet").read(["Overrides", "Views"]);

  expect(found).toEqual(
    new Map([
      ["Overrides", [["a"]]],
      ["Views", []],
    ]),
  );
  expect(asked).toEqual(["token", "get Overrides+Views"]);
});

/* silent-failures.md: a missing tab and an empty one are different answers */
test("leaves a missing tab out, rather than reading it as empty", async () => {
  const { log: asked } = google({ Overrides: [["a"]] });

  const found = await new Sheets(KEY, "sheet").read(["Overrides", "Views"]);

  expect(found).toEqual(new Map([["Overrides", [["a"]]]]));
  expect(asked).toEqual([
    "token",
    "get Overrides+Views",
    "tabs",
    "get Overrides",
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
  const { log: asked } = google({ Overrides: [] });

  await new Sheets(KEY, "sheet").read(["Overrides"]);
  await new Sheets(KEY, "sheet").read(["Overrides"]);

  expect(asked.filter((call) => call === "token")).toHaveLength(1);
});

test("a shared token about to expire is signed for again", async () => {
  const stored = sharedCache();
  const { log: asked } = google({ Overrides: [] });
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
  const { log: asked } = google({ Overrides: [] });

  await expect(
    new Sheets(KEY, "sheet").read(["Overrides"]),
  ).resolves.toBeInstanceOf(Map);
  expect(asked[0]).toBe("token");
});

/* a save writes back what it read, so tabs that only look empty would be
   emptied by the next one */
test.each([
  { ranges: [] },
  { valueRanges: [] },
  /* Google names the range it read even when the tab is empty */
  { valueRanges: [{}] },
])(
  "an answer in another shape is an error, not empty tabs: %j",
  async (body) => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) =>
        input.includes("oauth2")
          ? Response.json({ access_token: "ya29.invented", expires_in: 3599 })
          : Response.json(body),
      ),
    );

    await expect(new Sheets(KEY, "sheet").read(["Overrides"])).rejects.toThrow(
      "without the tabs asked for",
    );
  },
);

test("a tab is replaced in one call, which leaves nothing of the old one", async () => {
  const old = [["a", "b", "c"], ["d", "e", "f"], ["g"]];
  const { log, shown } = google({ Overrides: structuredClone(old) });

  await new Sheets(KEY, "sheet").replace("Overrides", [["x"]], old);

  expect(shown("Overrides")).toEqual([["x"]]);
  expect(log).toEqual(["token", "put Overrides"]);
});

test("a tab with no spare rows still takes one more", async () => {
  const old = [["a"], ["b"]];
  const { shown } = google({ Overrides: structuredClone(old) }, 2);

  await new Sheets(KEY, "sheet").replace("Overrides", [...old, ["c"]], old);

  expect(shown("Overrides")).toEqual([["a"], ["b"], ["c"]]);
});

/* a refusal wrote nothing; anything else may have */
test("a write refused is told apart from one nobody answered for", async () => {
  const { hooks } = google({ Overrides: [] });
  const write = () => new Sheets(KEY, "sheet").replace("Overrides", [], []);
  const answers = (status: number) =>
    (hooks.after = (op) => op === "put" && new Response("busy", { status }));

  answers(503);
  await expect(write()).rejects.toBeInstanceOf(Unanswered);
  answers(429);
  await expect(write()).rejects.not.toBeInstanceOf(Unanswered);
  hooks.after = () => {
    throw new TypeError("connection lost");
  };
  await expect(write()).rejects.toBeInstanceOf(Unanswered);
});
