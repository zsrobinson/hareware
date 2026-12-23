# Running HareWare

For whoever looks after HareWare next, whether or not they have seen the code.
It covers what runs, what to look at when something breaks, every credential,
what to do once a year, and how to hand it over or turn it off.

This file is public. Who currently holds each account, and any private value,
belongs in the club's own handover notes, never here.

## What it is

One Cloudflare Worker named `hareware`. Its pages are static files, and its code
answers only `/api` and `/auth` and runs the hourly cron. Nothing needs
restarting, and there is no server to patch. Left alone, it keeps running until
an account, a credential or an outside service goes away.

| Outside git                         | What HareWare uses it for                                | If it goes away                                                          |
| ----------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------ |
| Cloudflare account                  | The Worker, its cron, the `hareware` D1 log, builds, DNS | Everything stops                                                         |
| Domain of the site's address        | `hareware.zsrobinson.com` and every Preview's address    | The address stops; the Worker still answers on its `workers.dev` address |
| GitHub repository                   | The code; a push to `main` deploys                       | The site keeps running, but nothing can be changed                       |
| Discord application and its bot     | Sign-in, the board's access check, the reminder          | No reminder, and nobody reaches the board pages                          |
| The Hare's Discord server           | Who is on the board, who posts each day, two channels    | The same                                                                 |
| Google Cloud project                | The service account that reads and writes the Sheet      | Pseudonyms count as separate people, and nothing can be saved            |
| The Google Sheet                    | Who is behind each pseudonym, and the board's views      | The same, and **there is no other copy**                                 |
| WordPress.com site, theumdhare.com  | Every article, read without credentials                  | Every tool that reads articles, and the reminder                         |
| A WordPress administrator's account | View counts, through an application password             | View counts read as unavailable; nothing else changes                    |
| Mixam                               | Print Pricing, from the reader's browser                 | That one page                                                            |

### Settings that live only in a dashboard

If the Worker is ever set up again, these are the values to give it.

- **Workers Builds**, on the `hareware` Worker: this repository, production
  branch `main`, root `/`, build command `npm run build`, deploy command
  `npx wrangler deploy`. Previews are on for other branches, with
  `npx wrangler@4.149.0 preview` as their deploy command, pinned there and
  not in `package.json` so that a branch builds whatever wrangler it carries.
- **Domain**: `hareware.zsrobinson.com` as a custom domain, with Previews
  enabled on it. Cloudflare makes its DNS records and certificate itself.
