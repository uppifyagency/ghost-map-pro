#!/usr/bin/env python3
"""Baseline misurata del prodotto. Uso: python3 docs/pstack/studio-2026-12-13/metriche.py (dalla radice)."""
import re, subprocess, pathlib, collections
ROOT = pathlib.Path('.')
AREE = {
 'scoperta': ['content/gmb', 'lib/SelectorEngine.js', 'lib/NavigationHooks.js'],
 'area': ['background/area-search.js', 'lib/geo-grid.js', 'ui/area-search-modal.js'],
 'estrazione': ['background/email-scraper-v2.js','background/website-extractor.js','background/TabScraperFallback.js','lib/EmailExtractor.js','offscreen','lib/SessionPool.js','lib/FingerprintGenerator.js','lib/SitemapDiscovery.js','lib/CircuitBreaker.js','background/offscreen-manager.js'],
 'worker_coda': ['background/index.js','background/jobQueue.js','lib/AutoScaler.js','lib/swState.js','lib/SystemMonitor.js','lib/Statistics.js','lib/ServiceContainer.js','lib/infrastructure.js','background/PerformanceMonitor.js','lib/mutex.js'],
 'dati_export': ['lib/db.js','lib/ExportAPI.js','background/data-exporter.js','lib/exportSanitize.js','lib/opportuni-auth.js','lib/urlNormalizer.js','lib/businessUpdates.js','lib/enrichmentMerge.js'],
 'ui': ['ui'],
 'cli_icp': ['scripts'],
}
def files(p):
    p = ROOT / p
    if p.is_dir():
        return [f for f in p.rglob('*') if f.suffix in ('.js','.mjs','.html','.css')]
    return [p] if p.exists() else []
def loc(f): return sum(1 for _ in f.open(errors='ignore'))
print('## Righe per area (wc, righe fisiche)')
seen=set(); tot=0
for a, ps in AREE.items():
    fs=[f for p in ps for f in files(p)]; seen.update(fs)
    n=sum(loc(f) for f in fs); tot+=n
    print(f'{a}\t{len(fs)} file\t{n}')
altri=[f for d in ('background','lib','content','offscreen','ui','scripts') for f in files(d) if f not in seen]
n=sum(loc(f) for f in altri); print(f'altro\t{len(altri)} file\t{n}'); print(f'TOTALE prodotto\t{tot+n}')
tests=[f for f in (ROOT/'tests').rglob('*') if f.suffix in ('.js','.mjs')]
print(f'test\t{len(tests)} file\t{sum(loc(f) for f in tests)}')
print('\n## Funzioni piu lunghe (euristica: da riga di apertura a graffa di chiusura allo stesso rientro)')
FN=re.compile(r'^(\s*)(?:export\s+)?(?:async\s+)?(?:function\s*\*?\s*([\w$]+)|(?:static\s+)?(?:async\s+)?([\w$]+)\s*\([^)]*\)\s*\{\s*$)')
out=[]
for d in ('background','lib','content','offscreen','ui','scripts'):
    for f in files(d):
        if f.suffix not in ('.js','.mjs'): continue
        L=f.read_text(errors='ignore').split('\n')
        for i,l in enumerate(L):
            m=FN.match(l)
            if not m: continue
            name=m.group(2) or m.group(3)
            if name in ('if','for','while','switch','catch','function'): continue
            ind=m.group(1)
            for j in range(i+1,len(L)):
                if L[j].startswith(ind+'}') and not L[j].startswith(ind+' '):
                    out.append((j-i+1,str(f),i+1,name)); break
for n,f,i,name in sorted(out,reverse=True)[:25]: print(f'{n}\t{f}:{i}\t{name}')
print('\n## Messaggi e stato')
idx=(ROOT/'background/index.js').read_text()
print('rami case in background/index.js\t', len(re.findall(r"^\s*case '[\w-]+':", idx, re.M)))
keys=collections.Counter()
for d in ('background','lib','content','offscreen','ui'):
    for f in files(d):
        if f.suffix!='.js': continue
        t=f.read_text(errors='ignore')
        for api in ('local','session','sync'):
            keys[api]+=len(re.findall(r'chrome\.storage\.%s\.'%api, t))
print('chiamate chrome.storage per area\t', dict(keys))
for pat,label in ((r'console\.(log|warn|error|debug|info)','chiamate console.*'),(r'\b(FIX|BUG|HOTFIX|AUDIT|ATP|CO-\d|R-\w+)[- ]?[\w-]*\s*(FIX)?\b.*\(20\d\d','commenti con etichetta di fix datata'),(r'setTimeout|setInterval','timer'),(r'catch\s*(\([^)]*\))?\s*\{\s*\}','catch vuoti')):
    c=0
    for d in ('background','lib','content','offscreen','ui'):
        for f in files(d):
            if f.suffix=='.js': c+=len(re.findall(pat,f.read_text(errors='ignore')))
    print(f'{label}\t{c}')
print('\n## Export senza importatori nel prodotto (candidati codice morto, da verificare a mano)')
src={f:f.read_text(errors='ignore') for d in ('background','lib','content','offscreen','ui','scripts','tests') for f in files(d) if f.suffix in ('.js','.mjs')}
for f,t in src.items():
    if str(f).startswith(('tests','scripts')): continue
    for name in re.findall(r'^export\s+(?:async\s+)?(?:function\*?|class|const|let)\s+([\w$]+)', t, re.M):
        prod=[g for g,u in src.items() if g!=f and not str(g).startswith('tests') and re.search(r'\b%s\b'%re.escape(name),u)]
        tst=[g for g,u in src.items() if str(g).startswith('tests') and re.search(r'\b%s\b'%re.escape(name),u)]
        inner=len(re.findall(r'\b%s\b'%re.escape(name),t))
        if not prod: print(f'{f}\t{name}\tusi_interni={inner-1}\tfile_test={len(tst)}')
