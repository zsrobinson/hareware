/*
  Everything the Worker answers. Every page is a static file the asset server
  hands out without waking the Worker (ADR 0012), so only `/api/*` and
  `/auth/*` reach here, and a request gets 10 ms of CPU on the free plan.
  Astro's request pipeline cost more of that than most routes' own work: about
  3 ms warm and 5 ms on a fresh isolate before a route ran (ADR 0016). So the
  routes are a table, and Astro only builds the pages.

  Astro gave the routes two things besides dispatch, and both are here: the
  security headers its middleware set, and its refusal of a cross-site form
  POST.
*/

import * as access from "./api/access.json";
import * as archive from "./api/archive.json";
import * as run from "./api/automations/run";
import * as interactions from "./api/discord/interactions";
import * as health from "./api/health";
import * as reminder from "./api/reminder.json";
import * as session from "./api/session.json";
import * as sheet from "./api/sheet";
import * as discord from "./auth/discord";
import * as callback from "./auth/discord/callback";
import * as logout from "./auth/logout";
import { forward } from "./forward";

type Handler = (request: Request) => Promise<Response>;
type Methods = { GET?: Handler; POST?: Handler };

export const ROUTES: Record<string, Methods> = {
  "/api/access.json": access,
  "/api/archive.json": archive,
  "/api/automations/run": run,
  "/api/discord/interactions": interactions,
  "/api/health": health,
  "/api/reminder.json": reminder,
  "/api/session.json": session,
  "/api/sheet": sheet,
  "/auth/discord": discord,
  "/auth/discord/callback": callback,
  "/auth/logout": logout,
};

/*
  Defence in depth behind `~/lib/services/wordpress/scrub-html`. The static
  pages get the same ones from public/_headers; keep the two in step. No
  `script-src`: Astro inlines its island scripts, so it would need nonces first.
*/
const SECURITY_HEADERS: [string, string][] = [
  [
    "content-security-policy",
    [
      /* an injected <base> would repoint every relative url */
      "base-uri 'self'",
      "object-src 'none'",
      "form-action 'self'",
      /* clickjacking an admin page could press a button that writes or posts */
      "frame-ancestors 'none'",
    ].join("; "),
  ],
  ["x-content-type-options", "nosniff"],
  ["referrer-policy", "strict-origin-when-cross-origin"],
];

/* what a cross-site HTML form can send; anything else is preflighted */
const FORM_TYPES = [
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "text/plain",
];

/*
  Astro's own check, kept as it was (astro/dist/core/app/origin-check.js):
  sign-out is a form POST, and another site must not be able to send one.
  JSON and requests with no browser behind them (curl, Discord) pass.
*/
export function crossSiteForm(request: Request, url: URL): boolean {
  if (request.method === "GET" || request.method === "HEAD") return false;
  const type = request.headers.get("content-type")?.toLowerCase();
  if (type && !FORM_TYPES.some((form) => type.includes(form))) return false;
  switch (request.headers.get("sec-fetch-site")) {
    case null:
    case "":
      break;
    case "same-origin":
    case "none":
      return false;
    default:
      return true;
  }
  const origin = request.headers.get("origin");
  return origin !== null && origin !== url.origin;
}

function withHeaders(response: Response): Response {
  /* a redirect's headers are immutable, so always a copy */
  const headers = new Headers(response.headers);
  for (const [name, value] of SECURITY_HEADERS) headers.set(name, value);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

const text = (body: string, status: number, headers: HeadersInit = {}) =>
  new Response(body, {
    status,
    headers: { "cache-control": "no-store", ...headers },
  });

async function dispatch(request: Request, url: URL): Promise<Response> {
  /* one trailing slash is the same address, as it was under Astro */
  const path =
    url.pathname.length > 1 ? url.pathname.replace(/\/$/, "") : url.pathname;
  const methods = ROUTES[path];
  if (!methods) return text("Not found", 404);

  const head = request.method === "HEAD";
  const handler = head
    ? methods.GET
    : request.method === "GET" || request.method === "POST"
      ? methods[request.method]
      : undefined;
  if (!handler) {
    return text("Method not allowed", 405, {
      allow: Object.keys(methods).join(", "),
    });
  }

  if (crossSiteForm(request, url)) {
    return text(
      `Cross-site ${request.method} form submissions are forbidden`,
      403,
    );
  }

  try {
    const response = await handler(request);
    return head ? new Response(null, response) : response;
  } catch (error) {
    console.error(`[router] ${request.method} ${path} threw`, error);
    return text("Something went wrong", 500);
  }
}

/** the Worker's answer to anything under /api or /auth */
export async function route(request: Request): Promise<Response> {
  /* streamed through unread, so left as WordPress and Jetpack answer */
  const forwarded = forward(request);
  if (forwarded) return forwarded;

  return withHeaders(await dispatch(request, new URL(request.url)));
}
