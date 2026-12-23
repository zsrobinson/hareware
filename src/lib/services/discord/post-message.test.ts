import { afterEach, expect, test, vi } from "vitest";
import { buttons, inert, postMessage, separator, text } from "./post-message";

const TOKEN = "bot-token";
const CHANNEL = "1155994296219091014";

function mockDiscord(_stored: unknown[] = [], ok = true) {
  const fetchMock = vi.fn(
    async (_input: string | URL, _init?: RequestInit) =>
      new Response("{}", { status: ok ? 200 : 400 }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const sentBody = (fetchMock: ReturnType<typeof mockDiscord>) =>
  JSON.parse(fetchMock.mock.calls[0]![1]!.body as string);

afterEach(() => vi.unstubAllGlobals());

test("sends components v2 and renders each block", async () => {
  const fetchMock = mockDiscord([{}, {}, {}]);

  await postMessage(TOKEN, CHANNEL, {
    blocks: [
      text("hello"),
      buttons({ label: "Go", url: "https://example.com" }),
      separator(),
    ],
  });

  const body = sentBody(fetchMock);
  expect(body.flags).toBe(1 << 15);
  expect(body.components).toEqual([
    { type: 10, content: "hello" },
    {
      type: 1,
      components: [
        { type: 2, style: 5, label: "Go", url: "https://example.com" },
      ],
    },
    { type: 14, spacing: 1, divider: false },
  ]);
});

test("posts to the channel as the bot", async () => {
  const fetchMock = mockDiscord();
  await postMessage(TOKEN, CHANNEL, { blocks: [text("hi")] });

  const [url, init] = fetchMock.mock.calls[0]!;
  expect(String(url)).toBe(
    `https://discord.com/api/v10/channels/${CHANNEL}/messages`,
  );
  expect((init!.headers as Record<string, string>).authorization).toBe(
    `Bot ${TOKEN}`,
  );
});

test("only the named roles may be pinged, never @everyone", async () => {
  const fetchMock = mockDiscord([{}]);
  await postMessage(TOKEN, CHANNEL, {
    blocks: [text("<@&123> @everyone")],
    mentionRoleIds: ["123"],
  });

  expect(sentBody(fetchMock).allowed_mentions).toEqual({
    parse: [],
    roles: ["123"],
  });
});

test("mentions nothing when no roles are named", async () => {
  const fetchMock = mockDiscord([{}]);
  await postMessage(TOKEN, CHANNEL, { blocks: [text("<@&123>")] });
  expect(sentBody(fetchMock).allowed_mentions).toEqual({
    parse: [],
    roles: [],
  });
});

/* `allowed_mentions` does not gate a V2 text display, so the markup must go */
test("silent writes no mention markup at all", async () => {
  const fetchMock = mockDiscord([{}]);

  await postMessage(
    TOKEN,
    CHANNEL,
    {
      blocks: [text("<@&669611068938780673> **Meeting Tonight**")],
      mentionRoleIds: ["669611068938780673"],
    },
    { silent: true },
  );

  const content = sentBody(fetchMock).components[0].content;
  expect(content).not.toContain("<@&");
  expect(content).toBe("@Editorial Board **Meeting Tonight**");
});

test("silent leaves an unknown role id recognisable rather than blank", async () => {
  const fetchMock = mockDiscord([{}]);

  await postMessage(
    TOKEN,
    CHANNEL,
    { blocks: [text("<@&999> hello")] },
    { silent: true },
  );

  expect(sentBody(fetchMock).components[0].content).toBe("@<@&999> hello");
});

test("silent defuses every mention in a message, not just the first", async () => {
  const fetchMock = mockDiscord([{}, {}]);

  await postMessage(
    TOKEN,
    CHANNEL,
    {
      blocks: [
        text("<@&669611068938780673> one"),
        text("<@&1545245612310794310> two"),
      ],
    },
    { silent: true },
  );

  const body = sentBody(fetchMock);
  expect(body.components[0].content).toBe("@Editorial Board one");
  expect(body.components[1].content).toBe("@Friday Poster two");
});

test("a normal send keeps the mention markup", async () => {
  const fetchMock = mockDiscord([{}]);

  await postMessage(TOKEN, CHANNEL, {
    blocks: [text("<@&669611068938780673> meeting today")],
    mentionRoleIds: ["669611068938780673"],
  });

  const body = sentBody(fetchMock);
  expect(body.components[0].content).toContain("<@&669611068938780673>");
  expect(body.allowed_mentions.roles).toEqual(["669611068938780673"]);
});

test("throws when discord refuses the message", async () => {
  mockDiscord([], false);
  await expect(
    postMessage(TOKEN, CHANNEL, { blocks: [text("x")] }),
  ).rejects.toThrow(/discord returned 400/);
});

test("a dry run sends nothing", async () => {
  const fetchMock = mockDiscord();
  vi.spyOn(console, "log").mockImplementation(() => {});

  await postMessage(TOKEN, CHANNEL, { blocks: [text("x")] }, { dryRun: true });

  expect(fetchMock).not.toHaveBeenCalled();
});

test("REMINDERS_TEST_CHANNEL redirects the message", async () => {
  const fetchMock = mockDiscord();

  await postMessage(
    TOKEN,
    CHANNEL,
    { blocks: [text("hi")] },
    { testChannelId: "1029929430652555364" },
  );

  expect(String(fetchMock.mock.calls[0]![0])).toContain("1029929430652555364");
});

test("posts to the real channel when no redirect is set", async () => {
  const fetchMock = mockDiscord();
  await postMessage(TOKEN, CHANNEL, { blocks: [text("hi")] });
  expect(String(fetchMock.mock.calls[0]![0])).toContain(CHANNEL);
});

test("makes @everyone in remote text unable to ping", () => {
  expect(inert("Council votes @everyone out")).not.toContain("@everyone");
  expect(inert("@HERE we go")).not.toMatch(/@here/i);
});

test("makes a role, user or channel reference inert", () => {
  expect(inert("A win for <@&669611068938780673>")).not.toContain(
    "<@&669611068938780673>",
  );
  expect(inert("<@123> spoke")).not.toContain("<@123>");
  expect(inert("see <#456>")).not.toContain("<#456>");
});

test("leaves an ordinary headline exactly as written", () => {
  const headline = "Terps win 3–2 in overtime: a report";
  expect(inert(headline)).toBe(headline);
});

test("a headline's own asterisks and the like are shown, not read as markdown", () => {
  expect(inert("Oh sh*t, f**k it")).toBe("Oh sh\\*t, f\\*\\*k it");
  expect(inert("_a_ ~~b~~ ||c|| `d`")).toBe(
    "\\_a\\_ \\~\\~b\\~\\~ \\|\\|c\\|\\| \\`d\\`",
  );
  /* a title ending in one would otherwise escape the bold's own asterisks */
  expect(inert("C:\\")).toBe("C:\\\\");
});

test("changes only what the parser sees, not what a reader sees", () => {
  // the break is a zero-width space, so the line still reads the same
  expect(inert("@everyone").replace(/\u200b/g, "")).toBe("@everyone");
});

test("a headline cannot become a clickable link", () => {
  // a masked link posted by the club's own bot is more convincing than
  // anything an attacker could send from their own account
  const out = inert("[Read the story](https://elsewhere.example)");

  expect(out).not.toContain("](https");
  expect(out).toContain("Read the story");
});

/* a Discord that answers each try in turn, its last answer from then on; the
   waits between tries are skipped */
async function postTo(
  ...answers: ((init?: RequestInit) => Promise<Response>)[]
) {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const sent: number[] = [];
  const fetchMock = vi.fn((_input: string | URL, init?: RequestInit) => {
    sent.push(Date.now());
    return answers[Math.min(sent.length, answers.length) - 1]!(init);
  });
  vi.stubGlobal("fetch", fetchMock);
  const outcome = postMessage(TOKEN, CHANNEL, { blocks: [text("hi")] }).then(
    () => "posted",
    (error: Error) => error.message,
  );
  await vi.runAllTimersAsync();
  vi.useRealTimers();
  return {
    outcome: await outcome,
    /** from the first send to the last */
    span: sent.at(-1)! - sent[0]!,
    bodies: fetchMock.mock.calls.map(
      ([, init]) => JSON.parse(init!.body as string) as Record<string, unknown>,
    ),
  };
}
const answer = (status: number) => async () => new Response("{}", { status });
/* never answers, and hangs up only when told to */
const lost = (init?: RequestInit) =>
  new Promise<Response>((_answer, fail) => {
    const signal = init!.signal!;
    signal.addEventListener("abort", () => fail(signal.reason as Error));
  });

/* the first try may have posted and lost its answer; Discord returns that
   message to a second with the same enforced nonce rather than ping again */
test.each([
  ["down", answer(502)],
  ["silent", lost],
  ["busy", answer(429)],
])("a %s Discord is asked again, as the same message", async (_, first) => {
  const { outcome, bodies } = await postTo(first, answer(200));

  expect(outcome).toBe("posted");
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toMatchObject({ enforce_nonce: true });
  expect(bodies[0]!.nonce).toMatch(/^.{16,25}$/);
  expect(bodies[1]).toEqual(bodies[0]);
});

test("two posts are two messages, however alike", async () => {
  const fetchMock = mockDiscord();
  await postMessage(TOKEN, CHANNEL, { blocks: [text("hi")] });
  await postMessage(TOKEN, CHANNEL, { blocks: [text("hi")] });

  const [one, two] = fetchMock.mock.calls.map(
    ([, init]) => JSON.parse(init!.body as string) as { nonce: string },
  );
  expect(one!.nonce).not.toBe(two!.nonce);
});

test("a message Discord refuses is not sent again", async () => {
  const { outcome, bodies } = await postTo(answer(401));

  expect(outcome).toContain("discord returned 401");
  expect(bodies).toHaveLength(1);
});

/* Discord promises to know a nonce for "the past few minutes": a later send
   could be a second message, and ping everyone again */
test.each([
  ["down", answer(503), "discord returned 503"],
  ["silent", lost, "no answer in 15 seconds"],
  [
    "busy for ten minutes",
    async () =>
      new Response("{}", { status: 429, headers: { "retry-after": "600" } }),
    "discord returned 429",
  ],
])(
  "a Discord that stays %s is a failure, the last try within a minute",
  async (_, always, says) => {
    const { outcome, bodies, span } = await postTo(always);

    expect(outcome).toContain(says);
    expect(bodies).toHaveLength(3);
    expect(span).toBeLessThanOrEqual(60_000);
  },
);
