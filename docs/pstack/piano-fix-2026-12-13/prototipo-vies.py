from pathlib import Path
import json
import shutil
import subprocess
import tempfile

source = Path.cwd()
workspace = tempfile.TemporaryDirectory(prefix='gmp-vies-')
here = Path(workspace.name).resolve()
needle = 'const queue = distinct.filter(p => !cache.has(p));'
variants = {
    'base': needle,
    'ordine_input': 'const queue = distinct.filter(p => !cache.has(p) || cache.get(p).error);',
    'nuove_prima': 'const queue = distinct.filter(p => !cache.has(p)).concat(distinct.filter(p => cache.get(p)?.error));'
}
for name, stmt in variants.items():
    destination = here/name
    shutil.copytree(source/'scripts', destination/'scripts', dirs_exist_ok=True)
    file = destination/'scripts/icp-vies-identity.mjs'
    code = file.read_text()
    assert code.count(needle) == 1
    file.write_text(code.replace(needle,stmt))
    r = subprocess.run(['node',str(source/'docs/bug-hunt/review-2026-12-13/cli.mjs')],cwd=destination,check=True,capture_output=True,text=True)
    assert not r.stderr, r.stderr
    log = r.stdout.split('Independent file')[0].strip()
    print(name,log,sep='\n')
    observed = log.splitlines()[0].split(']')[0]
    assert [int(i.split("'")[1]) for i in observed.split(',')] == {'base':[1,2], 'ordine_input':[1,1,1], 'nuove_prima':[1,2,1]}[name]
    assert ('B,B,Via Prova 2' in log) == (name=='ordine_input')

for variant in ['nuove_prima', 'rotazione']:
    root = here/'nuove_prima'
    file = root/'scripts/icp-vies-identity.mjs'
    stmt = variants['nuove_prima']
    if variant == 'rotazione':
        track = 'if (entry?.piva) byPiva.set(entry.piva, entry);'
        rotate = 'if (entry?.piva) { byPiva.delete(entry.piva); byPiva.set(entry.piva, entry); }'
        prioritize = 'const input = new Set(distinct); const queue = distinct.filter(p => !cache.has(p)).concat([...cache.keys()].filter(p => input.has(p) && cache.get(p).error));'
        code = file.read_text()
        assert code.count(track) == code.count(stmt) == 1
        file.write_text(code.replace(track,rotate).replace(stmt,prioritize))
    (root/'list.csv').write_text('Title,Partita IVA\nA,00000000001\nB,00000000002\n')
    (root/'offline.mjs').write_text("globalThis.fetch = async () => Response.json({userError:'MS_UNAVAILABLE'});")
    for run in range(4):
        subprocess.run(['node','--import','./offline.mjs',str(file),'--in','list.csv','--cache',variant,
                        '--out','output.csv','--limit','1','--retries','0','--delayMs','0'],
                       cwd=root,check=True,capture_output=True)
    records = [json.loads(row) for row in (root/variant).read_text().splitlines()]
    assert all(r['error']=='MS_UNAVAILABLE' for r in records)
    sequence = [int(r['piva']) for r in records]
    print('Errori persistenti',variant,sequence)
    assert sequence == ([1,2,1,2] if variant=='rotazione' else [1,2,1,1])
