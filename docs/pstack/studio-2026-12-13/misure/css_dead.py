import re, sys, pathlib
root = pathlib.Path(sys.argv[1])
css_path = root / sys.argv[2]
css = css_path.read_text()
css_nocomment = re.sub(r'/\*.*?\*/', '', css, flags=re.S)
classes = sorted(set(re.findall(r'\.([a-zA-Z][\w-]*)', re.sub(r'url\([^)]*\)', '', css_nocomment))))
# drop numbers like .5s
classes = [c for c in classes if not re.match(r'^\d', c)]
corpus = ''
for p in list((root/'ui').glob('*.html')) + list((root/'ui').glob('*.js')):
    corpus += p.read_text()
dead = [c for c in classes if not re.search(r'(?<![\w-])' + re.escape(c) + r'(?![\w-])', corpus)]
print(f'{css_path.name}: {len(classes)} class selectors, {len(dead)} never referenced in ui/*.html|js')
print(' '.join(dead))
