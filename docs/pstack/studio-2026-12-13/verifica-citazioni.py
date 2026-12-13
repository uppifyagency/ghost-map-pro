#!/usr/bin/env python3
"""Giudice meccanico: ogni riga-proposta nei rapporti d'area cita path:riga e un frammento testuale.
Il frammento deve trovarsi nel sorgente entro +-5 righe. Uso: python3 docs/pstack/studio-2026-12-13/verifica-citazioni.py [file...]"""
import re, sys, pathlib, glob
files = sys.argv[1:] or sorted(glob.glob('docs/pstack/studio-2026-12-13/aree/*.md')) + glob.glob('docs/pstack/studio-2026-12-13/STUDIO.md')
ROW = re.compile(r'^- \[([SOMR]\d+)\]\s*\|(.+)$')
norm = lambda s: re.sub(r'\s+', ' ', s).strip()
bad = ok = 0
for f in files:
    for n, line in enumerate(pathlib.Path(f).read_text().split('\n'), 1):
        m = ROW.match(line)
        if not m: continue
        cells = [c.strip() for c in m.group(2).split(' | ')]
        ref = next((c for c in cells if re.match(r'^[\w./-]+\.(js|mjs|html|css|json|md):\d+$', c)), None)
        quote = next((c[1:-1] for c in cells if c.startswith('`') and c.endswith('`') and len(c) > 6), None)
        if not ref or not quote:
            print(f'FORMATO {f}:{n} {m.group(1)} manca riferimento o frammento'); bad += 1; continue
        path, ln = ref.rsplit(':', 1); ln = int(ln); p = pathlib.Path(path)
        if not p.exists(): print(f'ASSENTE {f}:{n} {m.group(1)} {path}'); bad += 1; continue
        src = p.read_text(errors='ignore').split('\n')
        win = norm(' '.join(src[max(0, ln-6):ln+5]))
        if norm(quote) in win: ok += 1
        else: print(f'NON TROVATO {f}:{n} {m.group(1)} {ref} `{quote[:70]}`'); bad += 1
print(f'citazioni verificate={ok} fallite={bad}')
sys.exit(1 if bad else 0)
