# 16. The Worker without Astro

**Status:** Accepted — 2026-12-05. Amends ADR 0012: the routes it left in the
Worker no longer run through Astro, and the Sheet's token is shared between
isolates rather than kept per isolate.

## Context

ADR 0012 took every page out of the Worker, so only `/api/*` and `/auth/*`
wake it, and set the bar that every route's typical request sits well under
the free plan's 10 ms of CPU. The free plan forgives the odd overrun, not a
habit of them: a Worker that goes over consistently is stopped and its
readers see Error 1102. HareWare is moving to the Hare's own Cloudflare
account, which will be on the free plan with nothing else paying for
headroom.

Production did not meet the bar. Workers Logs for the week before this
change: `/auth/discord` 5 ms at the median and 15 ms at p99,
`/api/archive.json` 8 ms and 18 ms, `/api/reminder.json` up to 16 ms. Traffic
is a few dozen requests a day, so most land on a fresh isolate, and a fresh
isolate pays for compiling whatever code a request touches.

Profiling the built Worker in workerd, cold and warm, with invented data
shaped like production, showed where that went:

- **Astro's request pipeline.** Its router, middleware chain, render context
  and the adapter around them, about 800 KB of bundle, ran before any route
  did. A cold `/auth/discord`, whose own work is one signed cookie and a
  redirect, cost 7.2 ms; a probe for `/api/.env` that Astro answered with its
  404, 8.9 ms.
- **The Sheet's sign-in.** Each fresh isolate signed a new RS256 token for
  Google, the single most expensive step on `/api/archive.json`, and read the
  tab list before the tabs.
- **Reading the whole guild** to put names and faces beside a dozen people in
  the reminder log: 400 members, every one parsed, on every fresh isolate.
- **drizzle's query builder** around three plain statements, and reading 300
  log rows to keep the two kinds the page shows.

## Decision

**Astro builds the pages and does not run in the Worker.** The ten routes are
plain functions of a `Request` in `src/server/`, dispatched from one table in
`src/server/router.ts`. The router keeps the two things Astro gave them
besides dispatch: the security headers its middleware set, and its refusal of
a cross-site form POST, reproduced from Astro's own check. An unknown address
under `/api` or `/auth` is a 404 with no code behind it. `astro dev` still
hands Astro every other address, so pages work as before in development;
`import.meta.env.DEV` keeps that path out of the production bundle.

**The Sheet's token is shared through the Cache API**, under a key no request
can reach, for two minutes less than Google grants it. A fresh isolate in a
data centre that has already signed in reads it rather than signing again.
The cache is per data centre, so the first request in each still signs. If
the cache fails, the client signs as before.

**The Sheet is one request.** `batchGet` reads every tab at once; only when
Google refuses it because a tab is missing does the client ask which tabs
exist and read those.

**Names come from one lookup per person.** The reminder log looks up each
person in it, at most 25 a request, rather than the whole guild. The bot no
longer needs Discord's Server Members intent.

**The log is plain D1.** `src/lib/db/schema.ts` still describes the table for
drizzle-kit and the migrations; the log reads and writes it with prepared
statements, filtered in SQL.

**Derived HMAC keys are kept per isolate**, so a request signs and checks its
cookies without deriving the key again.

## Consequences

- The Worker's bundle is about 90 KB, down from about 800 KB.
- CPU in the profiling harness, cold median and warm median, before and after
  (the harness counts some waiting as CPU, so read these against each other,
  not against the 10 ms):

  | Route                | Cold before | Cold after | Warm before | Warm after |
  | -------------------- | ----------- | ---------- | ----------- | ---------- |
  | `/api/session.json`  | 10.3        | 6.1        | 1.5         | 0.9        |
  | `/api/archive.json`  | 20.3        | 20.0       | 3.5         | 2.6        |
  | `/api/reminder.json` | 25.1        | 14.1       | 6.7         | 6.0        |
  | `/auth/discord`      | 7.2         | 1.1        | 0.3         | 0.1        |
  | `/api/.env` (404)    | 8.9         | 0.3        | 0.8         | 0.0        |
  | `/api/wordpress`     | 2.5         | 1.7        | 0.0         | 0.0        |

  The harness starts a new runtime for every cold run, so its cache is always
  empty and `/api/archive.json` signs every time; in production most fresh
  isolates find the token.

- A new route is a module in `src/server/` and a line in the table.
  `router.test.ts` fails if a module is missing from it, and `nav.test.ts`
  fails if an endpoint appears under `src/pages/`, where it would build and
  then answer nothing in production.
- Up to 25 Discord requests on the reminder page. A person Discord does not
  answer for shows without a face, as before.
- Verify as ADR 0012 says, with `$workers.event.path` for the route.
