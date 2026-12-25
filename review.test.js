// Exercise the actual github-script steps offline. Run with `bun test`.
import { expect, test } from 'bun:test'

const workflow = Bun.YAML.parse(await Bun.file('.github/workflows/review.yml').text())
const AsyncFunction = (async () => {}).constructor
const script = step => new AsyncFunction('github', 'context', 'process', 'core', step.with.script)
const publish = script(workflow.jobs.review.steps.find(s => s.id === 'publish'))
const record = script(workflow.jobs.finish.steps[0])

function fixture() {
  const context = { repo: { owner: 'demo', repo: 'app' }, issue: { number: 7 } }
  const labels = new Set(['other', 'effort: 4', 'risk: high', 'review: light'])
  const equivalents = {}
  const reviews = [], checks = [], resolved = [], comments = [], fallbacks = [], bulk = [], summaries = []
  const edits = [], resolvers = {}, authors = {}
  const url = 'https://github.com/demo/app/pull/7'
  const pr = { head: { sha: 'a' }, state: 'open' }
  const pushes = []
  const github = {
    rest: {
      pulls: {
        get: () => ({ data: pr }),
        listReviews: () => [...reviews, ...fallbacks],
        createReviewComment(f) {
          if (f.line === 404) throw { status: 422 }
          return { data: { id: 4910314547 + comments.push(f) } }
        },
        createReview(f) {
          if (!f.comments) {
            const id = 2 + fallbacks.length
            fallbacks.push({ ...f, id, user: { type: 'Bot', login: 'github-actions[bot]' }, html_url: `${url}#pullrequestreview-${id}` })
            return { data: { id } }
          }
          expect(f.body).toBeUndefined()
          if (f.comments.some(c => c.line === 404)) throw { status: 422 }
          const posted = f.comments.map(c => ({ ...c, id: 4910314547 + comments.push(c) }))
          bulk.push(posted)
          return { data: { id: 100 + bulk.length } }
        },
        updateReview: ({ review_id, body }) => { fallbacks.find(f => f.id === review_id).body = body },
        listCommentsForReview: ({ review_id }) => [...bulk[review_id - 101]].reverse(),
      },
      issues: {
        listComments: () => summaries,
        createComment({ issue_number, body }) {
          expect(issue_number).toBe(7)
          summaries.push({ id: 901 + summaries.length, body, user: { login: 'github-actions[bot]' } })
        },
        updateComment({ comment_id, body }) {
          edits.push(comment_id)
          summaries.find(c => c.id === comment_id).body = body
        },
        listLabelsOnIssue: () => [...labels].map(name => ({ name })),
        getLabel() {},
        removeLabel: ({ name }) => labels.delete(name),
        addLabels: req => req.labels.forEach(name => labels.add(name)),
      },
      checks: {
        listForRef: ({ ref }) => ({ data: { check_runs: checks.filter(c => c.head_sha === ref) } }),
        get: ({ check_run_id }) => ({ data: checks[check_run_id - 1] }),
        create: c => checks.push({ ...c, app: { slug: 'github-actions' }, id: checks.length + 1 }),
        update: c => Object.assign(checks[c.check_run_id - 1], c),
      },
    },
    paginate: (fn, args) => fn(args),
    graphql(query, { id }) {
      if (query.includes('HEAD_REF_FORCE_PUSHED_EVENT')) return { repository: { pullRequest: { timelineItems: { nodes: pushes.slice(-1) } } } }
      if (id) {
        const known = resolved.includes(id)
        expect(query.includes('unresolveReviewThread')).toBe(known)
        resolvers[id.slice(6)] = 'github-actions[bot]'
        return known || resolved.push(id)
      }
      const nodes = Array.from({ length: Math.max(2, comments.length) }, (_, i) => {
        const fullDatabaseId = String(4910314548 + i)
        const first = { fullDatabaseId, author: { login: authors[i] || (i === 1 && !comments[i] ? 'alice' : 'github-actions') },
          body: comments[i]?.body || '_🟡 Medium_\n\n**Prior issue**', url: `${url}#discussion_r${fullDatabaseId}` }
        return { id: `thread${i}`, isResolved: resolved.includes(`thread${i}`),
          resolvedBy: { login: resolvers[i] || 'github-actions' }, comments: { nodes: [first] } }
      })
      return { repository: { pullRequest: { reviewThreads: { nodes, pageInfo: {} } } } }
    },
  }
  const core = { summary: { addRaw: () => ({ write() {} }) } }
  async function run(input, head = pr.head.sha, approved = '', declinable) {
    const env = { ...workflow.env, HEAD: head, APPROVED: approved, REWRITE: pushes.at(-1)?.id ?? '', PRIOR: JSON.stringify([4910314548, 2, 3, ...comments.map((_, i) => 4910314548 + i)]), EQUIVALENTS: JSON.stringify(equivalents) }
    env.DECLINABLE = declinable ? JSON.stringify(declinable) : env.PRIOR
    if (input?.check) env.OUT = JSON.stringify(input)
    else if (input) {
      env.OUT = JSON.stringify({ findings: [], open_bugs: [], declined: [], needs_human: false,
        minutes: 8, reason: 'Reason.', fixed: [], ...input })
      env.OUT = JSON.stringify(await publish(github, context, { env }))
    }
    await record(github, context, { env }, core)
    return checks.at(-1)
  }
  return { github, context, labels, edits, reviews, checks, resolved, comments, pr, pushes, run, equivalents, fallbacks, bulk, summaries, resolvers, authors }
}

