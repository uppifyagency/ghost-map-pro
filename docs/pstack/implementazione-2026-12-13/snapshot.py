"""Reconstruct the local PR stack on an isolated index, without changing the user checkout."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[3]
base = '1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5'
registry = json.loads(Path(__file__).with_name('threads.json').read_text())
units = {t['id']: t for t in registry}
requested = sys.argv[1:] or list(units)
out = Path(tempfile.mkdtemp(prefix='ghost-integration-')).resolve()
env = dict(os.environ, GIT_INDEX_FILE=str(out / 'test.index'))


def git(*args, data=None):
    return subprocess.run(['git', *args], input=data, capture_output=True, cwd=root, env=env, check=True).stdout


heads = {'main': base}
git('read-tree', base)


def apply_unit(unit, visiting):
    if unit in heads:
        return
    if unit in visiting or unit not in units:
        sys.exit(f'Invalid dependency {unit}')
    parent = units[unit]['base']
    apply_unit(parent, visiting + [unit])
    head = git('rev-parse', units[unit]['branch']).decode().strip()
    git('merge-base', '--is-ancestor', heads[parent], head)
    git('diff', '--check', heads[parent], head)
    patch = git('diff', '--binary', heads[parent], head)
    if not patch:
        sys.exit(f'Empty change for {unit}')
    try:
        git('apply', '--cached', '--3way', '-', data=patch)
    except subprocess.CalledProcessError as e:
        sys.exit(f'{unit} in {out}: {e.stderr.decode()}')
    heads[unit] = head
    print(unit, head, 'base', parent)


for unit in requested:
    apply_unit(unit, [])
tree = git('write-tree').decode().strip()
app = out / 'app'
app.mkdir()
git('checkout-index', '--all', '--prefix=' + str(app) + '/')
(app / 'node_modules').symlink_to(root / 'node_modules', target_is_directory=True)
(out / 'heads.txt').write_text(''.join(f'{k} {v}\n' for k,v in heads.items() if k != 'main'))
print('tree', tree)
print(app)
