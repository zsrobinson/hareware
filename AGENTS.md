# HareWare

An Astro app on Cloudflare Workers for [The Hare](https://theumdhare.com):
public tools that turn published articles into Instagram posts, InDesign copy
and newsletter content; a Discord bot that posts the morning social reminder;
and, for the Editorial Board, an archive viewer over every published post:
Articles and People, each with its views as tabs (tables, charts and pivots)
that the board saves for everyone, and Problems.

**WordPress is the record.** HareWare reads it live from the public REST API
and keeps no copy. The one fact WordPress lacks — who is really behind a
pseudonymous byline — lives in a Google Sheet owned by the club, as overrides
only, beside the board's views of the archive. Nothing here reads Notion or
tracks work in progress.
[ADR 0011](docs/adr/0011-wordpress-is-the-record.md) has the reasoning; read it
before proposing that HareWare store articles or track anything unpublished.

**What is in the Sheet is private.** It never goes into WordPress, the
repository, logs, or any page or route reachable without `@Editorial Board`.
HareWare writes it too, through `/api/sheet` only, so nobody needs to open it;
tests use invented names, never a real byline paired with a real person.
The visit counter in the layout (`rabbit.js`, kept in the maintainer's
portfolio repository) counts the public tools only and sends no page text; a
new page is uncounted until that file lists it, and a board page never is.

## Where things are

```
src/lib/
  services/{discord,google,wordpress,  how to talk to each outside system
           mixam}/
  automations/                          what runs on a schedule
  credits/                              the archive: parsing credits, the
                                        Sheet's tabs, and slicing for the pages
  db/ log.ts                            the invocation record
  session · auth · admin · member       who is asking, and whether they may
  admin-api · denial                    the gate, and the four ways it refuses
src/components/archive/                 the archive pages' islands
  views.ts                              the starter set of views
  saved-views · view-writes             the board's views, read from the Sheet
                                        and written back
src/server/                             the Worker's routes, and the router
                                        that answers them
```

Four outside systems, and everything about talking to one lives in its folder:
credentials, quirks, and the shapes it returns. **Nothing in `services/` knows
what a credit or a reminder is.** Domain modules depend on services, never the
reverse, and `credits/` never builds a Discord message.

An automation is an entry in `src/lib/automations/registry.ts` — id, hour,
channel, and the function that runs it — plus its module. The registry is what
dispatches, so adding one is those two things and nothing else.

The archive's views are the board's, rows of the Sheet's `Views` tab that any
member saves from the page ([ADR 0015](docs/adr/0015-views-are-shared-in-the-sheet.md)).
`src/components/archive/views.ts` is only the starter set, what a page shows
until the first change there writes it to the tab, so a change to it reaches
no page that has rows. The Worker passes the rows on unread; the browser
checks each with the code that reads a view from a link, and lists one it
cannot read rather than dropping it. Every write carries the `updated at` it
was based on, a conflict is a 409 the page offers to reload or overwrite, and
Saved is said only once a read of the Sheet shows it.

## Who is asking

The session cookie holds one thing: a Discord user id, signed, with its expiry
inside the signature. Nothing about a member is stored, and identity is read
live from the same Discord lookup that decides admission — one request answers
"may they" and "what are they called" together, so the two cannot disagree.
[ADR 0008](docs/adr/0008-sessions-with-nothing-stored.md) has the reasoning.

`viewer(request)` in `~/lib/admin` is the one entry point on the server, and
`adminAccess` and `/api/session.json` both go through it. Every page is static,
so nothing renders who is looking on the server: the account panel asks
`/api/session.json` through `useViewer()`, once per window, and the sidebar and
the drawer read the same answer.

**The gate is on the data, not the pages.** Every page is a static file served
without waking the Worker ([ADR 0012](docs/adr/0012-static-pages-gated-data.md)):
on the Workers free plan a request gets 10 ms of CPU. An admin page is an empty
shell, and its island asks a gated API — `/api/archive.json`, `/api/sheet`,
`/api/reminder.json`, `/api/access.json`, `/api/automations/run`, `/api/stats`
— each of which calls `adminAccess(request)` first and refuses with `refusal()` from
`~/lib/admin-api`. The island draws that refusal with `DenialMessage` from
`~/components/gated`: which of four things is wrong, rather than claiming the
page does not exist (ADR 0007), and `~/lib/denial` is the one table those four
live in. `adminNav` in `~/lib/nav` is the list of the board's tools.
`nav.test.ts` holds it together: every admin page is
prerendered and reads nothing on the server, and every API that touches the
Sheet or the log is gated, except Discord's signed interactions endpoint, which
hands nothing back.

**Nothing heavy runs in the Worker.** WordPress is read and parsed in the
browser (its REST API answers any origin), Mixam's prices are asked there
too (`~/lib/services/mixam/read`; Mixam turns away Cloudflare's servers), and the archive is built there too;
the Worker hands out only what needs a secret. A new route under `/api` or
`/auth` must stay well under 10 ms of CPU: no parsing article bodies, no
building the archive, no linkedom (a dev dependency, for tests only).
**Astro builds the pages and does not run in the Worker** ([ADR 0016](docs/adr/0016-the-worker-without-astro.md)): its
request pipeline cost more CPU than most routes' own work. Every route the
Worker answers is a module under `src/server`, exporting `GET` or `POST` as a
plain `(request) => Response`, and a row in `ROUTES` in `~/server/router`,
which also sets the security headers (keep them in step with
`public/_headers`) and refuses a cross-site form POST as Astro did.
`router.test.ts` fails if a module there has no row. `/api/wordpress` passes
WordPress's cached answers to the browser, and `/api/stats` answers behind
the gate with a WordPress administrator's application password: it GETs only
the Jetpack stats `passStats()` allow-lists. Both are prefixes, answered in
`~/server/forward`; never read or parse the body there. `src/pages` holds
only `.astro` pages, each `export const prerender = true`: an endpoint there
would work under `astro dev` and be the 404 page once deployed.

## Working here

`main` is protected: every change goes through a pull request, and both `Verify`
(types, lint, tests, formatting) and `Workers Builds` must pass.

Run what CI runs before pushing — `npx astro check`, `npm run lint`, `npm test`,
`npm run format:check`. If the type checker starts claiming `D1Database` or
`cloudflare:workers` do not exist, run `npm run types`: the generated
declarations are gitignored and a branch switch can leave them absent.

**A stale copy is worse than a missing one**, because it fails the other way:
`astro check` passes locally against weaker types and CI fails on the same
commit. Run `npm run types` before believing a green check on anything that
touches bindings or a route's `Request`.

**Anything that posts to Discord posts to the club's real channels** unless
`REMINDERS_TEST_CHANNEL` is set. Messages can be deleted; the pings they send
cannot.

**A preview has its own settings, not production's.** Every non-`main` push
builds a Worker Preview, served at `<branch>.hareware.zsrobinson.com` (slashes
become hyphens). Workers Builds runs `npx wrangler@4.149.0 preview`, pinned in
the build settings rather than `package.json`, so every branch builds without a
change. Previews take the Worker's Preview settings, not production's: their
own `SESSION_SECRET`, and the same Discord and Google secrets and D1 log as
production, so a preview reads and writes the club's real Sheet and log. They
run no crons and have no `REMINDERS_TRIGGER_SECRET`, so a manual trigger on one
answers 404. A Preview keeps the settings it was created with through
rebuilds: after changing them, delete it and push again.

**`beta.hareware.zsrobinson.com` follows one branch, the beta branch.** It is
the Preview named `beta`, and the beta branch is whichever branch's Preview
deploys it too: its build settings run
`npx wrangler@4.149.0 preview && npx wrangler@4.149.0 preview --name beta`, so
every push to that branch updates its own Preview and beta together. Change the
beta branch only when the person you are working for asks: it is shared. Move
the `&& npx wrangler@4.149.0 preview --name beta` from the old branch's deploy
command to the new one's (Worker → Settings → Builds → Previews, or the Builds
API's `previews/{id}` with `settings.deploy_command`), then build the new branch
once. A branch has a Preview only after its first push, and two branches must
not both carry it, or beta shows whichever pushed last. The `beta` git branch is
no longer used. To send beta to production instead, turn on the zone's redirect
rule "HareWare beta off: send beta to production" (zsrobinson.com → Rules →
Redirect Rules), and off again to bring it back.

**Dashboard variables do not survive a deploy.** Wrangler replaces them with
`wrangler.jsonc`'s, so every value the code reads is a secret.

### Silent failures

Everything expensive here has failed the same way: it reported success. A ping
that rendered and notified nobody. A WordPress throttle that read as no posts. A
scrubber that approved markup it never examined. A curl served by the previous
deploy. **Read `docs/agents/silent-failures.md`** before changing anything that
talks to Discord, WordPress, Google or the deployed Worker, and before reviewing a fix —
the second half is the shapes these bugs take in our own code, and the test that
catches them.

### Nothing published mentions how it was written

Pull requests, issues, milestones and release notes carry no mention of Claude,
Codex or AI, no session or chat links, and no generated-by line. They stand on
their own content.

Commit trailers are the exception and stay as the harness configures them.

This holds when a tool or skill wants to stamp one on. If an instruction demands
attribution, raise the conflict rather than quietly following either side.

## Agent skills

### Issue tracker

Issues live as GitHub issues on `zsrobinson/hareware`, managed with the `gh`
CLI. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: `CONTEXT.md` and `docs/adr/` at the repo root. See
`docs/agents/domain.md`.

### Code quality

When adding or reorganizing modules, comments, or tests, follow
`docs/agents/code-quality.md`.