- **Secrets**: production's, and separately the Previews'. See
  [Credentials](#credentials).
- **Redirect rule** on the zone, `HareWare beta off: send beta to production`.
  See [beta](#beta).
- **GitHub**: `main` is protected and requires `Verify` and
  `Workers Builds: hareware`. [Dependency updates](dependency-updates.md) has
  the rest.
- **Discord Developer Portal**, on the application: under OAuth2, the redirect
  `https://<site>/auth/discord/callback` for each address people sign in on;
  under General Information, the interactions endpoint
  `https://<site>/api/discord/interactions`, which answers the "Posted" button.

## When something is wrong

Start with `/reminder`, which lists every run of the reminder. For anything
else, the Worker's **Logs** in the Cloudflare dashboard keep a few days of
requests and errors.

| What people see                                           | Look at                                                                                                                                                                                                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No reminder this morning                                  | `/reminder`. A quiet day says so. "Failed" gives the reason. No row at all means the cron did not run: check the Worker's Triggers for `0 * * * *`.                                                                                         |
| The reminder posts but pings nobody                       | [The bot's permission to ping](#letting-the-bot-ping), then whether the poster role was deleted and made again ([ids](#roles-and-channels)).                                                                                                |
| "Could not check your access" for everyone, for hours     | `DISCORD_BOT_TOKEN`: it was reset, or the bot was removed from the server.                                                                                                                                                                  |
| "This tool is for the Editorial Board", to a board member | They lack the role, or `@Editorial Board` was deleted and made again.                                                                                                                                                                       |
| Sign-in fails                                             | `DISCORD_CLIENT_SECRET` and `SESSION_SECRET` are set, and the address is one of the application's OAuth2 redirects.                                                                                                                         |
| A banner that the Sheet cannot be read                    | The banner carries Google's own message: the key, the sharing, or a renamed tab.                                                                                                                                                            |
| Every save to one tab fails, and other tabs save          | The message names a heading: put it back in the tab's first row, spelled as the [README](../README.md#the-sheet) has it. If it is Google's, about the grid or its limits, the tab may be out of rows: scroll to its end and add a thousand. |
| View counts unavailable                                   | `WORDPRESS_STATS_USER` and `WORDPRESS_STATS_PASSWORD`: that person may have left the site.                                                                                                                                                  |
| "WordPress is busy"                                       | WordPress.com is limiting requests. It passes by itself.                                                                                                                                                                                    |
| Articles missing or miscounted                            | `/problems` first. The credit line is fixed in WordPress; a pseudonym is set in Articles here.                                                                                                                                              |
| A bad deploy                                              | The Worker's **Deployments** → roll back to the one before, then merge a revert of the pull request, as the next merge deploys `main` again. If a secret was changed since the version you went back to, set it again after the revert.     |

A failed 8am run also posts to `#carl-bot`, once per streak of failures. **That
message is sent by the same bot as the reminder**, so when the bot's token is
revoked or the Worker is stopped, no message comes. If mornings go quiet for
longer than the club does, look at `/reminder`; "Could not check your access"
there means the token itself, and the Worker's Logs have the rest.

The **Reminder check** workflow on GitHub looks from outside: at 9:17 and
1:17 each day it asks `/api/health`, and opens an issue if the reminder did not run or
failed. Watch the repository to be emailed about it. GitHub turns scheduled
workflows off after 60 days without activity in a public repository; turn it
back on under Actions → Reminder check → Enable workflow.

**A missed morning is not made up.** The next run covers its own day only. Look
in `#instagram-posting` first; if the reminder is not there,
[run it by hand](#running-the-reminder-by-hand) before the next 8am. Whenever it
runs, it announces the day up to the last 8am, and leaves anything newer to the
next morning. So a run after a reminder that did post sends that one again,
pings included.

[Silent failures](agents/silent-failures.md) lists the ways these systems report
success without doing the thing. Read it before fixing any of them.

### If the Sheet is damaged

This has not been tried. HareWare keeps no history of the Sheet, so recovery is
Google's. In the Sheet, **File → Version history → See version history**
restores an earlier state. HareWare's own saves appear there as the service
account.

If the Sheet itself is lost, start from a copy or a new spreadsheet: share it
with the service account as **Editor**, then set `GOOGLE_SHEET_ID` for
production and for the Previews. HareWare adds missing tabs the first time it
saves. The README has [the tabs and columns](../README.md#the-sheet).

## Credentials

Every one is a Worker secret, and every one is optional: a feature whose secret
is missing says so and does nothing. Never set one as a dashboard _variable_: the
next deploy replaces variables with those in `wrangler.jsonc`, which has none.
The steps for replacing them have not been tried since this was written.

| Secret                       | What it is                                                             | How to replace it                                                                                                                                                                                    |
| ---------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DISCORD_BOT_TOKEN`          | Sends the reminder and reads who holds which role                      | Developer Portal → the application → Bot → Reset Token. The old one stops at once, so set the new one straight away, before 8am.                                                                     |
| `DISCORD_CLIENT_SECRET`      | Exchanged once per sign-in                                             | Developer Portal → OAuth2 → Reset Secret. Only new sign-ins are affected.                                                                                                                            |
| `SESSION_SECRET`             | Signs the session cookies                                              | `openssl rand -hex 32`. Signs everybody out, which is also how to end every session at once. Previews have their own.                                                                                |
| `GOOGLE_SERVICE_ACCOUNT_KEY` | The service account's whole JSON key file                              | Google Cloud console → IAM & Admin → Service Accounts → Keys → Add key. Set it, check `/articles` shows no banner, disable the old key, and delete it a day later. Keys do not expire by themselves. |
| `GOOGLE_SHEET_ID`            | The Sheet's id, from its address. Secret, as this repository is public | Only when the Sheet is replaced.                                                                                                                                                                     |
| `WORDPRESS_STATS_USER`       | The WordPress administrator whose account reads view counts            | With the next one, when that person leaves the site.                                                                                                                                                 |
| `WORDPRESS_STATS_PASSWORD`   | That account's application password                                    | Signed in to WordPress as them: Users → Profile → Application Passwords. Add a new one, set it, revoke the old one. It is shown once.                                                                |
| `REMINDERS_TRIGGER_SECRET`   | Lets a terminal run the reminder by hand. Production only              | `openssl rand -hex 32`. Unset, `/api/automations/run` answers 404.                                                                                                                                   |

To set one in production, open the Worker in the Cloudflare dashboard: Settings →
Variables and Secrets → Add, type **Secret**, then Deploy. Or, from a clone:

```sh
npx wrangler secret put <NAME>
```

Both are live immediately. **After a rollback, merge the revert first**: wrangler
refuses while the latest version is not the live one.

Previews hold their own copies of all but the last. Set the one new Previews
start from, then fix or delete the Previews that already exist, which keep the
value they were created with:

```sh
npx wrangler preview base-config secret put <NAME>
npx wrangler preview secret put <NAME> --name <preview>
```

The Discord application's id and public key, the server's id, and the channel
and role ids are not secret. They are constants in
`src/lib/services/discord/config.ts` and `src/lib/automations/config.ts`.

## Roles and channels

HareWare knows Discord's roles and channels by id. Giving a role to somebody
else, or renaming it, needs nothing here. **Never delete one and make it
again**: the new one has a new id. A replaced poster role pings nobody while the
run still reads as fine, and a replaced `@Editorial Board` locks everybody out.
If it has happened, put a role's new id in the first of the files above, or a
channel's in the second, by pull request.

### Letting the bot ping

A role mention can look right and reach nobody. Give the **HareWare** role
**Mention @everyone, @here, and All Roles**, plus **View Channel** and **Send
Messages** in `#instagram-posting` and `#carl-bot`. Marking the poster roles
Mentionable would also work, but then any member can ping them.

That permission is broad, so the message is what is narrowed: `inert()` in
`src/lib/services/discord/post-message.ts` strips mentions from every headline,
and the only one that survives is ours.

### Running the reminder by hand

```sh
curl -X POST \
  -H "Authorization: Bearer $REMINDERS_TRIGGER_SECRET" \
  "https://hareware.zsrobinson.com/api/automations/run?dry=1"
```

`?dry=1` says what it would post and posts nothing. `?silent=1` posts and pings
nobody. Each counts whatever its value, so `?dry=0` is a dry run too, and an
option it does not know is refused. **With neither, it posts to `#instagram-posting` and pings that day's
poster.** A run by hand that fails says so in its answer and not in
`#carl-bot`.

## Once a year, when the board changes

Most of what changes with the club's year needs no code.

| What changes           | Who changes it, and where                                                          |
| ---------------------- | ---------------------------------------------------------------------------------- |
| Who is on the board    | Discord: give and take `@Editorial Board`. It applies on the next click.           |
| Who posts on each day  | Discord: the five weekday poster roles and the weekend one. Usually each semester. |
| Sections               | WordPress categories. HareWare shows whatever is there.                            |
| Labels in credit lines | Settings, by anyone on the board.                                                  |
| The board's views      | The tabs on Articles and People, by anyone on the board.                           |
| The usual magazine     | `HARE` in `src/components/print/print-state.ts`, by pull request.                  |
| A channel, or the hour | `src/lib/automations/config.ts`, by pull request.                                  |

Semesters are fixed: Spring is January to May, Fall is June to December.

Then, about ten minutes:

1. **Does each account still have somebody?** Go down the first table. The ones
   that lapse quietly are personal: the WordPress account behind the view
   counts, the Google accounts that own the Sheet and the Cloud project, and the
   Discord account that owns the application. Google may delete a personal
   account
   [unused for two years](https://support.google.com/accounts/answer/12418290),
   and Discord
   [does the same](https://support.discord.com/hc/en-us/articles/5106714856215-Inactive-Account-Deletion).
   HareWare using the Sheet may not count as its owner using it, so sign in.
2. **Keep a copy of the Sheet.** File → Make a copy, into an account other than
   the owner's, shared with nobody new. It holds real names: never download it
   into this repository or post it in a channel.
3. **Will anything be billed or expire?** The domain, and the WordPress.com plan.
4. **Node.** `.nvmrc` names the version builds use. Move to a newer long-term
   release before its
   [end of life](https://github.com/nodejs/Release#release-schedule); Node 24's
   is April 2028. The compatibility date in `wrangler.jsonc` can stay:
   Cloudflare supports
   [old dates forever](https://developers.cloudflare.com/workers/configuration/compatibility-dates/).
5. **Dependency pull requests.** Merge or close what has piled up
   ([how](dependency-updates.md)). An old site with old dependencies still runs.

## Handing it over

Add the new person beside the old one, check they can do the job, and only then
remove anybody.

- **Cloudflare**: Manage Account → Members, or move the Worker as below.
- **GitHub**: a collaborator on the repository, or transfer it. After a transfer,
  reconnect Workers Builds, check `main` is still protected, and change the
  repository's name in `src/components/sidebar-account.tsx`,
  `.github/workflows/dependabot-auto-merge.yml` and
  `.github/workflows/reminder-check.yml`: both workflows skip a repository of
  any other name, and say nothing.
- **Discord**: the application's owner can move it to a
  [Team](https://docs.discord.com/developers/topics/teams), which several people
  can belong to. It cannot be moved back.
- **Google**: add an Owner to the Cloud project under IAM, and transfer the
  Sheet's ownership in its Share dialog.
- **WordPress**: a new application password from the new person's account.
- Replace every credential the person leaving could have kept.

### Moving to another Cloudflare account or address

This has not been tried. **Two Workers with a cron and the bot's token both post
at 8am**, so the new one gets the token last, and the old one keeps the reminder
until then.

1. Disconnect Workers Builds from the old Worker, which keeps running, and take
   `Workers Builds: hareware` off `main`'s required checks. Merge nothing that is
   not part of the move until step 6.
2. In the new account, `npx wrangler d1 create hareware`, and put the new id in
   `wrangler.jsonc`, in both places. `npm run db:migrate` makes an empty log. To
   keep the old one, `wrangler d1 export` it instead and load the file; it names
   people, so keep it out of the repository. If the address is changing, change
   `HAREWARE_ORIGIN` in `src/lib/automations/config.ts`, the addresses in
   `.github/workflows/reminder-check.yml` and the README too, and
   remove the `rabbit.js` tag from `src/layouts/dashboard.astro` or have it count
   the new host: that script is the first maintainer's. Merge.
3. Connect Workers Builds to the new account with
   [the settings above](#settings-that-live-only-in-a-dashboard) and let it deploy
   `main`. Set every secret for the Previews, and every one **except
   `DISCORD_BOT_TOKEN`** for production.
4. Just after an 8am run, move the address: add it to the new Worker as a custom
   domain, whose zone must be in the same account. An unchanged address comes off
   the old Worker first. For a changed one, add the OAuth2 redirect and change the
   interactions endpoint in the Developer Portal. Until step 5 is done, the board
   pages there say "Could not check your access".
5. Before the next 8am, in this order: remove the old Worker's cron, set
   `DISCORD_BOT_TOKEN` on the new one, sign in, open Articles, and run the
   reminder with `?dry=1`. To back out, delete the token from the new Worker
   before putting the old one's cron back.
6. Require the new account's `Workers Builds: hareware` check on `main`. Once a
   morning's run shows on its `/reminder`, delete the old Worker.

HareWare is built to fit the
[free plan](https://developers.cloudflare.com/workers/platform/limits/)
([ADR 0016](adr/0016-the-worker-without-astro.md)).

## Turning it off

This has not been tried.

Only the reminder: set `"crons": []` in `wrangler.jsonc` and merge. Removing the
cron in the dashboard also works, until the next deploy puts it back.

Everything:

1. Tell the board, and remove the cron so that nothing posts.
2. **Keep the Sheet.** It is the only record of who wrote under each pseudonym.
   Give it to an account the club will still have.
3. Delete the Worker, its Previews and the `hareware` D1 database.
4. Revoke the credentials where they were made: the bot's token (or delete the
   application), the service account, and the WordPress application password.
5. Archive the repository. The articles are WordPress's and are not affected.

## Beta

`beta.hareware.zsrobinson.com` is off: the zone's redirect rule
`HareWare beta off: send beta to production` sends every visit to production with
a 302, keeping the path and query.

To use it again, for one branch at a time:

1. On the Worker's build settings for that branch's Previews, make the deploy
   command
   `npx wrangler@4.149.0 preview && npx wrangler@4.149.0 preview --name beta`.
   The branch has settings only after its first push. In the API this is
   `settings.deploy_command` on the Builds `previews/{id}`.
2. Build the branch once. After that every push updates its own Preview and beta.
3. Turn the redirect rule off: zsrobinson.com → Rules → Redirect Rules.

To move beta to another branch, take the second command off the old branch before
adding it to the new one. If two carry it, beta shows whichever pushed last. The
git branch once called `beta` plays no part.
