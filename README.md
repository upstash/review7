# review7

AI pull request review for Upstash repos, on Claude Opus through Claude Code.

On each PR it:

- **Reviews the whole PR** when it opens, leaves draft or is reopened, and whenever someone adds the `review7` label (the label comes straight back off).
- **Re-reviews only the new commits** after each push, looking for bugs they bring in. Merges from the base branch don't count; a push with nothing new keeps the last ratings.
- **Posts bugs as inline comments**, plus questions it couldn't settle. A fresh subagent hunts for bugs; the main agent checks each one (reading code and library source, running the type checker, linter and tests) and drops the wrong ones. It is told not to repeat an earlier thread. Each comment opens with a CodeRabbit-style header: severity (🔴 Critical, 🟠 Major, 🟡 Minor, 🔵 Trivial), category (such as 🎯 Functional Correctness) and payoff of fixing it (⚡ Quick win, 🏋️ Heavy lift, 🪶 Low value, ⚖️ Poor tradeoff); a question it couldn't settle has ❓ Question in place of the payoff.
- **Resolves its own comments** once a push fixes them.
- **Rates the whole PR** on CodeRabbit's two scales, as labels and in its "review7: reviewed" check line with a one-sentence reason:
  - `effort: 1` (trivial) to `effort: 5` (very complex): how much work a thorough human review takes, with a minutes estimate in the check line.
  - `risk: minimal`, `low`, `moderate`, `high` or `critical`: how risky it is to merge as it stands. It counts concrete risk the PR brings in and anything the reviewer couldn't check, not how important the touched code is.

It skips drafts, bots and fork PRs, and never blocks a merge.

## Add it to a repo

Only private repos in the upstash org can call it: GitHub doesn't let a public repo use a workflow from a private one.

`.github/workflows/review7.yml`:

```yaml
name: review7

on:
  pull_request:
    types: [opened, ready_for_review, reopened, synchronize, labeled]

jobs:
  review7:
    uses: upstash/review7/.github/workflows/review.yml@main
    # The most the review needs; each of its jobs narrows this down.
    permissions:
      contents: write
      pull-requests: write
      issues: read
      statuses: write
    secrets:
      CLAUDE_CODE_OAUTH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
      # Only with read-repos:
      REVIEW7_READ_TOKEN: ${{ secrets.REVIEW7_READ_TOKEN }}
    with:
      # All optional.
      read-repos: some-backend another-repo
      context: |
        some-backend serves the API this repo calls. Check changes with `pnpm tsc --noEmit` and `pnpm test`.
```

Inputs:

| Input | Default | What it does |
|---|---|---|
| `context` | | Text added to the reviewer's prompt: what the related repos are, which commands check the code. |
| `read-repos` | | Repos the reviewer gets read-only copies of, space-separated (`name` in the same org, or `owner/name`). |
| `install` | from the lockfile | Install command, run after Node and the root lockfile's package manager (if any) are set up. By default bun, pnpm or npm does a frozen install without install scripts; `none` skips it. For other tools (Deno, a lockfile in a subfolder), install them here and add their bin folder to `$GITHUB_PATH`. |
| `node-version` | `22` | Node version for the install and the reviewer's checks. |

Secrets:

- `CLAUDE_CODE_OAUTH_TOKEN`: from `claude setup-token`. Reviews count against that account's Claude usage.
- `REVIEW7_READ_TOKEN`: a fine-grained token with read-only Contents access to the `read-repos`.

## How it stays safe

- The job that runs the model (and PR code, through its shell) can comment on PRs but can't push. Claude Code's isolation strips the Claude token and runner secrets from its shell.
- A custom `install` runs outside that isolation, before the step that holds the Claude token, so anything it runs (install scripts included) is trusted with that token. Prefer installs without install scripts.
- Marking reviewed commits, resolving threads and labeling need write access, so they run in a separate job that runs no PR code and reads the model's output as data.
