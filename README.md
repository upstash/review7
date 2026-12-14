# review7

AI pull request review for Upstash repos, using one GPT-6.3 Astra review through Codex at high reasoning effort.

On each PR it:

- **Reviews the whole PR** when it opens, leaves draft or is reopened, and whenever someone adds the `review7` label (the label comes straight back off).
- **Re-reviews only the new commits** after each push, looking for bugs they bring in. Merges from the base branch don't count; a push with nothing new reuses the previous check.
- **Posts bugs as inline comments**, plus questions it couldn't settle. The reviewer can read library source and run local checks. It is asked not to repeat earlier threads. If GitHub rejects an inline location, the finding goes in a PR review instead.
- **Resolves its own comments** once a push fixes them.
- **Shows the next action** in a GitHub check named `Review7`. The summary lists outstanding findings, estimated human review minutes, why the change does or does not need another person and where to focus.

Each reviewed PR gets one label, in order of precedence:

| Label | What to do |
|---|---|
| `review: needs fixes` | Fix outstanding bugs or address a human change request. |
| `review: needs human` | Answer an open question, get another person's judgment or re-review an expanded change. |
| `review: clear` | No outstanding findings or additional review recommended. |

Fixes and human review have a **neutral** check conclusion. Only clear is green. Review7 is advisory: it never approves, dismisses an approval, merges or overrides branch protection. It skips drafts, bots and forks unless a person explicitly requests a review on a same-repo draft with `review7`.

On pushes, Astra sees both the PR changes since the last bot review and the changes since the last active human approval. Fixes within the approved scope need no repeat approval. A broader change, a new risk or an approval that can no longer be compared calls for another look. Approvals, change requests and dismissals update the current head's check and label without running Astra again. Review7 removes its old effort and risk labels from the PR, not unrelated labels.

## Add it to a repo

Only private repos in the upstash org can call it: GitHub doesn't let a public repo use a workflow from a private one.

`.github/workflows/review7.yml`:

```yaml
name: review7

on:
  pull_request:
    types: [opened, ready_for_review, reopened, synchronize, labeled]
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
| `read-repos` | | Private repos the reviewer may fetch, space-separated (`name` in the same org, or `owner/name`). |
| `install` | from the lockfile | Install command, run after Node and the root lockfile's package manager (if any) are set up. By default bun, pnpm or npm does a frozen install without install scripts; `none` skips it. For other tools (Deno, a lockfile in a subfolder), install them here and add their bin folder to `$GITHUB_PATH`. |
| `node-version` | `22` | Node version for the install and the reviewer's checks. |

Secrets:

- `REVIEW7_CODEX_SESSION`: a time-limited session from a dedicated Codex device login. Reviews use that ChatGPT account’s Codex allowance, not an API key.
- `REVIEW7_READ_TOKEN`: a fine-grained token with read-only Contents access to the `read-repos`.

## Related repositories

Astra can call `read-repo(name)` for any public Upstash repo without a token. For private repos, Review7 checks `read-repos` with `git ls-remote` and lists only accessible names in the prompt. Use `context` to describe their roles. A missing token or an unavailable repo does not stop the review.

The tool runs outside the offline shell. It clones only requested repos, keeps Git history and tags, and returns a read-only local path cached for this run. Only explicitly configured repos use the read token. The shell gets neither that token nor network access.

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
- A separate job runs no PR code. It reads the result as data, publishes the check, resolves the bot's own threads and labels the PR.
