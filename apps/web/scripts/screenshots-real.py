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
ONLY_F3 = "--fase3" in sys.argv
F3_OUT = os.path.join(OUT, "fase3")
os.makedirs(F3_OUT, exist_ok=True)
F2_OUT = os.path.join(OUT, "fase2")
os.makedirs(F2_OUT, exist_ok=True)
F2_PAGES = [
    ("whatsapp", "/whatsapp", None), ("modelos", "/whatsapp", "tab1"), ("bonus", "/bonuses", None),
    ("reguas", "/journeys", None), ("reguas-editor", "/journeys", "edit"), ("reguas-prontas", "/journeys", "tab1"),
    ("campanhas", "/campaigns", None), ("campanhas-nova", "/campaigns?temperature=frio", None),
    ("conversas", "/inbox", "conv"), ("equipes", "/teams", None), ("seguranca", "/settings?tab=security", None),
    ("testes-gratis", "/owner/trials", None),
]
PAGES = [("dashboard", "/"), ("kanban", "/board"), ("lista", "/board?view=list"), ("integracoes", "/integrations"), ("config", "/settings")]


def run_f3(page, device, locale):
    """Fase 3: influenciadores, acordos, extratos, Pixel, politica do grupo, Kanban por influenciador."""
    shot = lambda name, full=True: page.screenshot(path=f"{F3_OUT}/{device}-{locale}-{name}.png", full_page=full)
    # primeira casa do usuario (a Fase 3 trabalha por casa)
    page.evaluate("fetch('/api/v1/brands').then(r => r.json()).then(b => localStorage.setItem('crm_brand', b[0].id))")
    page.wait_for_timeout(800)
    page.goto(BASE + "/influencers"); page.wait_for_timeout(5000); shot("influenciadores-ranking")
    page.locator("main [role=tab]").nth(1).click(); page.wait_for_timeout(2500); shot("influenciadores-sem-cadastro")
    page.locator("main [role=tab]").nth(2).click(); page.wait_for_timeout(2500); shot("influenciadores-fraude")
    page.locator("main [role=tab]").nth(0).click(); page.wait_for_timeout(4000)
    page.locator("main tbody tr a").first.click(); page.wait_for_timeout(5000); shot("influenciador-pagina")
    url = page.url
    page.locator("main section button.btn-primary").nth(1).click(); page.wait_for_timeout(1500); shot("acordo-editor", False)
    page.keyboard.press("Escape"); page.wait_for_timeout(500)
    page.locator("main section button.btn-ghost").last.click(); page.wait_for_timeout(4000); shot("extrato-previa", False)
    page.keyboard.press("Escape")
    # modulo avancado sem licenca: a resposta de /plan/status vem sem influencers_advanced
    def no_adv(route):
        r = route.fetch(); body = r.json(); body["modules"] = [m for m in body.get("modules", []) if m != "influencers_advanced"]
        route.fulfill(response=r, json=body)
    page.route("**/api/v1/plan/status", no_adv)
    page.goto(url); page.wait_for_timeout(5000)
    page.locator("main section button.btn-primary").nth(1).click(); page.wait_for_timeout(1500); shot("acordo-modulo-bloqueado", False)
    page.unroute("**/api/v1/plan/status")
    page.goto(BASE + "/commissions"); page.wait_for_timeout(4000)
    chips = page.locator("main button.chip")
    if chips.count() > 1: chips.nth(1).click(); page.wait_for_timeout(4000)
    shot("extratos")
    page.locator("main tbody tr").first.click(); page.wait_for_timeout(3000); shot("extrato-pago", False)
    page.keyboard.press("Escape")
    inf_id = url.rstrip("/").split("/")[-1].split("?")[0]
    page.goto(BASE + f"/board?inf={inf_id}"); page.wait_for_timeout(6000); shot("kanban-por-influenciador", False)
    page.goto(BASE + f"/board?inf={inf_id}&sub=youtube-nov&view=list"); page.wait_for_timeout(4000); shot("lista-por-subid", False)
    page.goto(BASE + "/settings?tab=pixel"); page.wait_for_timeout(5000); shot("pixel")
    page.goto(BASE + "/settings?tab=security"); page.wait_for_timeout(3000); shot("seguranca-politica")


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
    if ONLY_F3:
        run_f3(page, device, locale)
        browser.close()
        return errors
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
    if ONLY_F3:
        combos = [("desktop", "pt-BR"), ("desktop", "zh-CN"), ("desktop", "en"), ("mobile", "pt-BR")]
    for device, locale in combos:
        errs = run(p, locale, device)
        print(device, locale, "erros:", errs[:8])
