# HareWare

The publishing tools and Editorial Board archive for
[The Hare](https://theumdhare.com), the University of Maryland’s satirical
newspaper. Use it at **[hareware.zsrobinson.com](https://hareware.zsrobinson.com)**.

HareWare brings together:

- **Public tools** that turn published articles into Instagram posts, InDesign
  copy and newsletter content. Open to anyone, no account needed.
- **A social reminder** that posts each morning's new articles to
  `#instagram-posting` and pings that day's poster.
- **An archive viewer** for the Editorial Board: Articles and People, each with
  its views as tabs (tables, charts and pivots) that the board saves and shares,
  and Problems, over every published post, with real names in place of
  pseudonyms.

WordPress is the record of what the club published. HareWare reads published
articles live and keeps no server-side copy. The one fact WordPress does not
hold, who is really behind a pseudonymous byline, lives in a small Google Sheet
owned by the club's account, beside the board's views of the archive.
[ADR 0011](docs/adr/0011-wordpress-is-the-record.md) and
[ADR 0015](docs/adr/0015-views-are-shared-in-the-sheet.md) have the reasoning.

Running it, from credentials to handing it over, is in
[docs/runbook.md](docs/runbook.md). Shared vocabulary is in
[CONTEXT.md](CONTEXT.md), and the decisions behind the design are in
[docs/adr](docs/adr).

## Development

Use **Node 24**, as recorded in `.nvmrc`, and npm:

```sh
npm ci
npm run dev
```

`npm ci` installs the lockfile and generates Worker types through `postinstall`.
Local secrets belong in the ignored `.dev.vars`; only the features that need
those secrets require them. The names are in
[the runbook](docs/runbook.md#credentials), and
[Switches](#switches-for-devvars-only) lists what else that file can hold.

`npm run dev` runs the app in workerd, the same runtime Cloudflare serves it
with, via the adapter's Vite plugin.

### When workerd will not start

workerd's allocator assumes a 48-bit userspace address space. Raspberry Pi's
64-bit kernel gives it 39 (`CONFIG_ARM64_VA_BITS=39`), so on a Pi it aborts
before it can start. This takes out `npm run dev`, `npm run preview` and
`wrangler dev --remote` alike — remote mode still runs a local workerd to proxy
through. See [workerd#5020](https://github.com/cloudflare/workerd/issues/5020).

Building, typechecking and tests are unaffected. Use the branch Preview
created by Workers Builds after a push; a local runtime reinstall does not fix
the kernel’s address-space limit.

### Checks

GitHub’s `Verify` check runs the type checker, ESLint, tests, formatting, and
the built site in a browser (`npm run smoke`; it needs workerd, so not on a Pi).
Cloudflare’s separate `Workers Builds: hareware` check runs `npm run build`
(type checking and the production bundle) and deploys the Preview.

```sh
npm run types
node node_modules/astro/bin/astro.mjs check
npm run lint
node node_modules/vitest/vitest.mjs run --maxWorkers=2 --testTimeout=30000
npm run format:check
npm run build
npm run smoke
```

On the shared Pi, run one heavy command at a time and lint only the files you
changed, using `node node_modules/eslint/bin/eslint.js <files>`. Keep the two
worker limit and 30-second test timeout. The live reminder test command,
`npm run reminders:send`, is separate from the ordinary suite and can send real
Discord messages; it is not a routine validation command.

## Worker types

`worker-configuration.d.ts` is the runtime declarations generated from
`wrangler.jsonc`. It is gitignored and written by the `postinstall` hook, so
`npm ci` is all a clone needs.

Run `npm run types` after changing a binding, or whenever the type checker
claims `D1Database` and `cloudflare:workers` do not exist.

Every variable the code reads belongs in `HareWareEnv` in `src/env.d.ts`
(`docs/agents/silent-failures.md` says why).

## Deployment

Changes reach protected `main` through pull requests. Both **Verify** and
**Workers Builds: hareware** must pass. Cloudflare Workers Builds builds and
deploys pushes to `main` to [production](https://hareware.zsrobinson.com);
GitHub Actions validates changes but does not deploy them.

Each non-`main` branch gets a Worker Preview at
`<branch>.hareware.zsrobinson.com` (slashes become hyphens). Previews have their
own session secret but share the real Sheet and invocation log with production:
**treat saves there as real board edits.** They run no crons, and their manual
reminder endpoint returns 404.

`npm run deploy` is an authenticated manual publish command, not the normal
release pipeline. No local deployment credentials are needed to contribute
through a PR.

### Releases

Releases use GitHub releases and `vX.Y.Z` tags, such as `v3.0.0`, on the merged
commit. The sidebar’s build version comes from git tags and the commit hash
through `src/lib/build-version.mjs`; `package.json`’s `0.0.1` is not the product
release number. There is no separate release workflow or changelog file.

## The archive

`/articles`, `/people`, `/problems` and `/settings` read every published post
from the public REST API through the cached `/api/wordpress` pass-through, parse
the credit lines out of each one, and apply the Sheet, all in the browser (ADR
0012). The server keeps nothing: the browser keeps its read of WordPress for up
to a day and checks it for new articles after ten minutes, and asks for the
Sheet on every load and never keeps it.

A credit line is a short paragraph that starts with a known label and a colon:
`Article by: …`, `Image Credits: …`. The names after it are split on commas,
`and` and `&`. `X, as told to Y` and `X (Translated by Y)` credit Y. Any other
parenthesis, and anything starting in lower case, is set aside rather than
counted. Typos in a name are fixed in WordPress, not aliased here; Problems
points at names a letter or two apart, and at lines shaped like a credit that
no label matches.

People are counted in **contributions**: one person in one role on one
article, so writing and illustrating an article is two. Articles also carry
their **words**, counted from the body as it is read, and their **views**,
from Jetpack Stats through the gated `/api/stats`; a chart or pivot of either
sums the articles it lists, and views that could not be read are
unavailable, never zero.

### The Sheet

HareWare reads the Sheet on every load and writes it from the signed-in pages:
who a byline is on one article from Articles (many at once from Settings),
ignored problems from Problems, credit labels from Settings, and views from
Articles and People. Nobody needs to open it in normal use, and HareWare adds
any tab it is missing the first time it saves there. Each tab is read by its
header row, so columns can be in any order.

| Tab         | Columns                                                      | Meaning                                                                                                                                                                                                                                                                                                                                                       |
| ----------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Overrides` | `post_id`, `role`, `byline`, `real_name`, `note`             | A printed `byline` counts as `real_name` on the article `post_id`, in `role` or, blank, any role. A row with a `role` but no byline adds someone the article does not print. Every row names an article ([ADR 0013](docs/adr/0013-pen-names-per-article.md)); a row with no `post_id` counts nowhere, and Settings lists it to set on its articles or remove. |
| `Labels`    | `label`, `role`                                              | Which paragraph labels start a credit line, and whether each credits `writer`, `image` or `other`. Empty, the defaults in `src/lib/credits/labels.ts` apply.                                                                                                                                                                                                  |
| `Ignored`   | `post_id`, `names`, `note`                                   | Articles whose problems are intended, or a pair of similar names that are different people.                                                                                                                                                                                                                                                                   |
| `Views`     | `id`, `page`, `position`, `view`, `updated by`, `updated at` | Each page's views, in `position` order. `view` is the declaration as JSON with `"v": 1`; a row HareWare cannot read is listed in Settings. A page with no rows shows its starter set from `src/components/archive/views.ts`, which the first change there writes ([ADR 0015](docs/adr/0015-views-are-shared-in-the-sheet.md)).                                |

A save says what it changes and what that was. HareWare reads the tab, makes
that one change, and writes the tab back in one call, keeping every other row
and any column of the board's own. Cells go back as the text they showed, so a
formula, date or checkbox typed into a tab becomes plain text at the next save.
Where someone has changed the same thing since, the save is refused and the
page shows theirs; on `Views` it offers to reload or overwrite. Google offers
no lock, so if two saves both read a tab before either has written it, the
second replaces the first.

Every heading above must be in its tab's first row once, except `note`, which
HareWare adds after the last column if it is missing. It writes nothing to a
tab where another is missing or misspelled, and says which.

**What is in the Sheet is private.** It never goes into WordPress, the
repository, the log or a public page. The archive pages are empty shells; the
APIs that hold the data refuse anybody without `@Editorial Board`, and log lines
for Sheet changes name the kind of change and the post id, never a person.

Setting it up: a Google Cloud service account, with the Sheets API enabled on
its project, and the Sheet shared with it as **Editor**. Its key and the Sheet's
id are [credentials](docs/runbook.md#credentials).

## Instagram Posts

The controls on `/generate` tweak one template the club has already settled on:
add options to it rather than new templates. Putting the image creator's byline
beside the author's was tried, and looks wrong when the two differ much in
width. Exported graphics keep the brand's colors; HareWare's own interface is
monochrome.

## Print Pricing

`/print` shows what Mixam would charge to print a magazine, and how that price
moves with the number of copies and of pages: digital printing is cheaper for
short runs, offset for long ones, and the curves show where it switches. The
options, and which combinations Mixam allows, come from Mixam's own magazine
description, so a paper or size Mixam adds appears without a change here; only
the shipping postcode, the quantities on the curve and the magazine the page
starts on are set in code (`src/lib/services/mixam/quote.ts`,
`src/components/print/print-state.ts`). That starting magazine is the one the
Hare prints: 1,500 Letter copies of 20 pages on 80lb Text satin, stapled, with
an 80lb Cover gloss cover printed inside and not laminated. The quantity curve
is linear by default, spaced to show runs of one to three thousand well, with a
switch to a log scale for the whole range.

Mixam has no public API for this. The page asks, from the browser, the same two
endpoints Mixam's own quote page uses: they need no key and answer any origin,
and Mixam turns away requests from Cloudflare's servers, so the Worker is never
involved. A curve is one request to Mixam per point, about twenty, and Mixam
stops answering a browser that asks too fast, so `src/lib/services/mixam/read.ts`
asks three at a time with a pause between, drops points no one is looking at
any more, waits and asks again when Mixam doesn't answer, and keeps each answer
in the browser for an hour. A curve fills in as its points answer, and a point
Mixam didn't answer is a gap rather than a failed page. If Mixam changes those
endpoints' shape, the page says so rather than showing wrong prices.

## The social reminder

A Cloudflare Cron Trigger runs `scheduled()` in `src/worker.ts` every hour.
Cloudflare crons are UTC with no timezone setting, so the reminder decides
whether a given tick is 8am Eastern — see `src/lib/eastern.ts`.

At 8am it asks WordPress for everything published since 8am the day before and,
if there is anything, posts it to `#instagram-posting` with that day's poster
role. A post scheduled for after 8am is announced the next morning. A quiet day
posts nothing and records that it did not. `/reminder` shows what the next run
would announce so far, and every run since.

Automations are listed in `src/lib/automations/registry.ts`, which is also what
dispatches them.

A failed 8am run posts to `#carl-bot` naming the reason, once per streak of
failures. A run fired by hand reports nothing there, because the response
already carries the error. The runbook covers
[firing it by hand](docs/runbook.md#running-the-reminder-by-hand) and
[letting the bot ping](docs/runbook.md#letting-the-bot-ping).

Channel and role ids, the guild id, the reminder hour, HareWare's own origin and
the Discord application id and public key are constants in
`src/lib/automations/config.ts` and `src/lib/services/discord/config.ts`. They
change about once a year, so a one-line pull request is a cheaper way to change
them than a store nobody remembers.

The bot posts as itself rather than through channel webhooks. A webhook author
has no profile to click, needs its own avatar, and turns every channel into a
URL that is a credential to create, store and rotate.

### Switches, for `.dev.vars` only

These exist to exercise the reminder. None belongs in a deployed secret.

| Switch                   | What it does                                                                      |
| ------------------------ | --------------------------------------------------------------------------------- |
| `REMINDERS_DRY_RUN`      | Log the Discord payload instead of sending it                                     |
| `REMINDERS_NO_PING`      | Post as normal but notify nobody — writes the role's name in place of the mention |
| `REMINDERS_IGNORE_HOUR`  | Run the reminder on every tick, not just at 8am                                   |
| `REMINDERS_TEST_CHANNEL` | Send the reminder here instead of `#instagram-posting`                            |

`REMINDERS_IGNORE_HOUR` does the most damage if it reaches production: the
Worker would post every hour until somebody removed it.

## Setup outside the repo

Every credential is optional: a page or reminder whose secret is absent says
which one and does nothing. [The runbook](docs/runbook.md#credentials) lists
them, where each comes from and how to set it, and what to configure in Discord,
Google and Cloudflare.
