import { expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const source = await Bun.file('.github/workflows/review.yml').text()
const workflow = Bun.YAML.parse(source)
const steps = workflow.jobs.review.steps
const install = steps.find(s => s.name === 'Install Freehand and the Linux sandbox')
const review = steps.find(s => s.id === 'review')

function run(script, env) {
  const dir = mkdtempSync(join(tmpdir(), 'review7-'))
  try {
    const workspace = join(dir, 'workspace'), output = join(dir, 'output')
    for (const d of [workspace, join(dir, 'pr'), join(dir, 'repos')]) mkdirSync(d)
    spawnSync('git', ['init', '-q', workspace])
    writeFileSync(join(dir, 'pr/pr.diff'), '+return 1')
    writeFileSync(join(workspace, 'test.js'), 'console.log("x".repeat(1_100_000)); console.log("fixture passed")')
    const tools = join(dir, 'tools/bin')
    mkdirSync(tools, { recursive: true })
    writeFileSync(join(tools, 'fixture-tool'), '#!/bin/sh\necho custom-tool-ready\n', { mode: 0o755 })
    const p = spawnSync('bash', ['-ec', script], { cwd: workspace, encoding: 'utf8', timeout: 15000,
      env: { HOME: dir, PATH: `${tools}:${process.env.PATH}`, GITHUB_WORKSPACE: workspace, GITHUB_OUTPUT: output, RUNNER_TEMP: dir, ...env } })
    return { status: p.status, log: p.stdout + p.stderr, output: existsSync(output) ? readFileSync(output, 'utf8').trim() : '' }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('every review runs Freehand on a GitHub-hosted runner with the Codex session', () => {
  expect(workflow.jobs.review['runs-on']).toBe('ubuntu-latest')
  expect(source).not.toMatch(/OPENAI_API_KEY|secrets\.CLAUDE_CODE_OAUTH_TOKEN|@openai\/codex|CODEX_HOME|codex exec/)
  expect(install.run).toContain('freehand-ai==0.1.5')
  expect(steps.indexOf(install)).toBeLessThan(steps.indexOf(review))
  expect(review.env.SESSION).toBe('${{ secrets.REVIEW7_CODEX_SESSION }}')
  expect(review.run).toContain("'auth': 'none'")
  const cleanup = steps.findIndex(s => s.name === 'Remove the reviewed checkout')
  expect(cleanup).toBe(steps.length - 1)
  expect(steps[cleanup].if).toBe('always()')
})

// Exercise the real sandbox and Freehand loop, replacing only the model transport. No login or API request.
const python = process.env.REVIEW7_FREEHAND_PYTHON
const local = step => step.run.replace('"$RUNNER_TEMP/freehand/bin/python"', '"$PYTHON"')
const session = (tokens, mode = 'chatgpt') => Buffer.from(JSON.stringify({ auth_mode: mode,
  tokens: { id_token: 'synthetic-id', access_token: 'synthetic-plan', account_id: 'synthetic-account', refresh_token: '', ...tokens } })).toString('base64')

const offline = String.raw`
def respond(agent, url, headers, body, stream):
    assert headers['Authorization'] == 'Bearer synthetic-plan' and headers['ChatGPT-Account-Id'] == 'synthetic-account'
    assert 'SESSION' not in os.environ
    assert body['stream'] and not body['store']
    assert url == 'https://chatgpt.com/backend-api/codex/responses'
    assert body['model'] == 'gpt-6.3-astra' and body['reasoning']['effort'] == 'high'
    assert body['text']['format']['strict'] and body['text']['format']['schema'] == schema
    assert 'max_output_tokens' not in body
    # Compaction requests go out with the run's own credential kind; the ChatGPT route rejects max_output_tokens.
    summary = SummaryRequest(agent)
    summary.cfg = {**agent.cfg, 'max_output_tokens': 16384}  # as Freehand's compaction sets it
    checkpoint = agent.provider.body(summary, agent.credentials()[1] == 'chatgpt')
    assert 'max_output_tokens' not in checkpoint
    assert 'text' not in checkpoint and not checkpoint['tools']
    tool, = body['tools']
    assert tool['name'] == 'bash'
    description = tool['description']
    assert 'nohup' not in description and 'foreground' in description and '300' in description
    outputs = [x['output'] for x in body['input'] if x.get('type') == 'function_call_output']
    timeout = bool(os.environ.get('TIMEOUT'))
    if not outputs:
        command = 'set -e; test -z "$OPENAI_API_KEY$SESSION"; git config core.fsmonitor x 2>&1 | grep -q \"Read-only file system\"; test ! -e "' + str(Path.cwd()) + '/config.json"; cat "' + temp + '/pr/pr.diff"; fixture-tool; node test.js'
        if timeout:
            command = 'echo failed-before-hang; sleep 5'
        item = {'type':'function_call','call_id':'fixture','name':'bash',
                'arguments':json.dumps({'command':command,'timeout_s':1 if timeout else 10,'description':'Run fixture'})}
    else:
        call, = [x for x in body['input'] if x.get('type') == 'function_call']
        assert call['name'] == 'bash'
        output, = outputs
        if timeout:
            assert 'failed-before-hang' in output and 'timed out' in output
        else:
            assert 'custom-tool-ready' in output and len(output) < 41000
            assert '+return 1' in output and 'fixture passed' in output and '[exit 0]' in output
        result = dict(findings=[], open_bugs=[], open_questions=[], fixed=[], minutes=1,
                      needs_human=False, reason='Routine change', focus='')
        if os.environ.get('INVALID'):
            del result['minutes']
        item = {'type':'message','role':'assistant','content':[{'type':'output_text','text':json.dumps(result)}]}
        if os.environ.get('PREAMBLE'):
            preamble = {'type':'message','role':'assistant','content':[{'type':'output_text','text':'Checks pass.'}]}
            return {'status':'completed','output':[preamble, item],'usage':{'input_tokens':42,'output_tokens':26}}
    return {'status':'completed','output':[item],'usage':{'input_tokens':42,'output_tokens':26}}

providers._post = respond
`

for (const [mode, title] of Object.entries({
  valid: 'runs an offline check and returns the rating',
  invalid: 'rejects incomplete output',
  timeout: 'preserves partial output on timeout',
  preamble: 'takes the last message as the answer',
})) {
  test.skipIf(!python)(`Freehand runner ${title}`, () => {
    const invalid = mode === 'invalid'
    const script = local(review)
      .replace('post = providers._post', () => offline + '\npost = providers._post')
    expect(script).toContain('providers._post = respond')
    const p = run(script, { PYTHON: python, OPENAI_API_KEY: 'synthetic-only', INVALID: invalid ? '1' : '',
      TIMEOUT: mode === 'timeout' ? '1' : '', PREAMBLE: mode === 'preamble' ? '1' : '', PROMPT: 'Review the fixture', SCHEMA: review.env.SCHEMA, SESSION: session({}) })
    expect(p.log).not.toContain('synthetic-only')
    expect(p.log).not.toContain('synthetic-plan')
    expect(p.status).toBe(invalid ? 1 : 0)
    if (invalid) expect(p.log).toContain('Freehand review failed')
    if (invalid) expect(p.output).toBe('')
    else {
      expect(p.output).toStartWith('final-message=')
      expect(JSON.parse(p.output.slice('final-message='.length))).toMatchObject({ findings: [], minutes: 1, needs_human: false })
    }
  }, 35000)
}

test.skipIf(!python)('rejects a session that could refresh itself or is not a ChatGPT login', () => {
  for (const bad of [session({ refresh_token: 'synthetic-refresh' }), session({}, 'apikey'), session({ access_token: '' })]) {
    const p = run(local(review), { PYTHON: python, PROMPT: 'x', SCHEMA: review.env.SCHEMA, SESSION: bad })
    expect(p.status).toBe(1)
    expect(p.output).toBe('')
    expect(p.log).not.toContain('synthetic-refresh')
  }
}, 35000)
