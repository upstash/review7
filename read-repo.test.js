// Run the actual workflow setup and tool with a local stand-in for Git. No credentials or network needed.
import { expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'

const workflow = Bun.YAML.parse(await Bun.file('.github/workflows/review.yml').text())
const review = workflow.jobs.review.steps.find(s => s.id === 'review')

function run({ token = '', names = '', requests = [] }) {
  const dir = mkdtempSync(`${tmpdir()}/review7-sources-`)
  try {
    writeFileSync(`${dir}/git`, `#!/bin/bash
set -eu
[ "$1" = -c ] && [ "$2" = http.followRedirects=false ] && [ "$4" = -- ] || exit 1
printf '%s %s %s\\n' "$3" "$5" "\${GIT_CONFIG_COUNT:-0}" >>${dir}/calls
case "$5" in
  https://github.com/upstash/box-backend.git|https://github.com/upstash/upstash-cloud.git)
    [ -n "\${GIT_CONFIG_VALUE_0:-}" ] || exit 1 ;;
  https://github.com/upstash/react-redis-browser.git) [ -z "\${GIT_CONFIG_VALUE_0:-}" ] || exit 1 ;;
  *) exit 1 ;;
esac
if [ "$3" = clone ]; then mkdir "$6/.git"; fi
`, { mode: 0o700 })
    const setup = review.run.split('# Keep model')[0].replace("'PATH': '/usr/bin:/bin'", `'PATH': '${dir}:/usr/bin:/bin'`)
    const session = { auth_mode: 'chatgpt', tokens: { refresh_token: '', access_token: 'fixture' } }
    const script = `${setup}
test -z "\${READ_TOKEN:-}" && test -z "\${SESSION:-}" || exit 1
echo "$PROMPT"
/usr/bin/python3 -I "$CODEX_HOME/repos.py"
`
    const input = requests.map((name, id) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call',
      params: { name: 'read-repo', arguments: { name } } })).join('\n')
    writeFileSync(`${dir}/calls`, '')
    const output = execFileSync('bash', ['-ec', script], { cwd: dir, encoding: 'utf8', input, stdio: 'pipe', env: {
      PATH: '/usr/bin:/bin', GITHUB_REPOSITORY: 'upstash/console', RUNNER_TEMP: dir, READ_TOKEN: token,
      REPOS: names, PROMPT: 'review', SCHEMA: review.env.SCHEMA, SESSION: Buffer.from(JSON.stringify(session)).toString('base64'),
    } })
    expect(output).not.toContain('fixture-token')
    const [, prompt, ...results] = output.trim().split('\n')
    const calls = readFileSync(`${dir}/calls`, 'utf8').trim().split('\n').filter(Boolean)
    return { prompt, calls, replies: results.map(line => JSON.parse(line).result) }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('advertises only verified names, clones on demand once and never authenticates public requests', () => {
  const { prompt, calls, replies } = run({ token: 'fixture-token', names: 'upstash-cloud upstash/box-backend unavailable',
    requests: ['BOX-backend', 'upstash/box-backend', 'react-redis-browser'] })
  expect(prompt).toContain('upstash/upstash-cloud, upstash/box-backend')
  expect(prompt).not.toContain('unavailable')
  expect(calls.filter(line => line.startsWith('clone'))).toEqual([
    'clone https://github.com/upstash/box-backend.git 1',
    'clone https://github.com/upstash/react-redis-browser.git 0',
  ])
  expect(replies[0].content[0].text).toEndWith('/upstash/box-backend')
  expect(replies[1]).toEqual(replies[0])
  expect(replies[2].isError).toBe(false)
})

test('missing token leaves public access working without advertising private names', () => {
  const { prompt, calls, replies } = run({ names: 'upstash-cloud box-backend', requests: ['react-redis-browser'] })
  expect(prompt).toContain('private repos: none')
  expect(calls).toEqual(['clone https://github.com/upstash/react-redis-browser.git 0'])
  expect(replies[0].isError).toBe(false)
})

test('rejects invalid names and other owners; an unlisted private repo gets no credentials', () => {
  const { calls, replies } = run({ token: 'fixture-token', names: 'box-backend',
    requests: ['other/repo', '..', 'upstash/../other', 'https://github.com/upstash/foo', 'upstash-cloud', 'upstash-cloud'] })
  expect(replies.every(r => r.isError)).toBe(true)
  expect(calls).toEqual(['ls-remote https://github.com/upstash/box-backend.git 1',
    'clone https://github.com/upstash/upstash-cloud.git 0', 'clone https://github.com/upstash/upstash-cloud.git 0'])
})
