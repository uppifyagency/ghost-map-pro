from pathlib import Path
import collections
import json
import re
import subprocess

here = Path(__file__).resolve().parent
repo = here.parents[2]
evidence = here / 'evidenze'


def require(predicate, label):
    if not predicate:
        raise SystemExit('ERRORE ' + label)


def read(name):
    return (evidence / name).read_text()


head = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=repo, text=True).strip()
require(head == '1d362ad28cf2f9ac2121d38812a3f7eb0971ecf5', 'base Git')
subprocess.run(['git', 'diff', '--quiet', 'HEAD', '--'], cwd=repo, check=True)
subprocess.run(['shasum', '-a', '256', '-c', str(evidence / 'modelli.sha256')],
               cwd=repo, check=True, stdout=subprocess.DEVNULL)
expected = {'Area': 'SingleLoop', 'Extraction': 'PauseSurvivesWake', 'Outcome': 'HonestOutcome',
            'Queue': 'NoPrematureFinish', 'Reset': 'TruthfulToast', 'Sync': 'EnabledHonored'}
exits = {'Area': 1, 'Extraction': 0, 'Outcome': 1, 'Queue': 0, 'Reset': 1, 'Sync': 1,
         'smoke': 0, 'tlc': 1, 'negative': 0, 'round1': 0, 'round2': 0, 'lint': 0, 'node': 1}
require(sorted(read('status.txt').splitlines()) == sorted(f'{k} {v}' for k, v in exits.items()), 'exit')
for kind in ['tlc', 'negative']:
    rows = read(kind + '.txt').splitlines()[1:]
    require(len(rows) == 12, kind)
    require(rows == (here.parent / 'evidence' / ('check.txt' if kind == 'tlc' else 'negative.txt')).read_text().splitlines()[1:], kind + ' verdetti')
checks = {'Area': '"loops":2', 'Extraction': '4. Popup', 'Outcome': '9 no_results ✅ Area Search Complete!',
          'Queue': 'After timer, pending = 1', 'Reset': 'ResetAnnouncedWithSurvivors', 'Sync': 'EnabledButSkipped'}
for name, token in checks.items():
    require(token in read(name + '.txt'), name)
groups = {'round1': 'campaign icp queue flow quota partial cleanup skip finished',
          'round2': 'queue websites startup panel data icp'}
for log, names in groups.items():
    require(re.findall(r'^(\w+) exit=0$', read(log + '.txt'), re.M) == names.split(), log)
arm = next(line for line in read('Queue.txt').splitlines() if line.startswith('5. Arm '))
event = json.loads(arm.removeprefix('5. Arm '))
require(event['isPaused'] and event['backoff'] == 1 and event['active'] == event['pending'] == 0
        and any(toast['type'] == 'success' for toast in event['toasts']), 'retry')
require('announced: true' in read('Reset.txt') and 'beta.example' in read('Reset.txt'), 'reset')
require('opportuni_disabled' in read('Sync.txt'), 'sync')
vies = read('prototipo-vies.txt')
require('rotazione [1, 2, 1, 2]' in vies and 'nuove_prima [1, 2, 1, 1]' in vies, 'turnazione')
mail = json.loads(read('mailto.txt').splitlines()[-1])['results']
require(len(mail) == 4 and [m['actual'] == [m['email']] for m in mail] == [False,False,False,True], 'mailto')
require('verdict PASS' in read('smoke.txt'), 'smoke')
require('SUITE: 170/174 passed, 4 failed' in read('node.txt'), 'Node')
require(read('fixture.txt').count('Error: ENOENT') == 4, 'fixture')
require('0 errors, 42 warnings' in read('lint.txt'), 'lint')
require('9 to run of 9' in read('campagna.txt'), 'dry run')
print('Base verificata. Sei controesempi, dodici controlli negativi, quindici replay diagnostici.')
plan = (here / 'PIANO.md').read_text()
units = re.split(r'^### (P\d{2}) ', plan, flags=re.M)
for doc in ['PIANO.md', 'BASE.md']:
    for link in re.findall(r'\]\(([^)]+)\)', (here / doc).read_text()):
        require((here / link.split('#')[0]).is_file(), link)
seen = set()
coverage = []
for key, unit in zip(units[1::2], units[2::2]):
    require(key == f'P{len(seen) + 1:02}', key)
    deps = re.search(r'^- \[ \] Base (.+)$', unit, re.M)
    require(deps and set(re.findall(r'P\d{2}', deps[1])) <= seen, 'dipendenze ' + key)
    seen.add(key)
    for token in ['File ', 'Cambio ', 'Unità ', 'Prova ', 'Costo ']:
        require('- [ ] ' + token in unit, key + ' ' + token)
    coverage += re.findall(r'\b(?:BH\d\d|R\d+|' + '|'.join(expected.values()) + r')\b', unit.splitlines()[0])
require(len(seen) == 23, 'numero unità')
needed = {f'BH{i:02}' for i in range(1,39)} | {f'R{i}' for i in range(1,11)} | set(expected.values())
require(collections.Counter(coverage) == collections.Counter(needed), 'copertura ' + repr(collections.Counter(coverage)))
print(f'{len(seen)} unità ordinate. Assegnati 38 scenari BH, 10 rilievi della review e 6 regole pstack.')
