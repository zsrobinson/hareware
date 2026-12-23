import { globSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fetchWithin } from "./fetch-within";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/* a server that never answers, and hangs up only when told to, as fetch does */
const silence = (_: unknown, init?: RequestInit) =>
  new Promise<Response>((_answer, fail) => {
    const signal = init!.signal!;
    signal.addEventListener("abort", () => fail(signal.reason as Error));
  });

/* one that answers, sends the start of a body, and stalls */
const stall = async (_: unknown, init?: RequestInit) => {
  const signal = init!.signal!;
  return new Response(
    new ReadableStream({
      start(body) {
        body.enqueue(new TextEncoder().encode("["));
        signal.addEventListener("abort", () => body.error(signal.reason));
      },
    }),
  );
};

test("gives up on a server that never answers, and says so", async () => {
  vi.stubGlobal("fetch", silence);
  const asked = expect(fetchWithin("https://x.test")).rejects.toThrow(
    "no answer in 15 seconds",
  );
  await vi.advanceTimersByTimeAsync(15_000);
  await asked;
});

test("gives up on a body that stalls", async () => {
  vi.stubGlobal("fetch", stall);
  const response = await fetchWithin("https://x.test");
  const read = expect(response.text()).rejects.toThrow("no answer in 15");
  await vi.advanceTimersByTimeAsync(15_000);
  await read;
});

/* the pass-throughs stream bodies that can take longer than the wait */
test("a streamed body may take as long as it likes, once begun", async () => {
  let signal: AbortSignal | undefined;
  vi.stubGlobal("fetch", async (_: unknown, init?: RequestInit) => {
    signal = init!.signal!;
    return new Response("a long body");
  });
  await fetchWithin("https://x.test", undefined, { stream: true });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(signal?.aborted).toBe(false);

  vi.stubGlobal("fetch", silence);
  const asked = expect(
    fetchWithin("https://x.test", undefined, { stream: true }),
  ).rejects.toThrow("no answer in 15 seconds");
  await vi.advanceTimersByTimeAsync(15_000);
  await asked;
});

/* a bare fetch passes every other test, and hangs the first time a server does.
   ./services/wordpress/request keeps one, for the browser asking HareWare */
test("nothing the Worker asks can hang it", () => {
  const files = globSync(
    [
      "src/server/**/*.ts",
      "src/lib/automations/*.ts",
      "src/lib/services/{discord,google}/*.ts",
      "src/lib/services/wordpress/{pass-through,stats}.ts",
    ],
    { exclude: ["**/*.test.ts"] },
  );
  expect(files.length).toBeGreaterThan(20);
  const bare = files.filter((file) =>
    /\bfetch\(|\(fetch\)/.test(readFileSync(file, "utf8")),
  );
  expect(bare).toEqual([]);
});
