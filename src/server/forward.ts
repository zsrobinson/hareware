/*
  The two routes that only forward a GET, and answer a prefix rather than one
  path. Any other method falls through to the router, which has no route for
  it, so the stats account's password is only ever sent on a GET.
*/

import { passThrough } from "~/lib/services/wordpress/pass-through";
import { STATS_THROUGH } from "~/lib/services/wordpress/stats";
import { PASS_THROUGH } from "~/lib/services/wordpress/urls";
import { answerStats } from "~/lib/stats-api";

/** the answer to `request` if it is one of these, or null */
export function forward(request: Request): Promise<Response> | null {
  if (request.method !== "GET") return null;
  const url = new URL(request.url);
  /* WordPress's cached answers for the browser */
  if (url.pathname.startsWith(PASS_THROUGH)) return passThrough(url);
  /* Jetpack's view counts, behind the gate */
  if (url.pathname.startsWith(STATS_THROUGH)) return answerStats(request);
  return null;
}
