# review7

AI pull request review for Upstash repos, using one GPT-6.3 Astra review through [Freehand](https://github.com/microsoft/FreeHand) at high reasoning effort, on GitHub-hosted runners.

On each PR it:

- **Reviews the whole PR** when it opens, leaves draft or is reopened, and whenever someone adds the `review7` label (the label comes straight back off).
- **Re-reviews only the new commits** after each push, looking for bugs they bring in. Merges from the base branch don't count; a push with nothing new reuses the previous check.
- **Posts bugs as inline comments**, each with a severity (🔴 critical, 🟠 high, 🟡 medium or 🔵 low). The reviewer can read library source and run local checks. It is asked not to repeat earlier threads. If GitHub rejects an inline location, the finding goes in a PR review instead.
- **Resolves its own comments** once a push fixes them, or once a person declines a medium or low finding (see [Declining a finding](#declining-a-finding)).
- **Keeps one summary comment per PR** alongside the `Review7` check. It shows how many issues the last review fixed or found, links each outstanding finding even when its diff is outdated, and gives the estimated review time and reason for human review. Only new findings get inline comments.

Each reviewed PR gets one label, in order of precedence:

| Label | What to do |
|---|---|
| `review: needs fixes` | Fix or decline outstanding medium, high or critical findings, or address a human change request. |
| `review: needs human` | Get another person's judgment or re-review an expanded change. |
| `review: clear` | Nothing left to fix and no additional review recommended. Low findings can still be open: they are optional. |

Fixes and human review have a **neutral** check conclusion. Only clear is green. Review7 is advisory: it never approves, dismisses an approval, merges or overrides branch protection. It skips drafts and bot PRs unless the `review7` label asks for a review, and always skips forks.

On pushes, Astra sees both the PR changes since the last bot review and the changes since the last active human approval. Fixes within the approved scope need no repeat approval. A broader change, a new risk or an approval that can no longer be compared calls for another look. Approvals, change requests and dismissals update the summary, check and label without running Astra again.

When a PR merges, Review7 removes its labels, including old effort and risk labels. Other labels stay in place. Existing callers need `closed` in their `pull_request` triggers for cleanup.

## Reviewing only on request

With `on-request: true`, opening a PR or pushing to it starts no review. Add the `review7` label to get one, by hand or from a bot such as a GitHub App. A new repo doesn't have the label yet, so create it once with `gh label create review7`. It covers the commits since the last review, or the whole PR on the first request and when nothing new was pushed. A push clears the old review label, because it described an earlier commit.

## Declining a finding

Anyone with write access can decline a finding.

- **Medium and low:** reply that you won't fix it (or that it's intended or out of scope), or resolve the thread. Findings outside the diff have no thread, so decline those in a PR comment.
- **Critical and high:** these stay open until a review finds them fixed. If one is wrong, reply with why; the next review checks your explanation.

Replying or resolving doesn't start a run. Replies are read by the next review, so push or add the `review7` label. Resolved threads also stop counting on the next approval, change request or dismissal.

Only Review7's own findings count. Copilot's and other people's comments don't affect the label, apart from a formal change request.

## Add it to a repo

Only private repos in the upstash org can call it: GitHub doesn't let a public repo use a workflow from a private one.

`.github/workflows/review7.yml`:

```yaml
name: review7

on:
  pull_request:
    types: [opened, ready_for_review, reopened, synchronize, labeled, closed]
  pull_request_review:
    types: [submitted, dismissed]

jobs:
  review7:
    uses: upstash/review7/.github/workflows/review.yml@main
    # The most the review needs; each of its jobs narrows this down.
    permissions:
      contents: write
      pull-requests: write
      issues: read
      checks: write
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
| `on-request` | `false` | Review only when the `review7` label is added (see [Reviewing only on request](#reviewing-only-on-request)). |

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

Run `python3 sync-session.py --sync upstash/review7` on that host for each caller (replace the repo name), initially and then hourly. It accepts only private repos in the upstash org. Use a trusted copy of the script, never code from a PR. The host needs Codex, Python 3 and a `gh` login that can set Actions secrets on the target repo. The script asks Codex to refresh expiring sessions and sends only a non-refreshable session to GitHub. If the device login is revoked, sign in again and repeat the sync.

Only enable this for private repos where everyone who can change Actions workflows is trusted with a temporary session. Never put the host's `auth.json` in GitHub.

## How it stays safe

- Freehand gets the session's access token only. Commands it runs don't inherit token variables and have no GitHub token.
- On a public repo, the reviewer sees comments and reviews only from bots and people with write access.
- Custom installs run before Freehand starts. Only use trusted commands and prefer installs without install scripts.
- The workflow posts findings before the next review of the same PR starts. The review job can comment but cannot push.
- A separate job runs no PR code. It reads the result as data, publishes the check, resolves the bot's own threads and labels the PR.