const approval = { user: { type: 'User', id: 2 }, state: 'APPROVED', commit_id: 'a' }

test('current human approval updates the same check, but bot approvals do not', async () => {
  const { run, reviews, labels, checks } = fixture()
  await run({ needs_human: true })
  expect([...labels]).toEqual(['other', 'review: needs human'])
  reviews.push({ ...approval, user: { type: 'Bot', id: 3 } })
  expect((await run()).conclusion).toBe('neutral')
  reviews.push(approval)
  expect((await run()).output.title).toBe('Human review complete')
  expect([...labels]).toEqual(['other', 'review: clear'])
  expect(checks).toHaveLength(1)
  reviews[1] = { ...approval, state: 'DISMISSED' }
  expect((await run()).output.title).toBe('Human review required')
})

test('bugs override human judgment and approval', async () => {
  const { run, reviews, labels, comments } = fixture()
  reviews.push(approval)
  const check = await run({ findings: [{ severity: 'high', path: 'a.js', line: 9, body: 'Broken' }],
    open_bugs: [2, 2, 999], needs_human: true })
  expect(comments[0].line).toBe(9)
  expect(check.output.summary).toContain('2 issues to fix')
  expect(check.output.summary).toContain('8 min')
  expect(check.output.summary).not.toContain('Focus')
  expect((await run()).conclusion).toBe('neutral')
  expect([...labels]).toEqual(['other', 'review: needs fixes'])
  expect((await run({})).conclusion).toBe('neutral')
  expect((await run({ fixed: [4910314548] })).conclusion).toBe('success')
})

test('post-approval fixes keep approval, expanded scope needs a new review', async () => {
  const { run, reviews, labels, resolved, pr } = fixture()
  reviews.push(approval)
  pr.head.sha = 'b'
  expect((await run({ fixed: [4910314548, 4910314549] }, 'b', 'a')).output.title).toBe('Previous approval still stands')
  expect(resolved).toEqual(['thread0'])
  expect((await run({ needs_human: true }, 'b', 'a')).output.title).toBe('Re-review required')
  reviews.push({ ...approval, state: 'CHANGES_REQUESTED' })
  await run()
  expect([...labels]).toEqual(['other', 'review: needs fixes'])
  reviews.push({ ...approval, commit_id: 'b' })
  await run()
  expect([...labels]).toEqual(['other', 'review: clear'])
})

test('clean pushes carry complete summary; stale events and missing reviews do nothing', async () => {
  const { run, checks, reviews, pr, equivalents } = fixture()
  equivalents.b = 'a'
  await run()
  await run({}, 'obsolete')
  expect(checks).toHaveLength(0)
  checks.push({ external_id: 'review7:8:{}', app: { slug: 'github-actions' }, head_sha: 'a' })
  const prior = await run({ needs_human: true })
  reviews.push(approval)
  pr.head.sha = 'b'
  const carried = await run({ check: prior.id })
  expect(carried.output.summary).toEqual(prior.output.summary)
  expect(carried.conclusion).toBe('success')
  expect(checks).toHaveLength(3)
})

test('approval on an intermediate clean merge covers the next clean merge', async () => {
  const { run, pr, reviews, checks, equivalents } = fixture()
  Object.assign(equivalents, { b: 'a', c: 'b' })
  await run({ needs_human: true })
  const a = checks.at(-1)
  pr.head.sha = 'b'
  const b = await run({ check: a.id })
  reviews.push({ ...approval, commit_id: 'b' })
  await run()
  pr.head.sha = 'c'
  const c = await run({ check: b.id })
  expect(c.conclusion).toBe('success')
})

test('dismissing an approval does not resurrect a superseded change request', async () => {
  const { run, reviews } = fixture()
  reviews.push({ ...approval, state: 'CHANGES_REQUESTED' }, { ...approval, state: 'DISMISSED' })
  expect((await run({ needs_human: true })).output.title).toBe('Human review required')
})

test('late approvals on equivalent revisions survive another reviewer dismissal', async () => {
  const { run, pr, reviews, equivalents } = fixture()
  Object.assign(equivalents, { b: 'a', c: 'b' })
  const a = await run({ needs_human: true })
  pr.head.sha = 'b'
  const b = await run({ check: a.id })
  expect(b.conclusion).toBe('neutral')
  reviews.push(approval)
  expect((await run()).conclusion).toBe('success')
  reviews.push({ ...approval, user: { type: 'User', id: 3 }, commit_id: 'b' })
  pr.head.sha = 'c'
  const c = await run({ check: b.id })
  reviews[1].state = 'DISMISSED'
  expect((await run()).conclusion).toBe('success')
  expect((await run({ check: c.id })).conclusion).toBe('success')
  reviews[0] = { ...approval, state: 'DISMISSED' }
  expect((await run()).conclusion).toBe('neutral')
})

test('the summary reflects human change requests and their resolution', async () => {
  const { run, reviews } = fixture()
  await run({})
  reviews.push({ ...approval, state: 'CHANGES_REQUESTED' })
  expect((await run()).output.summary).toContain('Changes requested')
  reviews.push(approval)
  const { output } = await run()
  expect(output.summary).toContain('No outstanding issues')
  expect(output.summary).not.toContain('Changes requested')
})


test('equivalence does not depend on a check existing for every intermediate push', async () => {
  const { run, pr, reviews, equivalents } = fixture()
  const a = await run({ needs_human: true })
  Object.assign(equivalents, { b: 'a', c: 'b' })
  reviews.push({ ...approval, commit_id: 'b' })
  pr.head.sha = 'c'
  expect((await run({ check: a.id })).conclusion).toBe('success')
})

