"""Monta um video tutorial (mp4 + legenda WebVTT) a partir do roteiro, dos prints e de voz sintetica.

Uso: python3 -I -W ignore scripts/tutorials/render.py <roteiro.json> <locale> <prints_dir> <saida_dir>
  prints_dir: scene-<i>.jpg gerados por capture.py (cenas "screen").
  saida_dir:  recebe <locale>.mp4 e <locale>.vtt (ex.: apps/web/public/tutorials/<id>/).

Voz (offline, uso comercial liberado), a mesma da VSL:
  pt-BR: Piper pt_BR-jeff-medium · es: Piper es_MX-ald-medium   ($PIPER_DIR, padrao /home/claude/tts2)
  en: Kokoro am_michael · zh-CN: Kokoro zm_yunjian (fonemas do misaki)  ($TTS_DIR, padrao /home/claude/tts)
Tratamento: filtro de ruido RNNoise ($RNN_MODEL, opcional), corte do chiado, EQ, compressor e volume padrao.
"""
import sys, os, json, re, subprocess, html, shutil, tempfile
import numpy as np
import soundfile as sf

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
TTS_DIR = os.environ.get("TTS_DIR", "/home/claude/tts")
W, H, FPS, SR = 1920, 1080, 30, 24000
ENC = ["-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-tune", "stillimage", "-pix_fmt", "yuv420p", "-r", str(FPS)]
PIPER_DIR = os.environ.get("PIPER_DIR", "/home/claude/tts2")
RNN_MODEL = os.environ.get("RNN_MODEL", "/home/claude/vsl/jeff/cb.rnnn")
VOICE = {"pt-BR": ("piper", "vits-piper-pt_BR-jeff-medium/pt_BR-jeff-medium.onnx", 1.04),
         "en": ("kokoro", "am_michael", 1.0), "zh-CN": ("kokoro", "zm_yunjian", 1.0),
         "es": ("piper", "vits-piper-es_MX-ald-medium/es_MX-ald-medium.onnx", 1.0)}
_piper = {}
LEAD, GAP, TAIL, FADE = 0.45, 0.28, 0.7, 0.25
TIPS_HEAD = {"pt-BR": "Dicas", "en": "Tips", "zh-CN": "小贴士", "es": "Consejos"}
WHY_HEAD = {"pt-BR": "Por que usar", "en": "Why use it", "zh-CN": "为什么要用", "es": "Por qué usarlo"}
STEPS_HEAD = {"pt-BR": "Passo a passo", "en": "Step by step", "zh-CN": "操作步骤", "es": "Paso a paso"}
WHERE = {"pt-BR": "Onde fica", "en": "Where", "zh-CN": "位置", "es": "Dónde está"}
CHIP = {"pt-BR": "Tutorial", "en": "Tutorial", "zh-CN": "教程", "es": "Tutorial"}

_kokoro = None
_g2p = None


