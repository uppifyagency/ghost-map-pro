import re, sys, pathlib
root = pathlib.Path(sys.argv[1])
css = (root / sys.argv[2]).read_text()
corpus = ''.join(p.read_text() for p in list((root/'ui').glob('*.html')) + list((root/'ui').glob('*.js')))
def used(c):
    return re.search(r'(?<![\w-])' + re.escape(c) + r'(?![\w-])', corpus) is not None
src = re.sub(r'/\*.*?\*/', lambda m: '\n' * m.group(0).count('\n'), css, flags=re.S)
# naive top-level and @media-nested rule walk
dead_lines = 0; total_rules = 0; dead_rules = 0
for m in re.finditer(r'([^{}]+)\{([^{}]*)\}', src):
    sel = m.group(1).strip()
    if sel.startswith('@') or re.match(r'^(from|to|\d+%)', sel):
        continue
    total_rules += 1
    parts = [s.strip() for s in sel.split(',')]
    def part_dead(s):
        cs = re.findall(r'\.([a-zA-Z][\w-]*)', s)
        return bool(cs) and any(not used(c) for c in cs)
    if all(part_dead(p) for p in parts):
        dead_rules += 1
        dead_lines += m.group(0).count('\n') + 1
print(f'{sys.argv[2]}: rules={total_rules} dead_rules={dead_rules} approx_dead_lines={dead_lines}')