test('an equivalent approval still covers a subsequent in-scope fix', async () => {
  const { run, pr, reviews, equivalents } = fixture()
  equivalents.b = 'a'
  reviews.push(approval, { ...approval, state: 'DISMISSED', user: { type: 'User', id: 3 }, commit_id: 'b' })
  pr.head.sha = 'c'
  expect((await run({}, 'c', 'b')).conclusion).toBe('success')
  expect((await run({ needs_human: true }, 'c', 'b')).conclusion).toBe('neutral')
})

test('Git recognizes clean base merges, not manual merge edits or new feature branches', async () => {
  const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { execFileSync } = await import('node:child_process')
  const cwd = mkdtempSync(`${tmpdir()}/review7-`)
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com',
    '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' }).trim()
  const commit = name => {
    writeFileSync(`${cwd}/${name}`, name)
    git('add', name)
    git('commit', '-qm', name)
    return git('rev-parse', 'HEAD')
  }
  try {
    git('init', '-q', '-b', 'base')
    commit('initial')
    git('switch', '-qc', 'pr')
    const a = commit('change')
    git('switch', '-q', 'base')
    const base = commit('upstream')
    git('switch', '-q', 'pr')
    git('merge', '--no-edit', base)
    const clean = git('rev-parse', 'HEAD')
    git('switch', '-q', 'base')
    const updated = commit('upstream2')
    git('switch', '-q', 'pr')
    git('merge', '--no-commit', updated)
    commit('extra')
    git('switch', '-qc', 'side')
    commit('feature')
    git('switch', '-q', 'pr')
    git('merge', '--no-ff', '--no-edit', 'side')
    const env = { PATH: process.env.PATH, GITHUB_EVENT_NAME: 'pull_request_review', GITHUB_WORKSPACE: cwd,
      RUNNER_TEMP: cwd, GITHUB_OUTPUT: `${cwd}/out`, HEAD: git('rev-parse', 'HEAD'), BASE: updated }
    execFileSync('bash', ['-ec', workflow.jobs.review.steps.find(s => s.id === 'scope').run], { env, cwd })
    expect(readFileSync(env.GITHUB_OUTPUT, 'utf8')).toBe(`equivalents=${JSON.stringify({ [clean]: a })}\nskip=true\n`)

    // Roll back to a revision with a pre-existing check. Never reuse its stale, now-resolved findings.
    const stub = `gh() {
      case "$*" in
        *reviews?*) echo '[[{"id":5,"user":{"id":9,"login":"mallory","type":"User"},"state":"APPROVED","commit_id":"${a}","body":"outsider review"}]]' ;;
        *issues/*/comments*) echo '[[{"user":{"login":"github-actions[bot]","type":"Bot"},"body":"<!-- review7:summary -->old report"},{"user":{"login":"alice","type":"User"},"body":"keep this"},{"user":{"login":"mallory","type":"User"},"body":"outsider comment"}]]' ;;
        *collaborators/alice/*) echo write ;;
        *collaborators/*) echo read ;;
        *HEAD_REF_FORCE_PUSHED_EVENT*) : ;;
        *graphql*) echo '{"id":1,"resolved":false,"comments":[{"user":"mallory","type":"User","body":"outsider thread"}]}
          {"id":2,"resolved":false,"comments":[{"user":"alice","type":"User","body":"team thread"},{"user":"mallory","type":"User","body":"outsider reply"}]}
          {"id":3,"resolved":false,"comments":[{"user":"mallory","type":"User","body":"outsider root"},{"user":"alice","type":"User","body":"team reply"}]}
          {"id":4,"resolved":false,"comments":[{"user":null,"type":null,"body":"deleted account"}]}' ;;
        *check-runs*) echo 42 ;;
        *commits*) echo "$HEAD" ;;
        *) : ;;
      esac
    }`
    const rollback = { ...env, GITHUB_EVENT_NAME: 'pull_request', GITHUB_OUTPUT: `${cwd}/rollback`,
      GITHUB_REPOSITORY: 'demo/app', ...workflow.env, PRIVATE: 'false', PR: '7', FULL: 'false', HEAD: a, BEFORE: env.HEAD }
    execFileSync('bash', ['-ec', `${stub}\n${workflow.jobs.review.steps.find(s => s.id === 'scope').run}`], { env: rollback, cwd })
    const discussion = readFileSync(`${cwd}/pr/pr.md`, 'utf8')
    expect(discussion).toContain('keep this')
    expect(discussion).not.toContain('old report')
    // On a public repo, outsiders can't reach the reviewer or approve.
    const threads = readFileSync(`${cwd}/pr/review-threads.jsonl`, 'utf8')
    expect(discussion + threads).not.toContain('outsider')
    expect(threads).not.toContain('deleted account')
    expect(threads).toContain('team thread')
    expect(threads).toContain('{"id":null,"resolved":false,"comments":[{"user":"alice","body":"team reply"}]}')
    const output = readFileSync(rollback.GITHUB_OUTPUT, 'utf8')
    expect(output).toContain('approved=\nprior=[]\n')
    expect(output).not.toContain('skip=true')
    expect(output).not.toContain('focus=')
    expect(output).not.toContain('carry=')
    // On a private repo, everyone who can comment is trusted.
    execFileSync('bash', ['-ec', `${stub}\n${workflow.jobs.review.steps.find(s => s.id === 'scope').run}`],
      { env: { ...rollback, PRIVATE: 'true', GITHUB_OUTPUT: `${cwd}/private` }, cwd })
    expect(readFileSync(`${cwd}/pr/pr.md`, 'utf8')).toContain('outsider comment')
    expect(readFileSync(`${cwd}/private`, 'utf8')).toContain(`approved=${a}\nprior=[]\n`)
    expect(readFileSync(`${cwd}/pr/review-threads.jsonl`, 'utf8')).toContain('deleted account')

    // The rollback's own run can be skipped if a clean base merge reaches the branch immediately.
    const burst = `gh() {
      case "$*" in
        *reviews?*) echo '[[]]' ;;
        *HEAD_REF_FORCE_PUSHED_EVENT*) echo rewrite2 ;;
        *graphql*) echo '{"id":4910314548,"resolved":true,"comments":[{"user":"github-actions","type":"Bot","body":"bug"}]}' ;;
        *issues/*/comments*) echo '[[]]' ;;
        *check-runs/42*) echo 'review7:7:{"bugs":[4910314548],"questions":[],"rewrite":"rewrite1"}' ;;
        *"commits/$BEFORE/check-runs"*) echo 42 ;;
        *) : ;;
      esac
    }`
    const followup = { ...rollback, HEAD: clean, BEFORE: a, GITHUB_OUTPUT: `${cwd}/burst` }
    execFileSync('bash', ['-ec', `${burst}\n${workflow.jobs.review.steps.find(s => s.id === 'scope').run}`], { env: followup, cwd })
    const next = readFileSync(followup.GITHUB_OUTPUT, 'utf8')
    expect(next).not.toContain('carry=')
    expect(next).not.toContain('focus=')
    expect(next).not.toContain('skip=true')
    // Manual resolution without a history rewrite preserves both reuse and incremental reviews.
    const manual = burst.replace('rewrite2', 'rewrite1').replace('"bugs":[4910314548],"questions":[]', '"bugs":[],"questions":[4910314548]')
    const control = { ...followup, GITHUB_OUTPUT: `${cwd}/control` }
    execFileSync('bash', ['-ec', `${manual}\n${workflow.jobs.review.steps.find(s => s.id === 'scope').run}`], { env: control, cwd })
    expect(readFileSync(control.GITHUB_OUTPUT, 'utf8')).toContain('carry={"check":42}')
    const changed = { ...control, HEAD: env.HEAD, GITHUB_OUTPUT: `${cwd}/changed` }
    execFileSync('bash', ['-ec', `${manual}\n${workflow.jobs.review.steps.find(s => s.id === 'scope').run}`], { env: changed, cwd })
    expect(readFileSync(changed.GITHUB_OUTPUT, 'utf8')).toContain(`focus=This is a re-review after new commits. The last review covered commit ${a}`)
    // Asking again with the label in on-request mode reviews the whole PR when nothing is new.
    const again = { ...control, ACTION: 'labeled', BEFORE: '', GITHUB_OUTPUT: `${cwd}/again` }
    execFileSync('bash', ['-ec', `${manual.replace('$BEFORE', a)}\n${workflow.jobs.review.steps.find(s => s.id === 'scope').run}`], { env: again, cwd })
    expect(readFileSync(again.GITHUB_OUTPUT, 'utf8')).toContain('prior=')
    expect(readFileSync(again.GITHUB_OUTPUT, 'utf8')).not.toMatch(/skip=true|carry=|focus=/)
    const fixes = { ...again, HEAD: env.HEAD, GITHUB_OUTPUT: `${cwd}/fixes` }
    execFileSync('bash', ['-ec', `${manual.replace('$BEFORE', a)}\n${workflow.jobs.review.steps.find(s => s.id === 'scope').run}`], { env: fixes, cwd })
    expect(readFileSync(fixes.GITHUB_OUTPUT, 'utf8')).toContain(`The last review covered commit ${a}`)
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})


