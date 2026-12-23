import { afterEach, expect, test, vi } from "vitest";
import { postedId } from "~/lib/services/discord/posted-button";

const waited = vi.hoisted(() => [] as Promise<unknown>[]);
vi.mock("cloudflare:workers", () => ({
  env: {},
  waitUntil: (promise: Promise<unknown>) => waited.push(promise),
}));
const record = vi.hoisted(() => vi.fn());
vi.mock("~/lib/log", () => ({ record }));

/* the app's key pair, made here: only Discord can sign for the real one */
const pair = (await crypto.subtle.generateKey("Ed25519", true, [
  "sign",
  "verify",
])) as CryptoKeyPair;
const hex = (bytes: ArrayBuffer) => Buffer.from(bytes).toString("hex");
const publicKey = hex(await crypto.subtle.exportKey("raw", pair.publicKey));
vi.doMock("~/lib/services/discord/config", () => ({
  DISCORD_PUBLIC_KEY: publicKey,
}));

const { POST } = await import("./interactions");

afterEach(() => {
  record.mockReset();
  waited.length = 0;
});

const id = postedId("a-headline");
async function press() {
  const body = JSON.stringify({
    type: 3,
    data: { custom_id: id },
    member: { nick: "Riley Real", user: { id: "42" } },
    message: {
      components: [
        { type: 1, components: [{ type: 2, style: 4, custom_id: id }] },
      ],
    },
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await crypto.subtle.sign(
    "Ed25519",
    pair.privateKey,
    new TextEncoder().encode(timestamp + body),
  );
  return POST(
    new Request("https://hareware.test/api/discord/interactions", {
      method: "POST",
      headers: {
        "x-signature-ed25519": hex(signature),
        "x-signature-timestamp": timestamp,
      },
      body,
    }),
  );
}

/* Discord gives an answer three seconds */
test("a press is answered without waiting for the log, which still hears of it", async () => {
  const slow = new Promise<void>(() => {});
  record.mockReturnValue(slow);

  const response = await press();

  expect(await response.json()).toMatchObject({
    type: 7,
    data: { components: [{ components: [{ label: "Posted by Riley Real" }] }] },
  });
  expect(record.mock.calls[0]![1]).toMatchObject({
    action: "mark-posted",
    summary: "Riley Real marked a-headline posted",
    actor: "42",
  });
  expect(waited).toEqual([slow]);
});
