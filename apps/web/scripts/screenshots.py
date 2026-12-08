"""Tira screenshots do painel (modo mock) em desktop/celular e pt/中文.
Uso: python3 scripts/screenshots.py [base_url] [--novas]
  --novas  so as telas do teste gratis e da Fase 2 (em screenshots/fase2/)
Requer o painel rodando com NEXT_PUBLIC_USE_MOCKS=1."""
import sys, os
from playwright.sync_api import sync_playwright

ARGS = [a for a in sys.argv[1:] if not a.startswith("--")]
ONLY_NEW = "--novas" in sys.argv
BASE = ARGS[0] if ARGS else "http://localhost:3000"
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "screenshots")
OUT_F1 = ROOT
OUT_F2 = os.path.join(ROOT, "fase2")
os.makedirs(OUT_F2, exist_ok=True)

# Fase 1
PAGES = [("dashboard", "/"), ("kanban", "/board"), ("lista", "/board?view=list"), ("integracoes", "/integrations"), ("config", "/settings"), ("usuarios", "/users")]
# Teste gratis + Fase 2: (nome, caminho, acao opcional depois de carregar)
NEW_PAGES = [
    ("whatsapp-contas", "/whatsapp", None),
    ("whatsapp-modelos", "/whatsapp", "tab1"),
    ("whatsapp-modelo-editor", "/whatsapp", "tab1+edit"),
    ("bonus", "/bonuses", None),
    ("reguas", "/journeys", None),
    ("reguas-editor", "/journeys", "edit"),
    ("reguas-biblioteca", "/journeys", "tab1"),
    ("campanhas", "/campaigns", None),
    ("campanhas-nova", "/campaigns?temperature=frio", None),
    ("conversas", "/inbox", "conv"),
    ("equipes", "/teams", None),
    ("licenca", "/settings?tab=license", None),
    ("seguranca", "/settings?tab=security", None),
    ("testes-gratis", "/owner/trials", None),
]


def shot(page, out, device, locale, name, full=True):
    page.screenshot(path=f"{out}/{device}-{locale}-{name}.png", full_page=full)


def act(page, action):
    if not action:
        return
    for step in action.split("+"):
        if step == "tab1":
            page.locator("main [role=tab]").nth(1).click()
        elif step == "edit":
            page.locator("main .card button.btn-ghost").first.click()
        elif step == "conv":
            page.locator("main .card .overflow-y-auto > button").first.click()
        page.wait_for_timeout(900)


def run(p, locale, device):
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    vp = {"width": 1440, "height": 900} if device == "desktop" else {"width": 390, "height": 844}
    ctx = browser.new_context(viewport=vp, device_scale_factor=1 if device == "desktop" else 2, is_mobile=device != "desktop", has_touch=device != "desktop")
    ctx.add_cookies([{"name": "NEXT_LOCALE", "value": locale, "url": BASE}])
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))

    # cadastro do teste gratis (publico) e passo do codigo
    if ONLY_NEW:
        page.goto(BASE + "/signup")
        page.wait_for_selector("form")
        page.wait_for_timeout(800)
        shot(page, OUT_F2, device, locale, "cadastro")
        f = page.locator("form")
        page.fill("#su-company", "Golden Group")
        page.fill("#su-name", "Wei Zhang")
        page.fill("#su-email", "wei@golden.example")
        page.fill("#su-password", "senha-forte-123")
        for cb in f.locator("input[type=checkbox]").all():
            cb.check()
        f.locator("button[type=submit]").click()
        page.wait_for_timeout(1200)
        shot(page, OUT_F2, device, locale, "cadastro-codigo", full=False)

    page.goto(BASE + "/login?plan=trial")
    page.wait_for_selector("form")
    if not ONLY_NEW:
        page.screenshot(path=f"{OUT_F1}/{device}-{locale}-login.png")
    page.click("button[type=submit], form button.btn-primary")
    page.wait_for_url(BASE + "/")

    if not ONLY_NEW:
        for name, path in PAGES:
            page.goto(BASE + path)
            page.wait_for_timeout(2500 if name != "kanban" else 6000)
            shot(page, OUT_F1, device, locale, name, full=name not in ("kanban",))
        # ficha do jogador aberta a partir do Kanban
        page.goto(BASE + "/board")
        page.wait_for_timeout(2500)
        page.locator("section").nth(3).locator("[role=button]").first.click()
        page.wait_for_timeout(1500)
        shot(page, OUT_F1, device, locale, "ficha", full=False)

    for name, path, action in NEW_PAGES:
        page.goto(BASE + path)
        page.wait_for_timeout(2200)
        act(page, action)
        modal = action is not None and ("edit" in action) or "temperature=" in path
        shot(page, OUT_F2, device, locale, name, full=not modal and name != "conversas")

    # aba Conversa da ficha (a partir do Kanban)
    page.goto(BASE + "/board")
    page.wait_for_timeout(3000)
    page.locator("section").nth(1).locator("[role=button]").first.click()
    page.wait_for_timeout(1200)
    page.locator("aside [role=tab]").nth(1).click()
    page.wait_for_timeout(1200)
    shot(page, OUT_F2, device, locale, "ficha-conversa", full=False)

    # teste expirado: faixa vermelha + tela de opcoes (depois volta ao teste)
    page.goto(BASE + "/expired?plan=expired")
    page.wait_for_timeout(2000)
    shot(page, OUT_F2, device, locale, "expirado")
    page.goto(BASE + "/?plan=trial")
    page.wait_for_timeout(1500)
    shot(page, OUT_F2, device, locale, "faixa-teste", full=False)
    browser.close()
    return errors


with sync_playwright() as p:
    for device in ("desktop", "mobile"):
        for locale in ("pt-BR", "zh-CN"):
            errs = run(p, locale, device)
            print(device, locale, "erros:", errs[:5])