test('resolved findings are reconciled on same-head approval and reopened threads count again', async () => {
  const { run, reviews, resolved } = fixture()
  expect((await run({ open_bugs: [4910314548] })).output.title).toBe('Fixes needed')
  resolved.push('thread0')
  reviews.push(approval)
  const approved = await run()
  expect(approved.output.summary).toContain('No outstanding issues')
  expect(approved.conclusion).toBe('success')
  resolved.pop()
  expect((await run()).output.title).toBe('Fixes needed')
  resolved.push('thread0')
  expect((await run()).conclusion).toBe('success')
})


test('a late approval on an unassessed older revision asks for re-review', async () => {
  const { run, pr, reviews, labels } = fixture()
  pr.head.sha = 'b'
  expect((await run({})).conclusion).toBe('success')
  reviews.push(approval)
  expect((await run()).output.title).toBe('Re-review required')
  expect([...labels]).toEqual(['other', 'review: needs human'])
  expect((await run({}, 'b', 'a')).conclusion).toBe('success')
})

test('findings outside the diff have independent IDs on the next review', async () => {
  const { run, fallbacks } = fixture()
  const findings = ['a', 'b'].map(body => ({ severity: 'medium', path: 'a.js', line: 404, body }))
  const check = await run({ findings })
  expect(fallbacks).toHaveLength(2)
  const state = JSON.parse(check.external_id.slice('review7:7:'.length))
  const next = await run({ open_bugs: state.bugs })
  expect(next.output.summary).toContain('2 issues to fix')
})

