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

If the root `package.json` declares npm in `packageManager` or `devEngines.packageManager`, commit a root `package-lock.json`. The Codex action enables npm caching even with `install: none`.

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
      REVIEW7_OPENAI_API_KEY: ${{ secrets.REVIEW7_OPENAI_API_KEY }}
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

- `REVIEW7_OPENAI_API_KEY`: an OpenAI API key with access to `gpt-6.3-astra` in the calling repo. Reviews use that API project, not a ChatGPT subscription.
- `REVIEW7_READ_TOKEN`: a fine-grained token with read-only Contents access to the `read-repos`.

## How it stays safe

- Codex runs in a workspace sandbox without network access or a GitHub token. The Codex action drops sudo and proxies model requests so the shell does not receive the API key.
- Custom installs run outside the sandbox before Codex starts. Only use trusted commands and prefer installs without install scripts.
- The workflow posts findings before the next review of the same PR starts. The review job can comment but cannot push.
- A separate job runs no PR code. It reads the ratings as data, marks reviewed commits, resolves the bot's own threads and labels the PR.
