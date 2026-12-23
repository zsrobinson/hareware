import { afterEach, expect, test, vi } from "vitest";
import { ALERT_CHANNEL_ID, HAREWARE_ORIGIN } from "./config";
import { AUTOMATIONS } from "./registry";

const socialAutomation = AUTOMATIONS.find((a) => a.id === "social")!;

const lastOutcome = vi.fn<() => Promise<"ok" | "failed" | null>>(
  async () => null,
);
/* typed with its arguments so the assertions below can read them back */
const postMessage = vi.fn<(...args: unknown[]) => Promise<void>>(
  async () => undefined,
);

vi.mock("~/lib/log", () => ({
  lastOutcome: (...a: unknown[]) => lastOutcome(...(a as [])),
}));
vi.mock("~/lib/services/discord/post-message", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  postMessage: (...a: unknown[]) => postMessage(...(a as [])),
}));

const { reportFailure } = await import("./alert");

const env = { DISCORD_BOT_TOKEN: "bot" } as Env;

afterEach(() => {
  lastOutcome.mockClear();
  lastOutcome.mockResolvedValue(null);
  postMessage.mockClear();
  vi.restoreAllMocks();
});

test("reports a failure that follows a run that worked", async () => {
  lastOutcome.mockResolvedValue("ok");

  await reportFailure(env, socialAutomation, "wordpress returned 502");

  expect(postMessage).toHaveBeenCalledOnce();
  const [, channel, message] = postMessage.mock.calls[0] as [
    string,
    string,
    { blocks: { content?: string }[]; mentionRoleIds?: string[] },
  ];

  expect(channel).toBe(ALERT_CHANNEL_ID);
  expect(message.blocks[0]?.content).toContain(
    "### ⚠️ Social reminder did not run",
  );
  expect(message.blocks[0]?.content).toContain("wordpress returned 502");
});

test("stays quiet while a failure is already the standing state", async () => {
  lastOutcome.mockResolvedValue("failed");

  await reportFailure(env, socialAutomation, "wordpress unreachable");

  expect(postMessage).not.toHaveBeenCalled();
});

test.each([
  [socialAutomation, "tomorrow at 8am Eastern"],
  [{ ...socialAutomation, hour: 14 }, "tomorrow at 2pm Eastern"],
])("reports the registry schedule for $name", async (automation, retry) => {
  await reportFailure(env, automation, "wordpress failed");

  const [, , message] = postMessage.mock.calls[0] as [
    string,
    string,
    { blocks: { content?: string }[] },
  ];
  const content = message.blocks[0]?.content;
  expect(content).toContain(`It will try again ${retry}.`);
  expect(content).toContain(`[See the history](${HAREWARE_ORIGIN}/reminder)`);
  /* the next window opens a day back, so today's articles are in neither */
  expect(content).toContain("It will not go back for what it missed today");
  /* the run can fail after the message was made, and sending again pings again */
  expect(content).toContain(
    "Look in #instagram-posting first: if today's is not there, run it by hand",
  );
});

test("speaks up again after a run that recovered", async () => {
  lastOutcome.mockResolvedValue("failed");
  await reportFailure(env, socialAutomation, "first");
  expect(postMessage).not.toHaveBeenCalled();

  // the reminder worked once, then broke again
  lastOutcome.mockResolvedValue("ok");
  await reportFailure(env, socialAutomation, "second");
  expect(postMessage).toHaveBeenCalledOnce();
});

test("reports when there is no history to compare against", async () => {
  // no D1, or a read that failed: a missing log is a reason to say more
  lastOutcome.mockResolvedValue(null);

  await reportFailure(env, socialAutomation, "boom");

  expect(postMessage).toHaveBeenCalledOnce();
});

test("does not mention any role", async () => {
  lastOutcome.mockResolvedValue("ok");

  await reportFailure(env, socialAutomation, "boom");

  const [, , message] = postMessage.mock.calls[0] as [
    string,
    string,
    { mentionRoleIds?: string[] },
  ];
  expect(message.mentionRoleIds ?? []).toEqual([]);
});

test("clips a summary too long for a text display", async () => {
  lastOutcome.mockResolvedValue("ok");

  await reportFailure(env, socialAutomation, "x".repeat(5000));

  const [, , message] = postMessage.mock.calls[0] as [
    string,
    string,
    { blocks: { content?: string }[] },
  ];
  expect(message.blocks[0]?.content?.length).toBeLessThan(1500);
});

test("says nothing without a bot token", async () => {
  lastOutcome.mockResolvedValue("ok");

  await reportFailure({} as Env, socialAutomation, "boom");

  expect(postMessage).not.toHaveBeenCalled();
});

test("never throws, whatever discord does", async () => {
  lastOutcome.mockResolvedValue("ok");
  postMessage.mockRejectedValue(new Error("discord is down"));
  vi.spyOn(console, "error").mockImplementation(() => {});

  await expect(
    reportFailure(env, socialAutomation, "boom"),
  ).resolves.toBeUndefined();
});