def tts(text, locale):
    global _kokoro, _g2p
    eng, voice, speed = VOICE[locale]
    if eng == "piper":
        from piper import PiperVoice, SynthesisConfig
        from scipy.signal import resample_poly
        if locale not in _piper:
            _piper[locale] = PiperVoice.load(os.path.join(PIPER_DIR, voice))
        v = _piper[locale]
        cfg = SynthesisConfig(length_scale=speed, noise_scale=0.55, noise_w_scale=0.7)
        a = np.concatenate([c.audio_float_array for c in v.synthesize(text, cfg)]).astype(np.float32)
        sr = v.config.sample_rate
        if sr != SR:
            from math import gcd
            g = gcd(SR, sr); a = resample_poly(a, SR // g, sr // g).astype(np.float32)
        return a
    from kokoro_onnx import Kokoro
    if _kokoro is None:
        _kokoro = Kokoro(os.path.join(TTS_DIR, "kokoro.onnx"), os.path.join(TTS_DIR, "voices.bin"))
    if locale == "zh-CN":
        if _g2p is None:
            from misaki import zh
            _g2p = zh.ZHG2P()
        r = _g2p(text)
        ph = r if isinstance(r, str) else r[0]
        s, sr = _kokoro.create(ph, voice=voice, speed=speed, is_phonemes=True)
    else:
        s, sr = _kokoro.create(text, voice=voice, speed=speed, lang="en-us")
    assert sr == SR, sr
    return np.asarray(s, dtype=np.float32)


def master_chain(locale):
    """Mesmo tratamento da narracao da VSL: tira chiado, encorpa e padroniza o volume."""
    lp = 7000 if VOICE[locale][0] == "piper" else 9500
    rnn = f"arnndn=m={RNN_MODEL}:mix=1," if os.path.exists(RNN_MODEL) else "afftdn=nf=-45:nr=10,"
    return ("aresample=48000,highpass=f=70," + rnn + f"lowpass=f={lp}:p=2,"
            "equalizer=f=120:t=q:w=0.9:g=3,equalizer=f=450:t=q:w=1.2:g=-3,equalizer=f=2500:t=q:w=1.4:g=1.5,"
            "deesser=i=0.5,agate=threshold=0.012:ratio=4:attack=3:release=80:range=0.06,"
            "acompressor=threshold=-20dB:ratio=2.5:attack=8:release=100:makeup=1,loudnorm=I=-16:TP=-1.5:LRA=8")


def sentences(text, locale):
    text = text.strip()
    if locale == "zh-CN":
        parts = re.findall(r"[^。！？!?]+[。！？!?]*", text)
    else:
        parts = re.split(r"(?<=[.!?])\s+", text)
    return [p.strip() for p in parts if p.strip()]


def fmt(t):
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3_600_000); m, ms = divmod(ms, 60_000); s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def card_html(kind, locale, title, summary=None, bullets=None, step=None, code=None):
    bebas = os.path.join(ROOT, "apps/web/node_modules/@fontsource/bebas-neue/files/bebas-neue-latin-400-normal.woff2")
    ingot = os.path.join(ROOT, "apps/web/public/brand/ingot-560.png")
    import base64
    ingot_uri = "data:image/png;base64," + base64.b64encode(open(ingot, "rb").read()).decode()
    brand = (f"<div class=brand><img src='{ingot_uri}'><span class=bn>CAI<b>YUAN</b></span><span class=bz>财源</span></div>")
    zh = locale == "zh-CN"
    head_font = "'Noto Sans CJK SC', sans-serif" if zh else "'Bebas', 'Anton', sans-serif"
    head_weight = 900 if zh else 400
    body = ""
    if kind == "title":
        body = f"""<div class=chip>{CHIP[locale]}</div>
<h1>{html.escape(title)}</h1><p class=sum>{html.escape(summary or '')}</p>"""
    elif kind == "why":
        body = f"""<div class=chip>{html.escape(title)}</div><h1 class=small>{WHY_HEAD[locale]}</h1><p class=sum>{html.escape(summary or '')}</p>""" + (f"<p class=where><b>{WHERE[locale]}</b> {html.escape(step)}</p>" if step else "")
    elif kind == "steps":
        lis = "".join(f"<li><span class=n>{i+1}</span><span>{html.escape(b)}</span></li>" for i, b in enumerate(bullets or []))
        body = f"""<div class=chip>{html.escape(title)}</div><h1 class=small>{STEPS_HEAD[locale]}</h1><ul class=compact>{lis}</ul>"""
    elif kind == "code":
        rows = []
        for ln in code or []:
            e = html.escape(ln)
            if ln.startswith("#"): cls = "cm"
            elif ln.startswith("$ "): cls = "cmd"; e = "<b>$</b> " + html.escape(ln[2:])
            else: cls = "out"
            rows.append(f"<div class={cls}>{e or '&nbsp;'}</div>")
        longest = max([len(x) for x in (code or [""])] + [1])
        fs = 34 if longest <= 76 else max(22, int(34 * 76 / longest))
        body = f"""<div class=chip>{html.escape(title)}</div><h1 class=code>{html.escape(step or '')}</h1><div class=term style="font-size:{fs}px"><div class=dots><i></i><i></i><i></i></div>{''.join(rows)}</div>"""
    else:
        lis = "".join(f"<li><span class=n>{i+1}</span><span>{html.escape(b)}</span></li>" for i, b in enumerate(bullets or []))
        body = f"""<div class=chip>{html.escape(title)}</div><h1 class=small>{TIPS_HEAD[locale]}</h1><ul>{lis}</ul>"""
    return f"""<!doctype html><html><head><meta charset=utf-8><style>
@font-face{{font-family:Bebas;src:url('file://{bebas}') format('woff2')}}
html,body{{margin:0;width:{W}px;height:{H}px;background:#0B0B0D;color:#F4F4F5;font-family:Inter,'Noto Sans CJK SC',sans-serif;overflow:hidden}}
.bg{{position:absolute;inset:0;background:radial-gradient(1200px 700px at 85% 110%,rgba(255,106,0,.28),transparent 60%),radial-gradient(900px 500px at -10% -20%,rgba(255,106,0,.10),transparent 60%)}}
.grid{{position:absolute;inset:0;background-image:linear-gradient(rgba(255,255,255,.035) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.035) 1px,transparent 1px);background-size:64px 64px}}
.wrap{{position:absolute;left:140px;right:140px;top:0;bottom:120px;display:flex;flex-direction:column;justify-content:center}}
.chip{{align-self:flex-start;border:2px solid #FF6A00;color:#FF6A00;border-radius:999px;padding:10px 26px;font-size:30px;font-weight:600;letter-spacing:.06em;text-transform:uppercase}}
h1{{font-family:{head_font};font-weight:{head_weight};color:#FF6A00;font-size:{150 if zh else 190}px;line-height:1.02;margin:36px 0 28px;letter-spacing:{'0' if zh else '.01em'}}}
h1.small{{font-size:{110 if zh else 140}px;margin:30px 0 40px}}
.sum{{font-size:46px;line-height:1.35;color:#D4D4D8;max-width:1400px;margin:0}}
ul{{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:30px}}
li{{display:flex;gap:30px;align-items:flex-start;font-size:44px;line-height:1.3;background:#16161A;border:1px solid #26262B;border-radius:18px;padding:26px 34px}}
.n{{flex:none;width:62px;height:62px;border-radius:50%;background:#FF6A00;color:#0B0B0D;font-weight:800;font-size:34px;display:flex;align-items:center;justify-content:center;margin-top:-2px}}
.where{{margin:34px 0 0;font-size:34px;color:#A1A1AA}}.where b{{color:#FF6A00;margin-right:14px;font-weight:700}}
ul.compact{{gap:16px}}ul.compact li{{font-size:{34 if zh else 32}px;padding:18px 28px;border-radius:16px}}ul.compact .n{{width:50px;height:50px;font-size:28px}}
h1.code{{font-size:{84 if zh else 110}px;margin:26px 0 30px;color:#F4F4F5}}
.term{{background:#0f0f12;border:1px solid #2a2a30;border-radius:22px;padding:30px 40px 34px;font-family:'DejaVu Sans Mono','Noto Sans Mono CJK SC',monospace;font-size:{34}px;line-height:1.55;max-width:1640px;box-shadow:0 40px 90px -40px rgba(255,106,0,.35)}}
.term .dots{{display:flex;gap:12px;margin-bottom:18px}}.term .dots i{{width:16px;height:16px;border-radius:50%;background:#3a3a40}}
.term .cmd{{color:#F4F4F5;white-space:pre-wrap;word-break:break-all}}.term .cmd b{{color:#FF6A00}}.term .cm{{color:#8b8b93;white-space:pre-wrap;word-break:break-all}}.term .out{{color:#9fe6bf;white-space:pre-wrap;word-break:break-all}}
.brand{{position:absolute;right:120px;bottom:64px;display:flex;align-items:center;gap:22px}}
.brand img{{width:130px;height:auto}}
.bn{{font-family:Anton,sans-serif;font-size:50px;letter-spacing:.03em;color:#F4F4F5}}
.bn b{{font-weight:400;color:#FF6A00}}
.bz{{font-family:'Noto Sans CJK SC',sans-serif;font-weight:900;font-size:36px;color:#FF6A00;letter-spacing:.06em;margin-top:6px}}
.bar{{position:absolute;left:0;bottom:0;height:10px;width:100%;background:linear-gradient(90deg,#FF6A00,rgba(255,106,0,0))}}
</style></head><body><div class=bg></div><div class=grid></div>{brand}<div class=wrap>{body}</div><div class=bar></div></body></html>"""


