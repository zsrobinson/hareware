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

test("gives up on a server that never answers, and says so", async () => {
  vi.stubGlobal("fetch", silence);
  const asked = expect(
    fetchWithin("https://x.test", undefined, 2_000),
  ).rejects.toThrow("no answer in 2 seconds");
  await vi.advanceTimersByTimeAsync(2_000);
  await asked;
});

/* the pass-throughs stream bodies that can take longer than the wait */
test("an answer that began in time may take as long as it likes to finish", async () => {
  let signal: AbortSignal | undefined;
  vi.stubGlobal("fetch", async (_: unknown, init?: RequestInit) => {
    signal = init!.signal!;
    return new Response("a long body");
  });
  const response = await fetchWithin("https://x.test", undefined, 2_000);
  await vi.advanceTimersByTimeAsync(60_000);

  expect(signal?.aborted).toBe(false);
  expect(await response.text()).toBe("a long body");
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
