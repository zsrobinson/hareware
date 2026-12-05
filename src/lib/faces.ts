/*
  discord profiles for a page's ids, each looked up. An id that does not
  resolve, for whatever reason, has no entry and is drawn without a picture.
*/

import { membersById, type Profile } from "./member";

/** profiles keyed by discord user id; the url is discord's cdn, never proxied */
export type Faces = Record<string, Profile>;

export async function faces(
  userIds: (string | null | undefined)[],
  load: (ids: string[]) => Promise<Map<string, Profile>> = membersById,
): Promise<Faces> {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return {};

  const guild = await load(ids);
  const found: Faces = {};

  for (const id of ids) {
    const profile = guild.get(id);
    if (profile) found[id] = profile;
  }

  return found;
}
