import { expect, test } from 'bun:test'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const steps = Bun.YAML.parse(await Bun.file('.github/workflows/review.yml').text()).jobs.review.steps
const harness = steps.find(s => s.id === 'harness')
const review = steps.find(s => s.id === 'review')

function run(script, env) {
  const dir = mkdtempSync(join(tmpdir(), 'review7-'))
  try {
    const workspace = join(dir, 'workspace'), output = join(dir, 'output')
    for (const d of [workspace, join(dir, 'pr'), join(dir, 'repos')]) mkdirSync(d)
    writeFileSync(join(dir, 'pr/pr.diff'), '+return 1')
    writeFileSync(join(workspace, 'test.js'), 'console.log("x".repeat(1_100_000)); console.log("fixture passed")')
    const tools = join(dir, 'tools/bin')
    mkdirSync(tools, { recursive: true })
    writeFileSync(join(tools, 'fixture-tool'), '#!/bin/sh\necho custom-tool-ready\n', { mode: 0o755 })
    const p = spawnSync('bash', ['-ec', script], { cwd: workspace, encoding: 'utf8', timeout: 15000,
      env: { PATH: `${tools}:${process.env.PATH}`, GITHUB_WORKSPACE: workspace, GITHUB_OUTPUT: output, RUNNER_TEMP: dir, ...env } })
    return { status: p.status, log: p.stdout + p.stderr, output: existsSync(output) ? readFileSync(output, 'utf8').trim() : '' }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('Freehand takes priority, legacy callers keep Codex, missing credentials fail', () => {
  for (const key of [true, false]) for (const session of [true, false]) {
    const p = run(harness.run, { HAS_KEY: String(key), HAS_SESSION: String(session) })
    expect(p.status).toBe(key || session ? 0 : 1)
    expect(p.output).toBe(key ? 'freehand=true' : '')
  }
})

// Exercise the real sandbox and Freehand loop, replacing only the model transport. No login or API request.
const python = process.env.REVIEW7_FREEHAND_PYTHON
const offline = String.raw`
from freehand.runtime import providers
from freehand.runtime.compaction import SummaryRequest

def respond(agent, url, headers, body, stream):
    assert url == 'https://api.openai.com/v1/responses'
    assert body['model'] == 'gpt-6.3-astra' and body['reasoning']['effort'] == 'high'
    assert body['text']['format']['strict'] and body['text']['format']['schema'] == schema
    assert 'text' not in agent.provider.body(SummaryRequest(agent), False)
    assert [t['name'] for t in body['tools']] == ['bash']
    description = body['tools'][0]['description']
    assert 'nohup' not in description and 'foreground' in description and '300' in description
    outputs = [x['output'] for x in body['input'] if x.get('type') == 'function_call_output']
    timeout = bool(os.environ.get('TIMEOUT'))
    if not outputs:
        command = 'set -e; test -z "$OPENAI_API_KEY"; test ! -e "' + str(Path.cwd()) + '/config.json"; cat "' + temp + '/pr/pr.diff"; fixture-tool; node test.js'
        if timeout:
            command = 'echo failed-before-hang; sleep 5'
        item = {'type':'function_call','call_id':'fixture','name':'bash',
                'arguments':json.dumps({'command':command,'timeout_s':1 if timeout else 10,'description':'Run fixture'})}
    else:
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
    return {'status':'completed','output':[item],'usage':{'input_tokens':42,'output_tokens':26}}

providers._post = respond
`

for (const [mode, title] of Object.entries({
  valid: 'runs an offline check and returns the rating',
  invalid: 'rejects incomplete output',
  timeout: 'preserves partial output on timeout',
})) {
  test.skipIf(!python)(`Freehand runner ${title}`, () => {
    const invalid = mode === 'invalid'
    const script = review.run.replace('"$RUNNER_TEMP/freehand/bin/python"', '"$PYTHON"')
      .replace('reviewer = Reviewer(Path.cwd())', () => offline + '\nreviewer = Reviewer(Path.cwd())')
    expect(script).toContain('providers._post = respond')
    const p = run(script, { PYTHON: python, OPENAI_API_KEY: 'synthetic-only', INVALID: invalid ? '1' : '',
      TIMEOUT: mode === 'timeout' ? '1' : '', PROMPT: 'Review the fixture', SCHEMA: review.env.SCHEMA })
    expect(p.log).not.toContain('synthetic-only')
    expect(p.status).toBe(invalid ? 1 : 0)
    if (invalid) expect(p.log).toContain('Freehand review failed')
    if (invalid) expect(p.output).toBe('')
    else {
      expect(p.output).toStartWith('final-message=')
      expect(JSON.parse(p.output.slice('final-message='.length))).toMatchObject({ findings: [], minutes: 1, needs_human: false })
    }
  }, 35000)
}
