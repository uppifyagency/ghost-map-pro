"""Run offline checks on the assembled branches. Keep results separate for each tree."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys

here = Path(__file__).resolve().parent
repo = here.parents[2]
parser = argparse.ArgumentParser()
parser.add_argument('units', nargs='*')
parser.add_argument('--label', default='final')
args = parser.parse_args()
if not re.fullmatch('[a-zA-Z0-9-]+', args.label):
    parser.error('Invalid evidence directory')
if not os.environ.get('E2E_CHROME'):
    parser.error('Set E2E_CHROME to the Chrome for Testing executable')
units = args.units or [t['id'] for t in json.loads((here / 'threads.json').read_text())]
result = subprocess.check_output([sys.executable, here / 'snapshot.py', *units], cwd=repo, text=True)
app = Path(result.splitlines()[-1])
out = here / 'evidence' / args.label
out.mkdir(exist_ok=False)
(out / 'snapshot.txt').write_text(result)
(out / 'heads.txt').write_bytes((app.parent / 'heads.txt').read_bytes())
failed = []
exits = {}


def check(name, *cmd, timeout=180):
    log = out / (name + '.txt')
    with log.open('w') as stream:
        try:
            rc = subprocess.run(cmd, cwd=app, stdout=stream, stderr=subprocess.STDOUT, timeout=timeout).returncode
        except subprocess.TimeoutExpired:
            rc = 124
    exits[name] = rc
    print(name, rc, flush=True)
    with (out / 'status.txt').open('a') as f:
        print(name, rc, file=f)
    if rc and name != 'node':
        failed.append(name)
    return log.read_text()


check('worker-syntax', 'node', '--check', 'background/index.js')
if failed:
    sys.exit('Worker syntax error')
node = check('node', 'npm', 'test', timeout=480)
known = set(re.findall(r'^  - (tests/\S+) ', (here / 'evidence/base/node.log').read_text(), re.M))
errors = re.findall(r'^  - (tests/\S+) ', node, re.M)
observed = re.findall(r'^  ❌ (tests/\S+) ', node, re.M)
passed = re.findall(r'^  ✅ (tests/\S+)$', node, re.M)
summary = re.findall(r'^SUITE: (\d+)/(\d+) passed, (\d+) failed$', node, re.M)
expected = (len(passed), len(passed) + len(errors), len(errors))
if (exits['node'] != int(bool(errors)) or summary != [tuple(map(str, expected))]
        or not passed or len(set(passed + errors)) != expected[1]
        or observed != errors or not set(errors) <= known):
    failed.append('node')
for f in sorted(set(errors) & known):
    label = 'missing-' + Path(f).stem
    result = check(label, 'node', f)
    fixture = re.search(r"Error: ENOENT: [^\n]+tests/runtime/fixtures/([^']+)'", result)
    if exits[label] == 1 and fixture and fixture[1] in {
        'maps-jspb-pizzerie-milano-2026-05-29.json', 'preview-place-san-giorgio-2026-05-29.json'
    }:
        failed.remove(label)
    elif label not in failed:
        failed.append(label)
check('lint', 'npm', 'run', 'lint')
check('icp', 'node', '--test', '--test-reporter=tap', *sorted((app / 'tests').glob('icp-*.test.mjs')))
for f in ['area-search-single-loop', 'discovery-cid', 'discovery-detail', 'late-writes', 'website-batch',
          'reset-cleanup', 'url-import', 'mailto', 'email-panel', 'email-recovery']:
    check(f, 'node', f'tests/e2e/{f}-e2e.mjs')
for f in ['native', 'settings-native', 'sync-native', 'sync-rotation', 'email-native', 'legacy']:
    check(f, 'node', here / (f + '.mjs'))
check('campaign-chrome', sys.executable, here / 'driver-chrome.py', timeout=225)
if failed:
    sys.exit('Review failures: ' + ', '.join(failed))
print('All scoped checks passed apart from missing fixtures:', sorted(errors))
