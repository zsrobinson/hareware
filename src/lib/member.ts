/* guild members as discord has them now, read live with the bot token. ADR 0008. */

import { env } from "cloudflare:workers";
import {
  lookupMember,
  type MemberLookup,
  type Profile,
} from "./services/discord/guild";

export type { MemberLookup, Profile };

/** somebody's roles and profile, or why we have none */
export async function guildMember(userId: string): Promise<MemberLookup> {
  const token = env.DISCORD_BOT_TOKEN;
  /* no token is our own misconfiguration, not a fact about the member */
  if (!token) return { status: "unreachable" };

  return lookupMember(token, userId);
}

/*
  At most this many ids are looked up for one page, one request each: the
  Workers free plan allows 50 subrequests per request, and the log's whole
  history has had a dozen people in it
*/
export const MAX_LOOKUPS = 25;

/**
 * profiles for these ids, read one by one. An id that is not a member, or
 * that Discord would not answer for, is left out: for avatars, where that is
 * fine. Reading the whole guild instead cost more CPU than the free plan's
 * 10 ms allows, to name a dozen people (ADR 0016)
 */
export async function membersById(
  userIds: string[],
): Promise<Map<string, Profile>> {
  const ids = [...new Set(userIds)].slice(0, MAX_LOOKUPS);
  const lookups = await Promise.all(ids.map((id) => guildMember(id)));

  const found = new Map<string, Profile>();
  lookups.forEach((lookup, index) => {
    if (lookup.status === "member") found.set(ids[index]!, lookup.profile);
  });
  return found;
}
