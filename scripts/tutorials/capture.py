"""Captura de telas para os videos tutoriais.
Uso: python3 -I scripts/tutorials/capture.py <roteiro.json> <locale> <saida_dir> [base_url]
Roteiro: {"id": "...", "scenes": [{"kind":"title"} | {"kind":"screen","route":"/board","actions":[{"click":sel}|{"select":[sel,valor]}|{"wait":ms}|{"scroll":sel}],
          "highlight": sel|null, "narration": {...}} | {"kind":"tips",...}]}
Para cada cena "screen" de indice i grava <saida_dir>/scene-<i>.jpg (1920x1080, JPEG q92) e scene-<i>.json com o retangulo do destaque
({x,y,w,h} em pixels da imagem) ou null. Seletor inexistente nao falha: registra aviso e segue.
Credenciais: scripts/tutorials/demo-credentials.json (gerado por demo-up.sh). Chrome em /usr/bin/google-chrome."""
import sys
import json, os, sys
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
ORANGE = "#FF6A00"
PAD = 6          # folga entre o elemento e a moldura (px)
VIEW = {"width": 1920, "height": 1080}

# Esconde cursor, cursor de texto, indicadores/toasts de desenvolvimento do Next e barras de rolagem.
HIDE_CSS = """
*, *::before, *::after { cursor: none !important; caret-color: transparent !important; }
nextjs-portal, [data-nextjs-toast], [data-nextjs-dialog-overlay], [data-next-badge-root], #__next-build-watcher, [data-nextjs-dev-tools-button] { display: none !important; }
::-webkit-scrollbar { display: none !important; }
html { scrollbar-width: none !important; }
"""

OVERLAY_JS = """
(el, [pad, color]) => {
  document.getElementById('__tour_hl__')?.remove();
  el.scrollIntoView({block: 'center', inline: 'center', behavior: 'instant'});
  const r = el.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  let x = Math.max(0, r.left - pad), y = Math.max(0, r.top - pad);
  let x2 = Math.min(vw, r.right + pad), y2 = Math.min(vh, r.bottom + pad);
  const d = document.createElement('div');
  d.id = '__tour_hl__';
  d.style.cssText = `position:fixed;left:${x}px;top:${y}px;width:${x2-x}px;height:${y2-y}px;box-sizing:border-box;`
    + `border:4px solid ${color};border-radius:10px;box-shadow:0 0 0 3px rgba(255,106,0,.22),0 6px 22px rgba(255,106,0,.45);`
    + `pointer-events:none;z-index:2147483647;`;
  document.body.appendChild(d);
  return {x: Math.round(x), y: Math.round(y), w: Math.round(x2-x), h: Math.round(y2-y)};
}
"""


def warn(msg):
    print(f"  [aviso] {msg}", file=sys.stderr, flush=True)


def login(ctx, base, cred):
    page = ctx.new_page()
    ok = False
    for attempt in range(3):  # a 1a tentativa as vezes acontece antes da pagina hidratar
        page.goto(base + "/login", wait_until="networkidle")
        page.wait_for_timeout(800)
        page.fill("#email", cred["email"]); page.fill("#password", cred["password"])
        page.click("button[type=submit]")
        try:
            page.wait_for_url(lambda u: "/login" not in u, timeout=15000)
            ok = True
            break
        except Exception:
            warn(f"login: tentativa {attempt + 1} falhou")
    if not ok:
        print("ERRO: login falhou 3 vezes", file=sys.stderr)
        sys.exit(2)
    page.wait_for_timeout(1500)
    # casa padrao dos tutoriais (seletor de casa no cabecalho), se existir
    try:
        btn = page.locator("button:has(svg.lucide-building-2)").first
        if btn.count():
            btn.click()
            opt = page.locator("div.absolute.z-50 button:has-text('Casa Colômbia')").first
            if opt.count(): opt.click(); page.wait_for_timeout(1200)
            else: page.keyboard.press("Escape")
    except Exception as e:
        warn(f"seletor de casa: {str(e)[:80]}")
    return page


