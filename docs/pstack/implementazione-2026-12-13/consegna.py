"""Export a checked source diff and an unpacked Chrome extension from a tested tree."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

here = Path(__file__).resolve().parent
repo = here.parents[2]
evidence = here / 'evidence' / sys.argv[1]
base = '1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5'
tree = (evidence / 'snapshot.txt').read_text().splitlines()[-2].split()[1]
dest = Path.home() / '.local/share/ghost-map-pro' / ('verifica-' + tree[:12])
dest.mkdir(parents=True, exist_ok=True)


def git(*args):
    return subprocess.check_output(['git', *args], cwd=repo)


branches = {t['id']: t['branch'] for t in json.loads((here / 'threads.json').read_text())}
for row in (evidence / 'heads.txt').read_text().splitlines():
    unit, commit = row.split()
    if git('rev-parse', branches[unit]).decode().strip() != commit:
        sys.exit(f'{unit} changed since verification')
git('diff', '--check', base, tree)
patch = dest / 'ghost-map-pro.patch'
patch.write_bytes(git('diff', '--binary', base, tree))
with tempfile.TemporaryDirectory() as tmp:
    import os
    env = dict(os.environ, GIT_INDEX_FILE=str(Path(tmp) / 'index'))
    def index(*args):
        return subprocess.check_output(['git', *args], cwd=repo, env=env)
    index('read-tree', base)
    index('apply', '--cached', '--check', patch)
    index('apply', '--cached', patch)
    if index('write-tree').decode().strip() != tree:
        sys.exit('Tree reconstructed from patch differs')
runtime = ['LICENSE','manifest.json','background','content','lib','ui','icons','offscreen']
archive = dest / 'ghost-map-pro.zip'
archive.write_bytes(git('archive', '--format=zip', tree, '--', *runtime))
unpacked = dest / 'estensione'
with zipfile.ZipFile(archive) as package:
    if package.testzip():
        sys.exit('Unreadable ZIP')
    package.extractall(unpacked)
for path in git('ls-tree','-r','--name-only',tree,'--',*runtime).decode().splitlines():
    if (unpacked/path).read_bytes() != git('show', tree + ':' + path):
        sys.exit('Content mismatch ' + path)
print('Git tree',tree)
print('Base',base)
print('Package',unpacked)
for f in [patch, archive]:
    print(hashlib.sha256(f.read_bytes()).hexdigest(),f)