test('findings go out as one review, with each comment tracked by its own ID', async () => {
  const { run, bulk, fallbacks, checks } = fixture()
  const findings = [['a.js', 3], ['b.js', 5], ['a.js', 9]].map(([path, line]) =>
    ({ severity: 'medium', path, line, body: `at ${line}` }))
  await run({ findings })
  expect(bulk).toHaveLength(1)
  expect(fallbacks).toHaveLength(0)
  const state = JSON.parse(checks.at(-1).external_id.replace('review7:7:', ''))
  const id = line => bulk[0].find(c => c.line === line).id
  expect(state.bugs).toEqual([id(3), id(5), id(9)])
  expect(state).not.toHaveProperty('questions')
})

test('one finding outside the diff posts the rest inline, one by one', async () => {
  const { run, bulk, comments, fallbacks } = fixture()
  const findings = [3, 404].map(line => ({ severity: 'low', path: 'a.js', line, body: String(line) }))
  await run({ findings })
  expect(bulk).toHaveLength(0)
  expect(comments.map(c => c.line)).toEqual([3])
  expect(fallbacks).toHaveLength(1)
})

test('comments open with a colored severity, then title, details and fix', async () => {
  const { run, bulk } = fixture()
  await run({ findings: [
    { severity: 'medium', path: 'a.js', line: 3, title: 'Rows vanish', body: 'Filter a frozen view.\n', fix: 'Keep them.' },
    { severity: 'low', path: 'a.js', line: 9, title: 'Off by one', body: 'Skips the last row.', fix: '' }] })
  expect(bulk[0].map(c => c.body)).toEqual([
    '_🟡 Medium_\n\n**Rows vanish**\n\nFilter a frozen view.\n\n**Fix:** Keep them.',
    '_🔵 Low_\n\n**Off by one**\n\nSkips the last row.'])
})

test('a multi-line fix starts its own paragraph and a blank title is dropped', async () => {
  const { run, bulk } = fixture()
  await run({ findings: [{ severity: 'high', path: 'a.js', line: 3, title: '  ', body: 'Breaks.', fix: '- a\n- b' }] })
  expect(bulk[0][0].body).toBe('_🟠 High_\n\nBreaks.\n\n**Fix:**\n\n- a\n- b')
})

test('a later push edits one comment with fixed, new and still-open findings', async () => {
  const { run, pr, summaries, bulk, edits, resolved } = fixture()
  const finding = (title, line) => ({ severity: 'medium', path: 'a.js', line, title, body: 'Details.' })
  await run({ findings: [finding('First issue', 3), finding('Moved file', 6)] })
  expect(summaries[0].body).toContain('0 fixed · 2 new · 2 remaining')
  pr.head.sha = 'b'
  await run({ findings: [finding('New issue', 9)], fixed: [4910314548, 999], open_bugs: [4910314549], needs_human: true })
  expect(summaries).toHaveLength(1)
  expect(edits).toEqual([901])
  expect(resolved).toEqual(['thread0'])
  expect(bulk.map(b => b.length)).toEqual([2, 1])
  const { body } = summaries[0]
  expect(body).toStartWith(workflow.env.SUMMARY)
  expect(body).toContain('1 fixed · 1 new · 2 remaining')
  expect(body).not.toContain('First issue')
  expect(body).toContain('🟡 [Moved file](https://github.com/demo/app/pull/7#discussion_r4910314549)')
  expect(body).toContain('[New issue](https://github.com/demo/app/pull/7#discussion_r4910314550)')
  expect(body).toContain('Human review recommended')
  expect(body).toContain('8 min')
  expect(body).toContain('Reason.')
  pr.head.sha = 'c'
  await run({ fixed: [4910314549, 4910314550] })
  expect(summaries[0].body).toContain('2 fixed · 0 new · 0 remaining')
  expect(summaries[0].body).not.toContain('discussion_r')
  expect(bulk).toHaveLength(2)
})

test('clean reviews skip duplicate writes and never edit a marker copied by another user', async () => {
  const { run, summaries, edits, fallbacks, bulk, reviews } = fixture()
  const copied = `${workflow.env.SUMMARY}\nExample`
  summaries.push({ id: 123, user: { login: 'alice' }, body: copied })
  await run({ needs_human: true })
  await run({ needs_human: true })
  expect(edits).toEqual([])
  expect(bulk).toHaveLength(0)
  expect(fallbacks).toHaveLength(0)
  expect(summaries[1].body).toContain('Human review required')
  reviews.push(approval)
  await run()
  expect(edits).toEqual([902])
  expect(summaries[0].body).toBe(copied)
  expect(summaries[1].body).toContain('Human review complete')
  expect(summaries[1].body).not.toContain('Reason.')
  expect(summaries).toHaveLength(2)
})

test('the same summary links fallback reviews and inline threads across a clean merge', async () => {
  const { run, fallbacks, summaries, pr } = fixture()
  const first = await run({ findings: [404, 3].map(line => ({ severity: 'low', path: 'a.js', line, title: `Issue ${line}`, body: 'B' })) })
  expect(fallbacks).toHaveLength(1)
  pr.head.sha = 'b'
  await run({ check: first.id })
  expect(summaries).toHaveLength(1)
  expect(summaries[0].body).toContain('0 fixed · 2 new · 2 remaining')
  expect(summaries[0].body).toContain('[Issue 404](https://github.com/demo/app/pull/7#pullrequestreview-2)')
  expect(summaries[0].body).toContain('[Issue 3](https://github.com/demo/app/pull/7#discussion_r4910314548)')
})

