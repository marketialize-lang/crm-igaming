"""Extrai os textos visíveis do index.html (pt-BR) para tradução: nós de texto, atributos de leitura e textos dentro dos scripts."""
import re, json, sys
from html.parser import HTMLParser
src = open(sys.argv[1], encoding='utf-8').read()
out = []
class P(HTMLParser):
    def __init__(s): super().__init__(convert_charrefs=False); s.stack = []
    def handle_starttag(s, t, a):
        s.stack.append(t)
        for k, v in a:
            if k in ('aria-label', 'title', 'alt', 'placeholder', 'data-nota', 'data-txt') or (t == 'meta' and k == 'content' and dict(a).get('name') in ('description',) ) or (t=='meta' and k=='content' and dict(a).get('property','').startswith('og:') and dict(a).get('property')!='og:image'):
                if v and re.search(r'[A-Za-zÀ-ú]{2}', v): out.append(v)
    def handle_endtag(s, t):
        while s.stack and s.stack.pop() != t: pass
    def handle_data(s, d):
        cur = s.stack[-1] if s.stack else ''
        if cur == 'style': return
        if cur == 'script':
            for m in re.finditer(r"'((?:[^'\\\n]|\\.)*)'", d):
                v = m.group(1)
                if re.search(r'[a-zà-ú]{3}', v) and (' ' in v or re.search(r'[à-úÀ-Ú]', v)) and not re.search(r'[{};]|^\.|=|px|rgba|cubic|translate|data-|querySelector|\.mt-|<(?!b>|/b>|br>|small>|/small>|span|/span|code|/code|i |/i>|em>|/em>|u>|/u>)', v):
                    out.append(v)
                elif re.search(r'[a-zà-ú]{3}', v) and re.search(r'<(b|span|small|code|em)', v) and ' ' in v and not re.search(r'[{};=]', v):
                    out.append(v)
            return
        t = d.strip()
        if t and re.search(r'[A-Za-zÀ-ú]{2}', t): out.append(re.sub(r'\s+', ' ', t))
P().feed(src)
seen = []; [seen.append(x) for x in out if x not in seen]
json.dump(seen, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
print(len(seen), sum(len(x.split()) for x in seen))
