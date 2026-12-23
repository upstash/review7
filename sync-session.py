"""Run on the trusted login host only, never on a PR runner."""

import argparse
import base64
import fcntl
import json
import os
from pathlib import Path
import re
import signal
import subprocess
import time


HOME = Path.home() / '.local/share/review7-codex'


def load_session():
    auth = json.loads((HOME / 'auth.json').read_bytes())
    if auth.get('auth_mode') != 'chatgpt' or not auth['tokens'].get('refresh_token'):
        raise SystemExit('Sign in with the dedicated Review7 device login first.')
    token = auth['tokens']['access_token']
    expiry = json.loads(base64.urlsafe_b64decode(token.split('.')[1] + '==='))['exp']
    return auth, expiry


def refresh():
    # Request a managed refresh, not a model turn. Only Codex handles the refresh token.
    with subprocess.Popen(
        ['codex', 'app-server'], env={**os.environ, 'CODEX_HOME': str(HOME)}, cwd=HOME,
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True,
    ) as server:
        def request(method, params, request_id):
            msg = {'method': method, 'params': params}
            if request_id is not None:
                msg['id'] = request_id
            print(json.dumps(msg), file=server.stdin, flush=True)
            if request_id is None:
                return
            for line in server.stdout:
                reply = json.loads(line)
                if reply.get('id') == request_id:
                    return 'result' in reply
            return False

        try:
            if not request('initialize', {'clientInfo': {'name': 'review7', 'version': '1'}}, 1):
                raise SystemExit('Could not initialize Codex.')
            request('initialized', {}, None)
            # Routing can fail after Codex persists the refresh. Check the file, not the RPC result.
            request('account/read', {'refreshToken': True}, 2)
        finally:
            server.terminate()


def check_repo(repo):
    # Anyone can comment on a public repo's PRs, so its reviews must not run on this session.
    if not re.fullmatch(r'upstash/[\w.-]+', repo):
        raise SystemExit('Only repos in the upstash org can get the session.')
    info = json.loads(subprocess.run(['gh', 'api', f'repos/{repo}'], check=True, capture_output=True, text=True).stdout)
    # GitHub follows renames and transfers, so check where the name leads now.
    if info['full_name'].lower() != repo.lower() or info['visibility'] != 'private':
        raise SystemExit(f'{repo} is not a private upstash repo.')


def sync(repo):
    check_repo(repo)
    auth, expiry = load_session()
    if expiry - time.time() < 3 * 3600:
        previous_expiry = expiry
        refresh()
        auth, expiry = load_session()
        if expiry <= previous_expiry:
            raise SystemExit('Codex did not renew the session; check the dedicated device login.')
    if expiry - time.time() < 3600:
        raise SystemExit('No fresh session; check the dedicated device login.')
    # Whitelist the fields Codex needs. Do not copy the host login or any API keys.
    tokens = {k: auth['tokens'][k] for k in ('id_token', 'access_token', 'account_id')}
    session = {'auth_mode': 'chatgpt', 'tokens': {**tokens, 'refresh_token': ''},
               'last_refresh': auth['last_refresh']}
    subprocess.run(['gh', 'secret', 'set', 'REVIEW7_CODEX_SESSION', '--repo', repo],
                   input=base64.b64encode(json.dumps(session).encode()), check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sync', required=True, metavar='upstash/REPO')
    args = parser.parse_args()
    signal.alarm(120)
    with (HOME / 'sync.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        sync(args.sync)