def run_actions(page, actions):
    for a in actions or []:
        try:
            if "click" in a:
                loc = page.locator(a["click"]).first
                if loc.count() == 0: warn(f"click: seletor nao encontrado: {a['click']}"); continue
                loc.scroll_into_view_if_needed(timeout=4000); loc.click(timeout=5000)
                page.wait_for_timeout(500)
            elif "select" in a:
                sel, value = a["select"]
                loc = page.locator(sel).first
                if loc.count() == 0: warn(f"select: seletor nao encontrado: {sel}"); continue
                loc.select_option(value, timeout=5000); page.wait_for_timeout(500)
            elif "wait" in a:
                page.wait_for_timeout(int(a["wait"]))
            elif "scroll" in a:
                loc = page.locator(a["scroll"]).first
                if loc.count() == 0: warn(f"scroll: seletor nao encontrado: {a['scroll']}"); continue
                loc.scroll_into_view_if_needed(timeout=4000); page.wait_for_timeout(300)
            else:
                warn(f"acao desconhecida: {a}")
        except Exception as e:
            warn(f"acao {a} falhou: {str(e)[:100]}")


def settle(page):
    try:
        page.wait_for_load_state("networkidle", timeout=15000)
    except Exception:
        warn("rede nao ficou ociosa em 15s; seguindo")
    page.wait_for_timeout(700)


def main():
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    script_path, locale, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
    cred_all = json.load(open(os.path.join(HERE, "demo-credentials.json")))
    base = (sys.argv[4] if len(sys.argv) > 4 else cred_all.get("web", "http://localhost:3000")).rstrip("/")
    owner = next(u for u in cred_all["users"] if u["role"] == "owner")
    roteiro = json.load(open(script_path))
    os.makedirs(out_dir, exist_ok=True)
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox", "--hide-scrollbars", "--force-device-scale-factor=1"])
        ctx = br.new_context(viewport=VIEW, device_scale_factor=1, locale=locale)
        ctx.add_cookies([{"name": "NEXT_LOCALE", "value": locale, "url": base}])
        ctx.add_init_script("(()=>{const add=()=>{if(document.getElementById('__tour_css__'))return;const s=document.createElement('style');s.id='__tour_css__';s.textContent=" + json.dumps(HIDE_CSS) + ";(document.head||document.documentElement).appendChild(s)};add();document.addEventListener('DOMContentLoaded',add)})()")
        page = login(ctx, base, owner)
        n = 0
        for i, sc in enumerate(roteiro.get("scenes", [])):
            if sc.get("kind") != "screen":
                continue
            print(f"cena {i}: {sc.get('route')}", flush=True)
            try:
                page.goto(base + sc["route"], wait_until="domcontentloaded")
            except Exception as e:
                warn(f"goto {sc['route']}: {str(e)[:100]}")
            settle(page)
            run_actions(page, sc.get("actions"))
            settle(page)
            rect = None
            hl = sc.get("highlight")
            if hl:
                try:
                    if page.locator(hl).count() == 0:
                        warn(f"destaque: seletor nao encontrado: {hl}")
                    else:
                        rect = page.locator(hl).first.evaluate(OVERLAY_JS, [PAD, ORANGE])
                        page.wait_for_timeout(250)
                except Exception as e:
                    warn(f"destaque falhou ({hl}): {str(e)[:100]}")
            page.screenshot(path=os.path.join(out_dir, f"scene-{i}.jpg"), type="jpeg", quality=92, full_page=False)
            json.dump(rect, open(os.path.join(out_dir, f"scene-{i}.json"), "w"))
            page.evaluate("document.getElementById('__tour_hl__')?.remove()")
            n += 1
        br.close()
    print(f"{n} cena(s) gravada(s) em {out_dir}")


if __name__ == "__main__":
    main()
