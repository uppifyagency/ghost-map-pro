"""Re-run pstack in a fresh external workspace. Exit 1 for findings, 2 for tooling errors."""
from pathlib import Path
import tempfile, os, subprocess, re, sys, json, shutil

base = Path(__file__).resolve().parent / 'formal'
tool = Path(os.environ.get('PSTACK_STATECHART', Path.home() / '.codex/plugins/cache/pstack-local/pstack/0.15.51/skills/statechart/scripts/statechart')).resolve()
if not tool.is_file():
    sys.exit('Set PSTACK_STATECHART to the pstack statechart executable')
out = Path(tempfile.mkdtemp(prefix='ghost-tlc-'))
print(out, flush=True)
negative = '--negative' in sys.argv
status = 0
for src in sorted(p for p in base.iterdir() if p.is_dir() and (p/(p.name+'.tla')).is_file()):
    n = src.name
    work = out/n
    work.mkdir()
    cfg = n+'.cfg'
    tla = n+'.tla'
    for f in [cfg,tla,'view.mjs']:
        shutil.copyfile(src/f,work/f)
    if negative:
        if (src/'mutation.json').exists():
            before, after, expect = json.loads((src/'mutation.json').read_text())
            source = (work/tla).read_text()
            assert source.count(before)==1, n
            (work/tla).write_text(source.replace(before,after))
        elif n in ('Area','Discovery'):
            alt, expect = {'Area':('TrimFault.cfg','DisplayedProgress'),'Discovery':('RetryFault.cfg','OneObservation')}[n]
            shutil.copyfile(src/alt, work/cfg)
        else:
            expect = {'Queue':'SingleAccounting','Extraction':'AccuratePatch'}[n]
            subprocess.run(['patch','-s',tla], cwd=work, input=(src/'negative.patch').read_bytes(), check=True)
    with (work/'run.txt').open('w') as log:
        proc = subprocess.run([str(tool),tla,'--config',cfg,'--view','view.mjs','--out','result'],
                              cwd=work,stdout=log,stderr=subprocess.STDOUT)
    result = work/'result'
    report = (result/'report.md').read_text() if (result/'report.md').exists() else ''
    failures = re.findall(r'^## (\w+) breaks',report,re.M)
    valid = (proc.returncode in (0,1) and (result/'chart.mmd').is_file()
             and 'Rules not checked' not in report and 'TLC reached' in report
             and bool(failures) == bool(proc.returncode))
    if not valid:
        status = 2
    elif negative:
        if expect not in failures:
            status = 2
    elif failures:
        status = max(status,1)
    print(n,proc.returncode,', '.join(failures) or ('OK' if valid else 'ERROR'),flush=True)
sys.exit(status)
