"""Run pstack on the new models plus the unchanged baseline models in a disposable tree."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

here = Path(__file__).resolve().parent
models = here / 'formal'
baseline = here.parent / 'formal'
changed = {'Area', 'Outcome', 'Campaign', 'Store', 'Queue', 'Extraction', 'Reset', 'Sync'}
for name in changed:
    if not (models / name / (name + '.tla')).is_file():
        sys.exit(f'Missing model {name}')
with tempfile.TemporaryDirectory(prefix='gmp-models-') as tmp:
    root = Path(tmp)
    check = root / 'check.py'
    shutil.copyfile(here.parent / 'check.py', check)
    overlay = root / 'formal'
    overlay.mkdir()
    extras = {}
    for source in sorted(baseline.iterdir()):
        name = source.name
        if not (source / f'{name}.tla').exists():
            continue
        if name in changed:
            source = models / name
        shutil.copytree(source, overlay / name)
        file = source / 'extra-mutations.json'
        if file.exists():
            extras[name] = json.loads(file.read_text())
        for mutation in sorted(source.glob('mutation-*.json')):
            triple = json.loads(mutation.read_text())
            if triple not in extras.setdefault(name, []):
                extras[name].append(triple)
    if len(list(overlay.iterdir())) != 12:
        sys.exit('Incomplete pstack suite')
    for args in [[], ['--negative']]:
        subprocess.run([sys.executable, str(check), *args], check=True)
    for i in range(max(map(len, extras.values()), default=0)):
        for path in list(overlay.iterdir()):
            cases = extras.get(path.name, [])
            if i >= len(cases):
                shutil.rmtree(path)
            else:
                (path / 'mutation.json').write_text(json.dumps(cases[i]))
        subprocess.run([sys.executable, str(check), '--negative'], check=True)
    print('12 models, 12 primary mutations,', sum(map(len, extras.values())), 'additional mutations')