test('human decisions refresh thread links and change requests without a review', async () => {
  const { run, summaries, resolved, reviews } = fixture()
  await run({ open_bugs: [4910314548] })
  expect(summaries[0].body).toContain('discussion_r4910314548')
  resolved.push('thread0')
  reviews.push({ ...approval, user: { type: 'User', id: 2, login: 'alice' }, state: 'CHANGES_REQUESTED', html_url: 'https://example.com/review' })
  await run()
  expect(summaries[0].body).not.toContain('discussion_r')
  expect(summaries[0].body).toContain('[Changes requested by alice](https://example.com/review)')
  resolved.pop()
  reviews.push(approval)
  await run()
  expect(summaries[0].body).toContain('discussion_r4910314548')
  expect(summaries[0].body).not.toContain('Changes requested')
})

test('an approval after a rollback leaves the check to the next review', async () => {
  const { run, reviews, resolved, pushes, labels } = fixture()
  await run({ open_bugs: [4910314548] })
  // Another commit fixed the finding, then a force-push went back to this one.
  resolved.push('thread0')
  pushes.push({ id: 'rewrite1' })
  reviews.push(approval)
  expect((await run()).conclusion).toBe('neutral')
  expect([...labels]).toContain('review: needs fixes')
  expect((await run({})).conclusion).toBe('success')
  reviews.push({ ...approval, state: 'CHANGES_REQUESTED' })
  expect((await run()).output.title).toBe('Changes requested')
})

test('closed PRs and superseded heads never overwrite the current summary', async () => {
  const { run, summaries, pr, edits } = fixture()
  await run({})
  await run({ needs_human: true }, 'old')
  pr.state = 'closed'
  await run({ needs_human: true })
  expect(summaries).toHaveLength(1)
  expect(edits).toHaveLength(0)
})

test('questions tracked by an older review count as issues to fix', async () => {
  const { run, checks } = fixture()
  checks.push({ head_sha: 'a', id: 1, app: { slug: 'github-actions' }, output: { summary: 'old\n**Estimated review:** 5 min' },
    external_id: 'review7:7:' + JSON.stringify({ bugs: [], questions: [4910314548], human: false, approved: '' }) })
  const check = await run()
  expect(check.output.title).toBe('Fixes needed')
  expect(JSON.parse(check.external_id.slice('review7:7:'.length))).toEqual({ bugs: [4910314548], human: false, approved: '' })
})

const finding = (severity, line = 3) => ({ severity, path: 'a.js', line, title: `${severity} ${line}`, body: 'Details.' })
const first = 4910314548

test('low findings are listed as optional and never ask for fixes', async () => {
  const { run, labels, summaries } = fixture()
  const check = await run({ findings: [finding('low'), finding('low', 404)] })
  expect(check.conclusion).toBe('success')
  expect(check.output.title).toBe('Routine change')
  expect(check.output.summary).toContain('**Findings:** 2 optional low findings')
  expect([...labels]).toEqual(['other', 'review: clear'])
  expect(summaries[0].body).toContain('2 remaining (2 optional)')
  expect(summaries[0].body).toContain('🔵 [low 3]')
  const mixed = await run({ findings: [finding('medium', 9)], open_bugs: [first] })
  expect(mixed.output.summary).toContain('1 issue to fix, 1 optional low finding')
  expect([...labels]).toEqual(['other', 'review: needs fixes'])
})

test('low findings still leave a human review request in place', async () => {
  const { run } = fixture()
  expect((await run({ findings: [finding('low')], needs_human: true })).output.title).toBe('Human review required')
})

test('declined medium and low findings close, critical and high stay open', async () => {
  const { run, pr, resolved, summaries, labels } = fixture()
  await run({ findings: ['medium', 'low', 'high', 'critical'].map((s, i) => finding(s, i + 1)) })
  pr.head.sha = 'b'
  const ids = [0, 1, 2, 3].map(i => first + i)
  const check = await run({ declined: ids })
  expect(resolved).toEqual(['thread0', 'thread1'])
  expect(check.output.summary).toContain('**Findings:** 2 issues to fix  \n')
  expect(summaries[0].body).toContain('0 fixed · 0 new · 2 declined · 2 remaining')
  expect([...labels]).toEqual(['other', 'review: needs fixes'])
  // Leaving a serious finding out doesn't close it, only a confirmed fix does.
  expect((await run({})).output.summary).toContain('2 issues to fix')
  await run({ fixed: [ids[2], ids[3]] })
  expect([...labels]).toEqual(['other', 'review: clear'])
})

test('a declined finding outside the diff closes too, unknown or repeated IDs do not count', async () => {
  const { run, summaries } = fixture()
  await run({ findings: [finding('medium', 404)] })
  const check = await run({ declined: [2, 2, 999] })
  expect(check.conclusion).toBe('success')
  expect(summaries[0].body).toContain('1 declined · 0 remaining')
})

test('reopening a declined finding makes it count again', async () => {
  const { run, resolved } = fixture()
  await run({ findings: [finding('medium')] })
  expect((await run({ declined: [first] })).conclusion).toBe('success')
  expect((await run()).conclusion).toBe('success')
  resolved.pop()
  expect((await run()).output.title).toBe('Fixes needed')
})

test('a decline without a reply from someone allowed to stays open', async () => {
  const { run, resolved } = fixture()
  await run({ findings: [finding('medium', 1), finding('medium', 2)] })
  const check = await run({ declined: [first, first + 1] }, 'a', '', [first])
  expect(resolved).toEqual(['thread0'])
  expect(check.output.summary).toContain('1 issue to fix')
})

