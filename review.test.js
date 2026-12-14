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
  const reviews = [], checks = [], resolved = [], comments = []
  const pr = { head: { sha: 'a' }, state: 'open' }
  const github = {
    rest: {
      pulls: {
        get: () => ({ data: pr }),
        listReviews: () => reviews,
        createReviewComment: f => comments.push(f),
      },
      issues: {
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
      if (id) return resolved.push(id)
      const nodes = ['github-actions', 'alice'].map((login, i) => ({
        id: `thread${i}`, comments: { nodes: [{ databaseId: i + 1, author: { login } }] },
      }))
      return { repository: { pullRequest: { reviewThreads: { nodes, pageInfo: {} } } } }
    },
  }
  const core = { summary: { addRaw: () => ({ write() {} }) } }
  async function run(input, head = pr.head.sha, approved = '') {
    const env = { ...workflow.env, HEAD: head, APPROVED: approved, PRIOR: '[1,2,3]' }
    if (input?.check) env.OUT = JSON.stringify(input)
    else if (input) {
      env.OUT = JSON.stringify({ findings: [], open_bugs: [], open_questions: [], needs_human: false,
        minutes: 8, reason: 'Reason.', focus: 'Recovery.', fixed: [], ...input })
      env.OUT = JSON.stringify(await publish(github, context, { env }))
    }
    await record(github, context, { env }, core)
    return checks.at(-1)
  }
  return { labels, reviews, checks, resolved, comments, pr, run }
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

test('bugs override human judgment and approval, questions still need a human', async () => {
  const { run, reviews, labels, comments } = fixture()
  reviews.push(approval)
  const check = await run({ findings: [{ kind: 'bug', severity: 'high', path: 'a.js', line: 9, body: 'Broken' }],
    open_bugs: [2, 2, 999], needs_human: true })
  expect(comments[0].line).toBe(9)
  expect(check.output.summary).toContain('2 issues to fix')
  expect(check.output.summary).toContain('8 min')
  expect(check.output.summary).toContain('Recovery.')
  expect((await run()).conclusion).toBe('neutral')
  expect([...labels]).toEqual(['other', 'review: needs fixes'])
  await run({ open_questions: [3] })
  expect([...labels]).toEqual(['other', 'review: needs human'])
  expect((await run({})).conclusion).toBe('success')
})

test('post-approval fixes keep approval, expanded scope needs a new review', async () => {
  const { run, reviews, labels, resolved, pr } = fixture()
  reviews.push(approval)
  pr.head.sha = 'b'
  expect((await run({ fixed: [1, 2] }, 'b', 'a')).output.title).toBe('Previous approval still stands')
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
  const { run, checks, reviews, pr } = fixture()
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
  const { run, pr, reviews, checks } = fixture()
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
  const { run, pr, reviews } = fixture()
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
