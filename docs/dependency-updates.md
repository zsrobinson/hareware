# Dependency updates

Minor and patch updates merge themselves. On the first of each month Dependabot
opens one pull request with every npm update at least a week old
(`compatible`), and as soon as an advisory has a fix, one for security
(`security`). `dependabot-auto-merge.yml` asks GitHub to merge each once
**Verify** and **Workers Builds: hareware** pass, and the merge deploys.

Nothing else is automatic. A pull request that fails a check waits, and the
next month's replaces it with newer versions.

## Once a year

- **Majors.** `npm outdated`, then the changelogs. They are ignored in
  `dependabot.yml` on purpose: GitHub pauses Dependabot, security fixes
  included, once one of its pull requests has been open for 90 days and nobody
  has touched any of them. An advisory only a major fixes still gets its own
  pull request; merge or close it.
- **Prettier** and its plugins, minors too, then `npm run format`. A new
  version may format files differently, which would hold up the whole group.
- **Node**, in `.nvmrc`, `engines` and `@types/node`, which move together.
- **Actions**, in `checks.yml`: GitHub's own two, by major version.

By hand, leave out what is less than a week old:
`npm update --save --min-release-age=7`.

## When one is stuck

- **"This branch is out of date with the base branch"**: something reached
  `main` while its checks ran. Press **Update branch**; auto-merge is still on.
  Left alone, the monthly one is rebased at its next run, a security one is
  not.
- **A review comment left unresolved** also holds a merge.
- **`ESTRICTALLOWSCRIPTS` in Verify**: a package wants to run a script as it
  installs. None here needs one. Find out why, then answer for it in
  `allowScripts` in `package.json`, `false` unless something breaks without it.
- **No auto-merge at all**: the workflow leaves anything outside the two groups,
  with a commit not Dependabot's own, or touching more than `package.json` and
  the lockfile. Its log says which.
- **To stop it all**: disable **Dependabot auto-merge** in the Actions tab.

## What stands in for a reviewer

Verify installs from the lockfile, type checks, lints, tests, and then opens
the built site in Chrome (`npm run smoke`): every page loads without an error,
an article becomes Instagram images, the newsletter lists articles, a magazine
gets a price, a board page draws for a member and refuses anyone else. The
outside systems are stubs, and a request to a live one fails the test. A test
that fails is tried once more in CI; one that then passes is listed as `flaky`
at the end of the log, and is worth fixing.

It does not see how a page looks, or exercise Discord sign-in, writes to the
Sheet, or the reminder. A bad update there shows on the site; revert it.

Against a poisoned release: the week's wait, no install scripts, no third
party's action in either workflow, and a merge job that never runs a pull
request's code. A security fix skips the wait, since GitHub has reviewed its
advisory.

## What it relies on in GitHub's settings

**Allow auto-merge** and squash merging; Dependabot security updates; and on
`main`, both checks required and branches up to date before merging. No secret
or variable. Use `pull_request` in the workflow, never `pull_request_target`:
[GitHub blocks it](https://docs.github.com/en/actions/reference/security/securely-using-pull_request_target)
in public repositories, and the run fails before it starts, with nothing on the
pull request to say so.

Sources: [options](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference),
[Dependabot with Actions](https://docs.github.com/en/code-security/tutorials/secure-your-dependencies/automate-dependabot-with-actions),
[when updates stop](https://docs.github.com/en/code-security/reference/supply-chain-security/troubleshoot-dependabot/dependabot-updates-stopped).
