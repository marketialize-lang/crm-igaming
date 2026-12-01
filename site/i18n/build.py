"""Gera site/en, site/zh e site/es a partir do site/index.html (pt-BR).
Uso: python3 site/i18n/build.py   (rode de novo sempre que mudar o index.html; textos novos aparecem no aviso de pendências)
Fonte das traduções: source.json (textos pt extraídos por extract.py, por índice) + tr_a/b/c.py (idx -> en, zh, es) + extra.py (pt -> traduções)."""
import json, re, os, sys, importlib.util
H = os.path.dirname(os.path.abspath(__file__)); SITE = os.path.dirname(H)
def load(n):
    sp = importlib.util.spec_from_file_location(n, os.path.join(H, n + '.py')); m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m); return m
src = json.load(open(os.path.join(H, 'source.json'), encoding='utf-8'))
T = {}; [T.update(load(n).T) for n in ('tr_a', 'tr_b', 'tr_c')]
X = load('extra')
LANGS = [('en', 0, 'en', 'en-US'), ('zh', 1, 'zh-CN', 'zh-CN'), ('es', 2, 'es', 'es-ES')]
html = open(os.path.join(SITE, 'index.html'), encoding='utf-8').read()
def norm(t): return re.sub(r'\s+', ' ', t).strip()
for code, k, lang, loc in LANGS:
    M = {src[i]: v[k] for i, v in T.items() if i < len(src) and v[k] != src[i]}
    M.update({p: v[k] for p, v in X.EXTRA.items()})
    # página em US$ desde 01/12/2026 (Brasil fora dos exemplos): as traduções antigas em R$ valem também para US$
    M.update({a.replace('R$', 'US$'): b.replace('R$', 'US$') for a, b in list(M.items()) if 'R$' in a})
    s = html
    for a, b in X.RAW.get(code, []):
        if a in s: s = s.replace(a, b)
        else: print('[' + code + '] trecho bruto não encontrado:', a[:60])
    used = set()
    def tx(m):  # nós de texto
        raw = m.group(1); t = norm(raw)
        if t in M:
            used.add(t); lead = raw[:len(raw) - len(raw.lstrip())]; trail = raw[len(raw.rstrip()):]
            return '>' + lead + M[t] + trail + '<'
        return m.group(0)
    def attr(m):
        v = m.group(2)
        if v in M: used.add(v); return m.group(1) + '="' + M[v].replace('"', '&quot;') + '"'
        return m.group(0)
    def js(m):
        v = m.group(1)
        if v in M: used.add(v); return "'" + M[v].replace("'", "\\'") + "'"
        return m.group(0)
    parts = re.split(r'(<script\b[^>]*>.*?</script>|<style\b[^>]*>.*?</style>)', s, flags=re.S)
    out = []
    for p in parts:
        if p.startswith('<style'): out.append(p); continue
        if p.startswith('<script'):
            p = re.sub(r"'((?:[^'\\\n]|\\.)*)'", js, p); p = re.sub(r'>([^<>]+)<', tx, p); p = p.replace("'pt-BR'", "'" + loc + "'"); out.append(p); continue
        p = re.sub(r'(\b(?:aria-label|title|alt|placeholder|data-nota|data-txt|data-pais|content))="([^"]*)"', attr, p)
        p = re.sub(r'>([^<>]+)<', tx, p); out.append(p)
    s = ''.join(out)
    s = s.replace('<html lang="pt-BR">', '<html lang="' + lang + '">', 1)
    # links relativos: a página fica uma pasta abaixo
    s = re.sub(r'(href|src)="(?!https?:|#|/|data:|mailto:|\.\./)(\./)?([^"]*)"', lambda m: m.group(1) + '="../' + m.group(3) + '"', s)
    s = s.replace('href="../" hreflang="pt-BR" lang="pt-BR" aria-current="true"', 'href="../" hreflang="pt-BR" lang="pt-BR"')
    s = s.replace('href="../' + code + '/" hreflang="' + lang + '" lang="' + lang + '"', 'href="../' + code + '/" hreflang="' + lang + '" lang="' + lang + '" aria-current="true"')
    s = s.replace('aria-label="Idioma"', 'aria-label="' + {'en': 'Language', 'zh': '语言', 'es': 'Idioma'}[code] + '"')
    if code == 'zh':
        s = s.replace('family=Noto+Sans+SC:wght@700;900', 'family=Noto+Sans+SC:wght@400;500;700;900', 1)
        s = s.replace('</style>', 'html[lang=zh-CN] body{font-family:"Inter Tight","Noto Sans SC",sans-serif}html[lang=zh-CN] h1,html[lang=zh-CN] h2{letter-spacing:-.02em!important;line-height:1.05!important}html[lang=zh-CN] h3,html[lang=zh-CN] b{letter-spacing:0}\n</style>', 1)
    os.makedirs(os.path.join(SITE, code), exist_ok=True)
    open(os.path.join(SITE, code, 'index.html'), 'w', encoding='utf-8').write(s)
    falta = [t for t in M if t not in used and len(t) > 2]
    print(code, 'ok ·', len(used), 'textos trocados ·', len(falta), 'sem uso')
    if '-v' in sys.argv: [print('   sem uso:', f[:70]) for f in falta]
