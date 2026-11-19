"""Screenshots do painel contra a API REAL (com simulador ao vivo).
Uso: python3 scripts/screenshots-real.py [base_url] [email] [senha]
Sem email/senha, le apps/api/.demo-credentials.json (usuario owner).
--fase2: so as telas da Fase 2 (WhatsApp, modelos, bonus, reguas, campanhas, conversas, equipes, seguranca, testes gratis)
em screenshots/real/fase2/."""
import json, os, sys
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(__file__)
BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3000"
if len(sys.argv) > 3:
    EMAIL, PASSWORD = sys.argv[2], sys.argv[3]
else:
    creds = json.load(open(os.path.join(HERE, "..", "..", "api", ".demo-credentials.json")))
    owner = next(u for u in creds["users"] if u["role"] == "owner")
    EMAIL, PASSWORD = owner["email"], owner["password"]
OUT = os.path.join(HERE, "..", "screenshots", "real")
os.makedirs(OUT, exist_ok=True)
ONLY_F2 = "--fase2" in sys.argv
F2_OUT = os.path.join(OUT, "fase2")
os.makedirs(F2_OUT, exist_ok=True)
F2_PAGES = [
    ("whatsapp", "/whatsapp", None), ("modelos", "/whatsapp", "tab1"), ("bonus", "/bonuses", None),
    ("reguas", "/journeys", None), ("reguas-editor", "/journeys", "edit"), ("reguas-prontas", "/journeys", "tab1"),
    ("campanhas", "/campaigns", None), ("campanhas-nova", "/campaigns?temperature=frio", None),
    ("conversas", "/inbox", "conv"), ("equipes", "/teams", None), ("seguranca", "/settings?tab=security", None),
    ("testes-gratis", "/trials", None),
]
PAGES = [("dashboard", "/"), ("kanban", "/board"), ("lista", "/board?view=list"), ("integracoes", "/integrations"), ("config", "/settings")]


def run(p, locale, device):
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    vp = {"width": 1440, "height": 900} if device == "desktop" else {"width": 390, "height": 844}
    ctx = browser.new_context(viewport=vp, device_scale_factor=1 if device == "desktop" else 2, is_mobile=device != "desktop", has_touch=device != "desktop")
    ctx.add_cookies([{"name": "NEXT_LOCALE", "value": locale, "url": BASE}])
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(BASE + "/login")
    page.wait_for_selector("form")
    page.fill("input[type=email]", EMAIL)
    page.fill("input[type=password]", PASSWORD)
    page.click("form button[type=submit]")
    page.wait_for_url(BASE + "/", timeout=20000)
    if ONLY_F2:
        for name, path, action in F2_PAGES:
            page.goto(BASE + path)
            page.wait_for_timeout(3500)
            if action == "tab1":
                page.locator("main [role=tab]").nth(1).click()
            elif action == "edit":
                page.locator("main .card button.btn-ghost").first.click()
            elif action == "conv":
                page.locator("main .card .overflow-y-auto > button").first.click()
            if action:
                page.wait_for_timeout(1500)
            full = action not in ("edit", "conv") and "temperature=" not in path
            page.screenshot(path=f"{F2_OUT}/{device}-{locale}-{name}.png", full_page=full)
        browser.close()
        return errors
    for name, path in PAGES:
        page.goto(BASE + path)
        page.wait_for_timeout(4000 if name != "kanban" else 8000)
        page.screenshot(path=f"{OUT}/{device}-{locale}-{name}.png", full_page=name not in ("kanban",))
    # ao vivo: duas fotos do Kanban com 20 s de intervalo (cards mudando de coluna)
    page.goto(BASE + "/board")
    page.wait_for_timeout(6000)
    page.screenshot(path=f"{OUT}/{device}-{locale}-kanban-ao-vivo-1.png")
    page.wait_for_timeout(20000)
    page.screenshot(path=f"{OUT}/{device}-{locale}-kanban-ao-vivo-2.png")
    cards = page.locator("[data-player-card]")
    if cards.count() == 0:
        cards = page.locator("section [role=button]")
    if cards.count() > 0:
        cards.nth(min(3, cards.count() - 1)).click()
        page.wait_for_timeout(2500)
        page.screenshot(path=f"{OUT}/{device}-{locale}-ficha.png")
    browser.close()
    return errors


with sync_playwright() as p:
    combos = [("desktop", "pt-BR"), ("desktop", "zh-CN"), ("mobile", "pt-BR")]
    for device, locale in combos:
        errs = run(p, locale, device)
        print(device, locale, "erros:", errs[:8])
