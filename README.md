# review7

AI pull request review for Upstash repos, using one GPT-6.3 Astra review through [Freehand](https://github.com/microsoft/FreeHand) at high reasoning effort. It runs on GitHub-hosted runners and uses a ChatGPT plan's Codex allowance, not an API key.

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
| `read-repos` | | Repos the reviewer gets read-only copies of, space-separated (`name` in the same org, or `owner/name`). |
| `install` | from the lockfile | Install command, run after Node and the root lockfile's package manager (if any) are set up. By default bun, pnpm or npm does a frozen install without install scripts; `none` skips it. For other tools (Deno, a lockfile in a subfolder), install them under `$RUNNER_TEMP/tools` and add their bin folder to `$GITHUB_PATH`: the reviewer's shell sees only that folder, `/usr`, `/opt` and the setup actions' tool folders. |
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

- Freehand runs each shell command in Bubblewrap without network access, a GitHub token or the session. The checkout is writable for checks; PR metadata and related repos are read-only. Freehand's own state and the session stay outside the sandbox, and only the Codex model route gets the token. The final answer must match the review schema before anything is published.
- Custom installs run outside the sandbox before Freehand starts. Only use trusted commands and prefer installs without install scripts.
- The workflow posts findings before the next review of the same PR starts. The review job can comment but cannot push.
- A separate job runs no PR code. It reads the result as data, publishes the check, resolves the bot's own threads and labels the PR.

## Test locally

`bun test` checks the workflow logic. To also run the pinned Freehand runtime and its Bubblewrap shell (Linux, unprivileged user namespaces), point the tests at a venv with the packages pinned in the workflow's "Install Freehand" step. The model transport is replaced with synthetic responses, so no session or network is needed.

```sh
python3 -m venv /tmp/review7-test
/tmp/review7-test/bin/python -m pip install --only-binary=:all: --no-deps <the pinned list from review.yml>
REVIEW7_FREEHAND_PYTHON=/tmp/review7-test/bin/python bun test
```
