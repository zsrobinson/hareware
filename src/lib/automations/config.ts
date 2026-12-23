import { DISCORD_ROLES } from "~/lib/services/discord/config";

/* The reminder's settings, as constants: a one-line pull request is a cheaper
   way to change them than a store nobody remembers exists. */

/** Eastern. Not 1 or 2: DST makes 1am happen twice and 2am not at all. */
export const REMINDER_HOUR = 8;

export const SOCIAL_CHANNEL_ID = "1155994296219091014"; // #instagram-posting

/**
 * where a failed run is reported: the bot-noise channel, not one the club reads
 */
export const ALERT_CHANNEL_ID = "1029929430652555364"; // #carl-bot

/**
 * which Discord role covers Instagram each day, keyed by `~/lib/eastern`'s
 * weekday
 */
export const SOCIAL_ROLE_IDS: Record<string, string | undefined> = {
  Monday: DISCORD_ROLES["Monday Poster"],
  Tuesday: DISCORD_ROLES["Tuesday Poster"],
  Wednesday: DISCORD_ROLES["Wednesday Poster"],
  Thursday: DISCORD_ROLES["Thursday Poster"],
  Friday: DISCORD_ROLES["Friday Poster"],
  Saturday: DISCORD_ROLES["Weekend Poster"],
  Sunday: DISCORD_ROLES["Weekend Poster"],
};

/**
 * for links in cron messages, which have no request to take an origin from;
 * optional
 */
export const HAREWARE_ORIGIN: string | undefined =
  "https://hareware.zsrobinson.com";
