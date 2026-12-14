# review7

Pull request review for Upstash repos. Every review uses Freehand with GPT-6.3 Astra at high reasoning effort on the signed-in ChatGPT plan. There is no API billing path or alternate reviewer.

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

Set up the dedicated runner below before enabling a caller. Only trusted private repositories in the organization can use it.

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
    secrets: # Omit this entire block unless using read-repos.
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
| `install` | from the lockfile | Install command, run after Node and the root lockfile's package manager (if any) are set up. By default bun, pnpm or npm does a frozen install without install scripts; `none` skips it. For other tools (Deno, a lockfile in a subfolder), install them under `$RUNNER_TEMP/tools` and add their bin folder to `$GITHUB_PATH`. Freehand mounts this directory read-only, not every path on the host. |
| `node-version` | `22` | Node version for the install and the reviewer's checks. |

The only optional secret is `REVIEW7_READ_TOKEN`, with read-only Contents access to the related repositories. No model secret is needed. Older caller declarations of `REVIEW7_CODEX_SESSION` and `CLAUDE_CODE_OAUTH_TOKEN` are accepted for validation only. Remove those mappings and retire the old sync job when all callers have migrated.

## Set up the review runner

The Plan and Record jobs use GitHub-hosted runners. Review needs a dedicated self-hosted Linux VM under the plan owner's control, not a shared developer machine. Follow the [ChatGPT plan sign-in requirements](https://developers.openai.com/siwc/token-sharing-open-source/). Use only for authorized reviews under the signed-in account. Do not copy a Codex login into Freehand or upload a login to GitHub.

1. Create a private runner group named `review7-freehand`. Restrict it to trusted private caller repositories and the reusable workflow on the protected main branch. The repository's own caller also uses the protected branch.
2. Prepare a dedicated Ubuntu host with a non-root `runner` service user (`/home/runner`), Git, GitHub CLI, jq, Node, Python 3.12 with venv support, util-linux and Bubblewrap. Enable unprivileged user namespaces for Bubblewrap and provision a writable Actions tool cache under `/opt`. Install the pinned reviewer on the host:

   ```sh
   sudo python3 -m venv /opt/review7
   sudo /opt/review7/bin/python -m pip install --only-binary=:all: freehand-ai==0.1.5 jsonschema==4.25.1
   ```

3. As the runner service user, run `/opt/review7/bin/freehand login chatgpt` on this host and authorize the existing ChatGPT account with plan usage enabled. Freehand manages its own login in `~/.freehand`. Keep it outside the checkout, runner work area and tool cache. If authorization expires, sign in again. Missing login, plan limits or unavailable Astra fail the review; nothing switches to API billing.
4. Register the runner in that group and verify a review before switching callers. Without a matching online runner, review jobs queue. Treat everyone who can change the caller, package installation or runner setup as trusted with the host. Do not attach this runner to general CI.

## How it stays safe

- Freehand runs commands through Bubblewrap on Linux, with no network or GitHub token. The checkout is writable for checks, and PR metadata and related repositories are read-only. Each command gets a fresh temporary directory. The review state and Freehand login stay outside the command environment. The model response must match the review schema before publication.
- Custom installs run outside the sandbox before the reviewer starts. Only use trusted commands and prefer installs without install scripts.
- The workflow posts findings before the next review of the same PR starts. The review job can comment but cannot push.
- A separate job runs no PR code. It reads the result as data, publishes the check, resolves the bot's own threads and labels the PR.

## Test locally

`bun test` checks the workflow logic. To also exercise the pinned Freehand runtime and its shell on Linux, install Bubblewrap and run the following with unprivileged user namespaces available. The integration tests replace the OpenAI transport with synthetic responses. They do not need a login or publish any reviews.

```sh
python3 -m venv /tmp/review7-test
/tmp/review7-test/bin/python -m pip install freehand-ai==0.1.5 jsonschema==4.25.1
REVIEW7_FREEHAND_PYTHON=/tmp/review7-test/bin/python bun test
```
