/*
  Posting to Discord as the bot, in Components V2: with the flag set there is
  no `content` or `embeds`, only components.
*/

import { fetchWithin } from "~/lib/fetch-within";
import { errorMessage } from "~/lib/utils";
import { roleName } from "./config";
import { IS_COMPONENTS_V2 } from "./message";

/** Discord's component types */
const TEXT_DISPLAY = 10;
const ACTION_ROW = 1;
const BUTTON = 2;
const SEPARATOR = 14;
const LINK_STYLE = 5;

/** Discord's non-link button styles */
const STYLES = { primary: 1, secondary: 2, success: 3, danger: 4 } as const;

export type LinkButton = { label: string; url: string };

/** a button that calls our interactions endpoint back */
export type ActionButton = {
  label: string;
  id: string;
  style?: keyof typeof STYLES;
};

export type Button = LinkButton | ActionButton;

export type Block =
  | { kind: "text"; content: string }
  | { kind: "buttons"; buttons: Button[] }
  | { kind: "separator" };

export const text = (content: string): Block => ({ kind: "text", content });
export const buttons = (...buttons: Button[]): Block => ({
  kind: "buttons",
  buttons,
});
export const separator = (): Block => ({ kind: "separator" });

export type DiscordMessage = {
  blocks: Block[];
  /** role ids this message may ping; every other mention in it stays inert */
  mentionRoleIds?: string[];
};

class DiscordPostError extends Error {}

const ROLE_MENTION = /<@&(\d+)>/g;
const BROADCAST = /@(everyone|here)/gi;
/** `](`, which makes bracketed text a link with a hidden target */
const MASKED_LINK = /\]\(/g;
/** user, role or channel references */
const REFERENCE = /<(@[!&]?|#)(\d+)>/g;

/**
 * what makes bold, italics, underline, strikethrough, spoilers and code, and
 * the backslash that escapes them. Headings, quotes and lists need the start of
 * a line, where no remote text is put
 */
const MARKDOWN = /[\\*_~|`]/g;

/** a zero-width space: breaks the markup without changing how it looks */
const BREAK = "\u200b";

/**
 * Remote text for a text display, shown as it is written: unable to mention
 * anybody, carry a masked link or format itself. Not for a button's label, which
 * is not markdown and would show the backslashes. Required:
 * `allowed_mentions` does not gate mentions in a V2 text display
 * (docs/agents/silent-failures.md).
 */
export function inert(value: string) {
  return value
    .replace(MARKDOWN, "\\$&")
    .replace(BROADCAST, `@${BREAK}$1`)
    .replace(REFERENCE, `<${BREAK}$1$2>`)
    .replace(MASKED_LINK, `](${BREAK}`);
}

/**
 * The block with role mentions replaced by the role's name. Not writing the
 * markup is the only way not to ping (docs/agents/silent-failures.md).
 */
function defuse(block: Block): Block {
  if (block.kind !== "text") return block;

  return {
    ...block,
    content: block.content.replace(
      ROLE_MENTION,
      (markup, id: string) => `@${roleName(id) ?? markup}`,
    ),
  };
}

function render(block: Block) {
  switch (block.kind) {
    case "text":
      return { type: TEXT_DISPLAY, content: block.content };
    case "buttons":
      return {
        type: ACTION_ROW,
        components: block.buttons.map((button) =>
          "url" in button
            ? {
                type: BUTTON,
                style: LINK_STYLE,
                label: button.label,
                url: button.url,
              }
            : {
                type: BUTTON,
                style: STYLES[button.style ?? "primary"],
                label: button.label,
                custom_id: button.id,
              },
        ),
      };
    case "separator":
      return { type: SEPARATOR, spacing: 1, divider: false };
  }
}

/* Before each retry. With every try timing out, the last is sent within a minute
   of the first, inside the few minutes Discord remembers a nonce for; a wait it
   asks for with a 429 could go past that, so these are used instead */
const RETRY_WAITS_MS = [5_000, 20_000];

const sleep = (ms: number) => new Promise((wake) => setTimeout(wake, ms));

/**
 * Posts once, retrying when Discord is busy, down or silent. A post whose
 * answer was lost may still have been made, and it pinged people, so every try
 * carries the same enforced nonce: Discord then returns the message it already
 * has instead of making another.
 */
export async function postMessage(
  token: string,
  channelId: string,
  message: DiscordMessage,
  options: { dryRun?: boolean; silent?: boolean; testChannelId?: string } = {},
) {
  /* the channels are constants: without REMINDERS_TEST_CHANNEL a local run
     posts to the club's real ones */
  const channel = options.testChannelId || channelId;
  const blocks = options.silent ? message.blocks.map(defuse) : message.blocks;

  const body = {
    flags: IS_COMPONENTS_V2,
    components: blocks.map(render),
    /* Discord's default lets a message ping @everyone */
    allowed_mentions: {
      parse: [] as string[],
      roles: options.silent ? [] : (message.mentionRoleIds ?? []),
    },
    /* at most 25 characters */
    nonce: crypto.randomUUID().replaceAll("-", "").slice(0, 25),
    enforce_nonce: true,
  };

  if (options.dryRun) {
    console.log("[discord dry run]", JSON.stringify(body, null, 2));
    return;
  }

  const send = () =>
    fetchWithin(`https://discord.com/api/v10/channels/${channel}/messages`, {
      method: "POST",
      headers: {
        authorization: `Bot ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });

  for (let attempt = 0; ; attempt++) {
    let response: Response | undefined;
    let failure: string;
    try {
      response = await send();
      if (response.ok) return;
      failure = `discord returned ${response.status}: ${await response.text()}`;
    } catch (thrown) {
      failure = `could not reach discord: ${errorMessage(thrown)}`;
    }

    /* Discord read a refused message, and would refuse it again */
    const refused =
      response !== undefined &&
      response.status < 500 &&
      response.status !== 429;
    const wait = refused ? undefined : RETRY_WAITS_MS[attempt];
    if (wait === undefined) throw new DiscordPostError(failure);
    console.warn(`[discord] ${failure}; trying again`);
    await sleep(wait);
  }
}
