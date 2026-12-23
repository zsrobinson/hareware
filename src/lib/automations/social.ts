import {
  buttons,
  inert,
  postMessage,
  separator,
  text,
  type Block,
} from "~/lib/services/discord/post-message";
import { dayBefore, easternInstant, easternNow } from "~/lib/eastern";
import { recent } from "~/lib/log";
import { failed, misconfigured, ok, skipped, type Result } from "~/lib/result";
import { postedId } from "~/lib/services/discord/posted-button";
import { toArticleSlug } from "~/lib/services/wordpress/article-url";
import { postsPublishedAfter, type Post } from "~/lib/services/wordpress/posts";
import type { ReadOptions } from "~/lib/services/wordpress/request";
import {
  HAREWARE_ORIGIN,
  REMINDER_HOUR,
  SOCIAL_CHANNEL_ID,
  SOCIAL_ROLE_IDS,
} from "./config";

/*
  Components V2 allows forty components in a message, counting the buttons
  inside a row. An article is four (its text, a row, two buttons) and every
  one after the first adds a separator: seven is 34, with room for "+N more".
  Over the limit Discord refuses the whole message.
*/
const MAX_ARTICLES = 7;

/** "Fri, Nov 6, 8:00 AM", Eastern: how a summary or the page names an instant */
export function easternLabel(date: Date | string | number) {
  return (
    new Date(date)
      .toLocaleString("en-US", {
        timeZone: "America/New_York",
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
      /* newer ICU puts a narrow no-break space before AM */
      .replace(/\u202f/g, " ")
  );
}

const articles = (count: number) =>
  `${count} ${count === 1 ? "article" : "articles"}`;

/** what the reminder would post at `now`, without posting it */
export type SocialPlan =
  | { status: "misconfigured"; summary: string }
  | { status: "failed"; summary: string }
  | {
      status: "ready";
      /** what is announced published after `since`, and by `until` */
      since: string;
      until: string;
      roleId: string;
      weekday: string;
      articles: Pick<Post, "id" | "title" | "link" | "publishedAt">[];
    };

/**
 * The reminder announces the day up to the last 8am, whenever it runs, so each
 * morning's window begins where the one before ended. A run by hand at 10am
 * announces what 8am's did or should have; a post from 9am is the next
 * morning's, and would be announced twice if the window ended at `now`.
 */
export function announcedWindow(now: Date): { since: Date; until: Date } {
  const eastern = easternNow(now);
  const lastRunDay =
    eastern.hour >= REMINDER_HOUR ? eastern.date : dayBefore(eastern.date);
  return {
    since: easternInstant(dayBefore(lastRunDay), REMINDER_HOUR),
    until: easternInstant(lastRunDay, REMINDER_HOUR),
  };
}

export async function planSocialPing(
  now: Date,
  read: ReadOptions = {},
): Promise<SocialPlan> {
  const { weekday } = easternNow(now);
  const roleId = SOCIAL_ROLE_IDS[weekday];
  if (!roleId)
    return {
      status: "misconfigured",
      summary: `Not set up: no poster role for ${weekday}`,
    };

  const { since, until } = announcedWindow(now);
  let posts: Post[];
  try {
    posts = await postsPublishedAfter(since, read);
  } catch (error) {
    return {
      status: "failed",
      summary: `Could not read WordPress: ${String(error)}`,
    };
  }

  return {
    status: "ready",
    since: since.toISOString(),
    until: until.toISOString(),
    roleId,
    weekday,
    articles: posts
      .filter((post) => Date.parse(post.publishedAt) <= until.getTime())
      .map(({ id, title, link, publishedAt }) => ({
        id,
        title,
        link,
        publishedAt,
      })),
  };
}

/*
  How long the scheduled run waits before asking a WordPress that did not answer
  again. Waiting costs no CPU. With every request timing out and Discord then as
  slow, a run still ends inside the 15 minutes Cloudflare gives a cron.
*/
const OUTAGE_WAITS_MS = [30_000, 2 * 60_000, 4 * 60_000];

/* An article missing from an old copy of the list would be announced nowhere,
   since tomorrow's run looks only at tomorrow's day */
const planToSend = (now: Date) => planSocialPing(now, { fresh: true });

/**
 * the plan, asked for until WordPress answers or the waits run out, or null if
 * somebody seeing no reminder sent it by hand meanwhile
 */
async function planPatiently(env: Env, now: Date): Promise<SocialPlan | null> {
  let plan = await planToSend(now);
  for (const wait of OUTAGE_WAITS_MS) {
    if (plan.status !== "failed") break;
    console.warn(`[social-ping] ${plan.summary}; asking again`);
    await new Promise((wake) => setTimeout(wake, wait));
    plan = await planToSend(now);
    /* after the plan, so that nothing slow comes between this and the post */
    if (await sentSince(env.DB, now)) return null;
  }
  return plan;
}

/** whether the log has the reminder going out since `instant`; if it cannot be
    read, it says nothing */
async function sentSince(db: D1Database | undefined, instant: Date) {
  const rows = db ? await recent(db, ["social-ping"], 5).catch(() => []) : [];
  return rows.some(
    (row) => row.outcome === "ok" && row.at * 1000 >= instant.getTime(),
  );
}

export async function sendSocialPing(
  env: Env,
  now: Date,
  patient = false,
): Promise<Result> {
  if (!env.DISCORD_BOT_TOKEN)
    return misconfigured("Not set up: DISCORD_BOT_TOKEN is unset");

  const plan = await (patient ? planPatiently(env, now) : planToSend(now));
  if (!plan) return skipped("Already sent by hand this morning");
  if (plan.status === "misconfigured") return misconfigured(plan.summary);
  if (plan.status === "failed") return failed(plan.summary);

  /* by hand, later than the window's end, "since" would claim to cover more */
  const when =
    Date.parse(plan.until) < now.getTime()
      ? `between ${easternLabel(plan.since)} and ${easternLabel(plan.until)}`
      : `since ${easternLabel(plan.since)}`;
  if (plan.articles.length === 0) return skipped(`Nothing new ${when}`);

  const listed = plan.articles.slice(0, MAX_ARTICLES);
  const unlisted = plan.articles.length - listed.length;
  const blocks: Block[] = listed.flatMap((article, index) => [
    // Discord pings once however often the mention appears
    ...(index > 0 ? [separator()] : []),
    text(`<@&${plan.roleId}> **${inert(article.title)}**`),
    buttons(
      /* the label is the state, not the action; the message is the record */
      {
        label: "Not posted",
        id: postedId(toArticleSlug(article.link)),
        style: "danger",
      },
      {
        label: "Open Post Generator",
        url: `${HAREWARE_ORIGIN}/generate?article=${toArticleSlug(article.link)}`,
      },
    ),
  ]);
  /* without it, the articles past the limit are announced nowhere */
  if (unlisted > 0) blocks.push(text(`+${unlisted} more`));

  await postMessage(
    env.DISCORD_BOT_TOKEN,
    SOCIAL_CHANNEL_ID,
    { blocks, mentionRoleIds: [plan.roleId] },
    {
      dryRun: Boolean(env.REMINDERS_DRY_RUN),
      silent: Boolean(env.REMINDERS_NO_PING),
      testChannelId: env.REMINDERS_TEST_CHANNEL,
    },
  );

  const verb = env.REMINDERS_DRY_RUN ? "Would announce" : "Announced";
  const extra =
    unlisted > 0 ? ` (${listed.length} listed, +${unlisted} more)` : "";
  return ok(
    `${verb} ${articles(plan.articles.length)} published ${when}${extra}`,
  );
}