test('quoting the closed marker in a finding does not close it', async () => {
  const { run } = fixture()
  const check = await run({ findings: [{ ...finding('high', 404), body: 'Details.', fix: 'Drop <!-- review7:closed -->' }] })
  expect(check.output.title).toBe('Fixes needed')
})

test('a fixed finding outside the diff stays closed', async () => {
  const { run, fallbacks, summaries } = fixture()
  await run({ findings: [finding('high', 404)] })
  expect((await run({})).conclusion).toBe('neutral')
  expect((await run({ fixed: [2] })).conclusion).toBe('success')
  expect(summaries[0].body).toContain('1 fixed · 0 new · 0 remaining')
  expect(fallbacks[0].body).toContain(workflow.env.CLOSED)
  expect((await run({})).conclusion).toBe('success')
})

test('a person resolving a thread closes medium findings but not high ones', async () => {
  const { run, resolved, resolvers, summaries } = fixture()
  await run({ findings: [finding('medium'), finding('high', 9)] })
  resolved.push('thread0', 'thread1')
  Object.assign(resolvers, { 0: 'alice', 1: 'alice' })
  const check = await run()
  expect(check.output.summary).toContain('**Findings:** 1 issue to fix')
  // Once a review confirms the fix, Review7 takes over the resolution.
  const fixed = await run({ fixed: [first + 1] })
  expect(fixed.conclusion).toBe('success')
  expect(summaries[0].body).toContain('1 fixed')
  expect(resolvers[1]).toBe('github-actions[bot]')
  expect((await run({})).conclusion).toBe('success')
})

test("other reviewers' threads carried by an older check stop counting", async () => {
  const { run, checks, authors, summaries } = fixture()
  authors[0] = 'copilot-pull-request-reviewer'
  checks.push({ head_sha: 'a', id: 1, app: { slug: 'github-actions' }, output: { summary: 'old\n**Estimated review:** 5 min' },
    external_id: 'review7:7:' + JSON.stringify({ bugs: [first], human: false, approved: '' }) })
  expect((await run()).conclusion).toBe('success')
  expect(summaries[0].body).toContain('0 remaining')
})

test('the snapshot counts only open Review7 findings', async () => {
  const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { execFileSync } = await import('node:child_process')
  const cwd = mkdtempSync(`${tmpdir()}/review7-`)
  try {
    const step = workflow.jobs.review.steps.find(s => s.id === 'scope').run
    const part = (from, to) => step.slice(step.indexOf(from), step.indexOf(to))
    const block = part('# People who can push', '# A dismissal supersedes') + '\n' +
      part('# Count previous findings', 'gh api "repos/$GITHUB_REPOSITORY/compare')
    const thread = (id, login, body, isResolved, resolver, ...replies) => ({ isResolved, resolvedBy: resolver && { login: resolver },
      path: 'a.js', line: 1, comments: { nodes: [{ fullDatabaseId: String(id), author: { login, __typename: 'Bot' }, body },
        ...replies.map(login => ({ author: { login, __typename: 'User' }, body: 'Intended.' }))] } })
    const nodes = [
      thread(1, 'github-actions', '_🟡 Medium_\n\n**A**', false, undefined, 'reader', 'admin'),
      thread(2, 'copilot-pull-request-reviewer', 'High contrast breaks', false),
      thread(3, 'github-actions', '_🔴 Critical_\n\n**B**', true, 'alice'),
      thread(4, 'github-actions', '_🟠 High_\n\n**C**', true, 'github-actions[bot]'),
      thread(5, 'github-actions', '_🟡 Medium_\n\n**D**', true, 'alice'),
      thread(6, 'github-actions', '**high** · older format', true, 'alice'),
      thread(7, 'github-actions', '_🐛 Bug_ | _🔵 Low_\n\n**E**', false, undefined, 'reader'),
      thread(8, 'github-actions', '**Low:** older format', false, undefined, 'writer'),
      thread(9, 'github-actions', '**Medium** from another workflow', false),
      thread(10, 'github-actions', '_🟠 High_\n\n**F**', true, 'github-actions-fan'),
    ]
    writeFileSync(`${cwd}/threads.json`, JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes } } } } }))
    const reviews = JSON.stringify([
      { id: 20, user: { login: 'github-actions[bot]' }, body: '`a.js:4`\n\n_🟡 Medium_' },
      { id: 21, user: { login: 'copilot-pull-request-reviewer[bot]' }, body: 'Overview' },
      { id: 23, user: { login: 'github-actions[bot]' }, body: `\`a.js:4\`\n\n_🟠 High_ ${workflow.env.CLOSED}` },
      { id: 24, user: { login: 'github-actions[bot]' }, body: '`a.js:4` · **high** · Details' },
      { id: 25, user: { login: 'github-actions[bot]' }, body: '`a.js:4`\n\n_❓ Question_ | _🟠 High_\n\nDetails' },
      { id: 26, user: { login: 'github-actions[bot]' }, body: '**Question: medium** · Details' },
      { id: 22, user: { login: 'github-actions[bot]' }, body: `${workflow.env.SUMMARY} old` }].map(r => ({ ...r, user: { ...r.user, type: 'Bot' } })))
    const filter = step.match(/--jq '(\.data\.repository\.pullRequest\.reviewThreads[^']+)'/)[1]
    const env = { ...process.env, ...workflow.env, FILTER: filter, GITHUB_OUTPUT: `${cwd}/out` }
    const snapshot = (commenter, PRIVATE) => {
      writeFileSync(`${cwd}/all-reviews.json`, reviews)
      writeFileSync(`${cwd}/all-comments.json`, JSON.stringify([{ user: { type: 'User', login: commenter }, body: 'Out of scope.' }]))
      writeFileSync(env.GITHUB_OUTPUT, '')
      execFileSync('bash', ['-ec', `gh() {
        case "$*" in
          */collaborators/writer/*) echo write ;;
          */collaborators/reader/*) echo read ;;
          */collaborators/admin/*) echo admin ;;
          *) return 1 ;;
        esac
      }
      jq -c "$FILTER" threads.json > threads.jsonl
      ${block}`], { cwd, env: { ...env, PRIVATE } })
      return readFileSync(env.GITHUB_OUTPUT, 'utf8')
    }
    const prior = 'prior=[1,3,6,7,8,10,20,24,25,26]\n'
    for (const isPrivate of ['true', 'false']) {
      expect(snapshot('reader', isPrivate)).toBe(`${prior}declinable=[1,8]\n`)
      expect(snapshot('writer', isPrivate)).toBe(`${prior}declinable=[1,8,20,24,25,26]\n`)
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})

