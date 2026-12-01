"""Gera a VSL em HTML: site/vsl/<idioma>/capN.html + capN.mp3 + assets.
Uso: python3 vsl-src/build.py [--audio DIR_COM_capN/<lang>/vo.wav] [caps...]
A narração masterizada fica fora do repositório; o timing.json de cada capítulo fica em vsl-src/timing/."""
import json, os, re, shutil, subprocess, sys
from pathlib import Path
SRC = Path(__file__).resolve().parent
SITE = SRC.parent / 'site' / 'vsl'
args = sys.argv[1:]
AUDIO = None
if '--audio' in args:
    i = args.index('--audio'); AUDIO = Path(args[i + 1]); del args[i:i + 2]
CAPS = args or ['cap1', 'cap2', 'cap3', 'cap4']
LANGS = {'pt': ('pt-BR', 'pt-BR', 'US$ '), 'en': ('en', 'en-US', '$'), 'zh': ('zh-CN', 'zh-CN', '$'), 'es': ('es', 'es-ES', 'US$ ')}
COMMON = json.load(open(SRC / 'strings' / 'common.json', encoding='utf-8'))
base = open(SRC / 'base.html', encoding='utf-8').read()
shutil.copytree(SRC / 'assets', SITE / 'assets', dirs_exist_ok=True)
for cap in CAPS:
    raw = open(SRC / 'caps' / f'{cap}.html', encoding='utf-8').read()
    part = dict(re.findall(r'<!--(STYLE|WORLD|SCRIPT)-->\n(.*?)(?=\n<!--(?:STYLE|WORLD|SCRIPT)-->|\Z)', raw, re.S))
    STR = json.load(open(SRC / 'strings' / f'{cap}.json', encoding='utf-8'))
    n = cap[-1]
    for lang, (hl, loc, cur) in LANGS.items():
        tj = SRC / 'timing' / lang / f'{cap}.json'
        if AUDIO:
            tj.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy(AUDIO / cap / lang / 'timing.json', tj)
        tim = json.load(open(tj, encoding='utf-8'))
        subs = [[s['text'] for s in p['sentences']] for p in tim['paragraphs']]
        def fill(t):
            return re.sub(r'\{\{(\w+)\}\}', lambda m: (STR.get(m.group(1)) or COMMON[m.group(1)])[lang], t)
        ex = '' if '_NOEX' in STR else f'<div id="exmark">{COMMON["EXMARK"][lang]}</div>'
        h = base
        for k, v in {'__STYLE__': part.get('STYLE', ''), '__WORLD__': fill(part['WORLD']), '__SCRIPT__': fill(part['SCRIPT']),
                     '__CHAPNAME__': STR['CHAPNAME'][lang], '__CHAPNUM__': '0' + n, '__EXMARK__': ex,
                     '__ZHFONT__': '<link href="https://fonts.googleapis.com/css2?family=Noto+Sans+SC:wght@500;700;900&display=swap" rel="stylesheet">' if lang == 'zh' else '',
                     '__TIMING__': json.dumps(tim, ensure_ascii=False), '__SUBS__': json.dumps(subs, ensure_ascii=False),
                     '__LOC__': loc, '__CUR__': cur, '__LANG__': hl, '__VO__': f'{cap}.mp3'}.items():
            h = h.replace(k, v)
        left = re.findall(r'\{\{\w+\}\}|__[A-Z]+__', h)
        assert not left, (cap, lang, left[:5])
        d = SITE / lang; d.mkdir(parents=True, exist_ok=True)
        open(d / f'{cap}.html', 'w', encoding='utf-8').write(h)
        if AUDIO:
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(AUDIO / cap / lang / 'vo.wav'), '-ac', '1', '-b:a', '112k', str(d / f'{cap}.mp3')], check=True)
        print('ok', lang, cap, tim['duration'])
