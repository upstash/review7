# review7

AI pull request review for Upstash repos, using one GPT-6.3 Astra review through Codex at high reasoning effort.

On each PR it:

- **Reviews the whole PR** when it opens, leaves draft or is reopened, and whenever someone adds the `review7` label (the label comes straight back off).
- **Re-reviews only the new commits** after each push, looking for bugs they bring in. Merges from the base branch don't count; a push with nothing new keeps the last ratings.
- **Posts bugs as inline comments**, plus questions it couldn't settle. The reviewer can read library source and run local checks. It is asked not to repeat earlier threads. If GitHub rejects an inline location, the finding goes in a PR review instead.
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
      REVIEW7_CODEX_SESSION: ${{ secrets.REVIEW7_CODEX_SESSION }}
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

- `REVIEW7_CODEX_SESSION`: a time-limited session from a dedicated Codex device login. Reviews use that ChatGPT account’s Codex allowance, not an API key.
- `REVIEW7_READ_TOKEN`: a fine-grained token with read-only Contents access to the `read-repos`.

## Device login

On a trusted host, use a separate login, not your interactive Codex session:

```sh
export CODEX_HOME="$HOME/.local/share/review7-codex"
install -d -m 700 "$CODEX_HOME"
codex login --device-auth
```

Run `python3 sync-session.py --sync upstash/review7` on that host for each allowed caller (replace the repo name), initially and then hourly. Use a trusted copy of the script, never code from a PR. The host needs Codex, Python 3 and a `gh` login that can set Actions secrets on the target repo. The script asks Codex to refresh expiring sessions and sends only a non-refreshable session to GitHub. If the device login is revoked, sign in again and repeat the sync.

Only enable this for private repos where everyone who can change Actions workflows is trusted with a temporary session. Never put the host's `auth.json` in GitHub.

## How it stays safe

- Codex runs in a workspace sandbox without network access or a GitHub token. The shell cannot read the Codex home directory or gain privileges through sudo.
- Custom installs run outside the sandbox before Codex starts. Only use trusted commands and prefer installs without install scripts.
- The workflow posts findings before the next review of the same PR starts. The review job can comment but cannot push.
- A separate job runs no PR code. It reads the ratings as data, marks reviewed commits, resolves the bot's own threads and labels the PR.