def render_cards(jobs):
    """jobs: lista de (html, caminho_jpg)."""
    if not jobs:
        return
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = br.new_page(viewport={"width": W, "height": H})
        for doc, out in jobs:
            pg.set_content(doc, wait_until="load")
            pg.evaluate("document.fonts.ready")
            pg.wait_for_timeout(150)
            pg.screenshot(path=out, type="jpeg", quality=92)
        br.close()


def encode_still(img, dur, out):
    tmp = out[:-4] + ".part.mp4"
    vf = (f"scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=0x0B0B0D,"
          f"format=yuv420p,loop=-1:1,trim=duration={dur:.3f},setpts=N/{FPS}/TB,"
          f"fade=t=in:d={FADE},fade=t=out:st={max(dur - FADE, 0):.3f}:d={FADE}")
    r = subprocess.run(["ffmpeg", "-y", "-v", "error", "-framerate", str(FPS), "-i", img, "-vf", vf, *ENC, tmp])
    if r.returncode != 0:
        raise SystemExit(f"ffmpeg falhou em {img}")
    os.replace(tmp, out)


def main():
    script_path, locale, shots, outdir = sys.argv[1:5]
    sc = json.load(open(script_path))
    cat = json.load(open(os.path.join(ROOT, "apps/web/public/tutorials/catalog.json")))
    meta = next(t for t in cat["tutorials"] if t["id"] == sc["id"])
    title, summary = meta["title"][locale], meta["summary"][locale]
    work = tempfile.mkdtemp(prefix=f"tut-{sc['id']}-{locale}-")
    os.makedirs(outdir, exist_ok=True)

    plan, cards = [], []  # plan: (imagem, narracao)
    for i, s in enumerate(sc["scenes"]):
        k = s["kind"]
        if k == "title":
            img = os.path.join(work, f"card-{i}.jpg")
            cards.append((card_html("title", locale, title, summary=summary), img))
            narr = (s.get("narration") or {}).get(locale) or (f"{title}。{summary}" if locale == "zh-CN" else f"{title}. {summary}")
        elif k == "why":
            img = os.path.join(work, f"card-{i}.jpg")
            cards.append((card_html("why", locale, title, summary=s["text"][locale], step=(s.get("where") or {}).get(locale)), img))
            narr = s["narration"][locale]
        elif k == "steps":
            img = os.path.join(work, f"card-{i}.jpg")
            cards.append((card_html("steps", locale, title, bullets=s["bullets"][locale]), img))
            narr = s["narration"][locale]
        elif k == "code":
            img = os.path.join(work, f"card-{i}.jpg")
            cards.append((card_html("code", locale, title, step=s["caption"][locale], code=s["code"].get(locale, s["code"].get("all")) if isinstance(s["code"], dict) else s["code"]), img))
            narr = s["narration"][locale]
        elif k == "tips":
            img = os.path.join(work, f"card-{i}.jpg")
            cards.append((card_html("tips", locale, title, bullets=s["bullets"][locale]), img))
            narr = s["narration"][locale]
        else:
            img = os.path.join(shots, f"scene-{i}.jpg")
            if not os.path.exists(img):
                print(f"aviso: falta {img}; cena pulada", file=sys.stderr)
                continue
            narr = s["narration"][locale]
        plan.append((img, narr))
    render_cards(cards)

    audio, cues, files, t0 = [], [], [], 0.0
    for j, (img, narr) in enumerate(plan):
        chunk = [np.zeros(int(LEAD * SR), np.float32)]
        t = t0 + LEAD
        for sent in sentences(narr, locale):
            a = tts(sent, locale)
            cues.append((t, t + len(a) / SR, sent))
            chunk += [a, np.zeros(int(GAP * SR), np.float32)]
            t += len(a) / SR + GAP
        chunk.append(np.zeros(int(TAIL * SR), np.float32))
        seg = np.concatenate(chunk)
        n = int(round(len(seg) / SR * FPS))  # alinha audio a quadros inteiros
        seg = np.pad(seg, (0, max(0, int(n / FPS * SR) - len(seg))))[: int(n / FPS * SR)]
        dur = n / FPS
        audio.append(seg)
        f = os.path.join(work, f"v{j:02d}.mp4")
        encode_still(img, dur, f)
        files.append(f)
        t0 += dur

    wav = os.path.join(work, "voz.wav")
    sf.write(wav, np.concatenate(audio), SR, subtype="FLOAT")
    lst = os.path.join(work, "list.txt")
    open(lst, "w").write("".join(f"file '{f}'\n" for f in files))
    silent = os.path.join(work, "video.mp4")
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", silent], check=True)
    final = os.path.join(outdir, f"{locale}.mp4")
    part = final[:-4] + ".part.mp4"
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-i", silent, "-i", wav, "-map", "0:v", "-map", "1:a", "-c:v", "copy",
                    "-c:a", "aac", "-b:a", "128k", "-af", master_chain(locale), "-ar", "48000",
                    "-movflags", "+faststart", "-shortest", part], check=True)
    os.replace(part, final)
    # capa (poster) do player: quadro do titulo, depois do fade
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-ss", "1.2", "-i", final, "-frames:v", "1", "-vf", "scale=1280:-2",
                    "-q:v", "4", os.path.join(outdir, f"{locale}.jpg")], check=True)
    with open(os.path.join(outdir, f"{locale}.vtt"), "w", encoding="utf-8") as v:
        v.write("WEBVTT\n\n")
        for n, (a, b, txt) in enumerate(cues, 1):
            v.write(f"{n}\n{fmt(a)} --> {fmt(b)}\n{txt}\n\n")
    shutil.rmtree(work, ignore_errors=True)
    print(f"ok {final} {t0:.1f}s")


if __name__ == "__main__":
    main()