test('merge cleanup runs in the same queue as label updates and removes only Review7 labels', async () => {
  const caller = Bun.YAML.parse(await Bun.file('.github/workflows/review7.yml').text())
  expect(caller.on.pull_request.types).toContain('closed')
  const { cleanup, finish } = workflow.jobs
  expect(cleanup.concurrency).toEqual(finish.concurrency)
  const remove = script(cleanup.steps[0])
  for (const status of ['needs fixes', 'needs human', 'clear']) {
    const { labels, github, context } = fixture()
    labels.add('review7')
    labels.add(`review: ${status}`)
    labels.add('review: design')
    labels.add('effort: 10')
    await remove(github, context, { env: workflow.env })
    await remove(github, context, { env: workflow.env })
    expect([...labels]).toEqual(['other', 'review: design', 'effort: 10'])
  }
})

test('the plan reviews every ready PR and push, or only labeled PRs with on-request', async () => {
  const { mkdtempSync, readFileSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { execFileSync } = await import('node:child_process')
  const cwd = mkdtempSync(`${tmpdir()}/review7-`)
  const plan = (action, { onRequest = false, sender = 'User', event = 'pull_request', eventHead = 'a', ...pr } = {}) => {
    const data = { state: 'open', draft: false, user: { type: 'User' }, head: { sha: 'a', repo: { full_name: 'demo/app' } }, base: { sha: 'b' }, ...pr }
    writeFileSync(`${cwd}/out`, '')
    writeFileSync(`${cwd}/deleted`, '')
    const stub = `gh() {
      case "$*" in
        *DELETE*) echo "$4" >> deleted ;;
        *labels?*) echo review%3A%20clear ;;
        *) echo '${JSON.stringify(data)}' ;;
      esac
    }`
    execFileSync('bash', ['-ec', `${stub}\n${workflow.jobs.gate.steps[0].run}`], { cwd, env: { ...workflow.env, PATH: process.env.PATH,
      GITHUB_REPOSITORY: 'demo/app', GITHUB_EVENT_NAME: event, GITHUB_OUTPUT: `${cwd}/out`, ACTION: action, PR: '7',
      EVENT_HEAD: eventHead, SENDER_TYPE: sender, ON_REQUEST: String(onRequest) } })
    const out = Object.fromEntries(readFileSync(`${cwd}/out`, 'utf8').trim().split('\n').map(l => l.split('=')))
    return { ...out, cleared: readFileSync(`${cwd}/deleted`, 'utf8').includes('review%3A%20clear') }
  }
  const fork = { head: { sha: 'a', repo: { full_name: 'mallory/app' } } }
  const bot = { user: { type: 'Bot' } }
  try {
    expect(plan('opened')).toMatchObject({ run: 'true', full: 'true' })
    expect(plan('synchronize')).toMatchObject({ run: 'true', full: 'false', cleared: false })
    expect(plan('labeled')).toMatchObject({ run: 'true', full: 'true' })
    for (const skipped of [{ draft: true }, bot, fork, { sender: 'Bot' }, { eventHead: 'old' }]) expect(plan('opened', skipped).run).toBe('false')
    for (const asked of [{ draft: true }, bot, { sender: 'Bot' }]) expect(plan('labeled', asked).run).toBe('true')
    expect(plan('labeled', fork).run).toBe('false')
    expect(plan('labeled', { eventHead: 'old' })).toMatchObject({ run: 'true', full: 'true', head: 'a' })

    const onRequest = true
    for (const action of ['opened', 'ready_for_review', 'reopened']) expect(plan(action, { onRequest }).run).toBe('false')
    expect(plan('synchronize', { onRequest })).toMatchObject({ run: 'false', cleared: true })
    expect(plan('labeled', { onRequest, sender: 'Bot', eventHead: 'old' })).toMatchObject({ run: 'true', full: 'false', head: 'a' })
    expect(plan('labeled', { onRequest, ...fork }).run).toBe('false')
    const decision = { event: 'pull_request_review' }
    for (const pr of [{}, bot, { draft: true }, { onRequest }]) expect(plan('submitted', { ...decision, ...pr }).run).toBe('true')
    expect(plan('submitted', { ...decision, sender: 'Bot' }).run).toBe('false')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
