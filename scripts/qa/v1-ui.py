"""QA v1: percorre as telas com a API real (build de producao), tira screenshots e registra erros de console/rede.
Uso: python3 -I scripts/qa/v1-ui.py [base_url]  (saida: apps/web/screenshots/v1/ e /tmp/qa/ui-report.json)"""
import sys, os, json, re
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3000"
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "apps/web/screenshots/v1")
cred = json.load(open(os.path.join(ROOT, "apps/api/.demo-credentials.json")))
OWNER = next(u for u in cred["users"] if u["role"] == "owner")
os.makedirs(OUT, exist_ok=True)

MONEY_TABS = ["conc", "bonus", "pay", "wd", "cohort", "rg", "alerts"]
# (nome, caminho, acao)
PT = [
    ("01-dashboard", "/", None), ("02-kanban", "/board", None), ("03-lista", "/board?view=list", None),
    ("04-ficha-jogador", "/board?view=list", "ficha"), ("05-integracoes", "/integrations", None),
    ("06-configuracoes", "/settings", None), ("07-usuarios", "/users", None), ("08-whatsapp", "/whatsapp", None),
    ("09-modelos", "/whatsapp", "tab1"), ("10-bonus", "/bonuses", None), ("11-reguas", "/journeys", None),
    ("12-campanhas", "/campaigns", None), ("13-conversas", "/inbox", "conv"), ("14-equipes", "/teams", None),
    ("15-influenciadores", "/influencers", None), ("16-extratos", "/commissions", None),
    ("17-pixel", "/settings?tab=pixel", None), ("18-fila-do-dia", "/queue", None),
] + [(f"19-dinheiro-{i+1}-{k}", "/money", f"money:{k}") for i, k in enumerate(MONEY_TABS)] + [
    ("20-relatorio-diario", "/reports", None), ("21-comissao-equipe", "/team-commission", None),
]
ZH = [("01-dashboard", "/", None), ("02-kanban", "/board", None)] + [(f"19-dinheiro-{i+1}-{k}", "/money", f"money:{k}") for i, k in enumerate(MONEY_TABS)]

report = []

def act(page, a):
    if not a: return
    if a == "tab1": page.locator("main [role=tab]").nth(1).click()
    elif a == "conv":
        if page.locator("main .card .overflow-y-auto > button").count(): page.locator("main .card .overflow-y-auto > button").first.click()
    elif a == "ficha":
        loc = page.locator("main table tbody tr")
        if not loc.count(): loc = page.locator("main button:has-text('+57')")
        loc.first.click()
    elif a.startswith("money:"):
        i = MONEY_TABS.index(a.split(":")[1])
        page.locator("main .border-b button").nth(i).click()
    page.wait_for_timeout(1200)

def run(p, locale, pages, suffix):
    br = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    ctx = br.new_context(viewport={"width": 1440, "height": 900})
    ctx.add_cookies([{"name": "NEXT_LOCALE", "value": locale, "url": BASE}])
    page = ctx.new_page()
    cur = {"errs": [], "http": []}
    page.on("pageerror", lambda e: cur["errs"].append("pageerror: " + str(e)[:200]))
    page.on("console", lambda m: m.type == "error" and cur["errs"].append(m.text[:200]))
    page.on("response", lambda r: r.status >= 400 and "/api/" in r.url and cur["http"].append(f"{r.status} {r.request.method} {r.url.split('3000')[-1][:90]}"))
    page.goto(BASE + "/login"); page.fill("#email", OWNER["email"]); page.fill("#password", OWNER["password"])
    page.click("button[type=submit]"); page.wait_for_timeout(2500)
    if page.locator("#pw-current").count():
        new = OWNER["password"] + "Aa1!x"
        page.fill("#pw-current", OWNER["password"]); page.fill("#pw-next", new); page.fill("#pw-confirm", new)
        page.click("button[type=submit]"); page.wait_for_timeout(3000)
        if page.locator("#email").count():
            page.fill("#email", OWNER["email"]); page.fill("#password", new); page.click("button[type=submit]"); page.wait_for_timeout(2500)
        report.append({"nota": "troca de senha exigida e feita"})
    # selecionar Casa Colômbia
    page.locator("button:has(svg.lucide-building-2)").first.click()
    page.locator("div.absolute.z-50 button:has-text('Casa Colômbia')").first.click(); page.wait_for_timeout(1500)
    for name, path, a in pages:
        cur["errs"].clear(); cur["http"].clear()
        try:
            page.goto(BASE + path, wait_until="domcontentloaded"); page.wait_for_timeout(3500)
            act(page, a)
            txt = page.locator("main").inner_text()
            page.screenshot(path=f"{OUT}/{name}-{suffix}.png", full_page=True)
            report.append({"tela": name, "loc": suffix, "len": len(txt), "errs": list(cur["errs"]), "http": list(cur["http"]),
                           "url": page.url.replace(BASE, ""), "head": txt[:160].replace("\n", " | ")})
        except Exception as e:
            report.append({"tela": name, "loc": suffix, "falha": str(e)[:200]})
    br.close()

with sync_playwright() as p:
    run(p, "pt-BR", PT, "pt")
    run(p, "zh-CN", ZH, "zh")
json.dump(report, open("/tmp/qa/ui-report.json", "w"), ensure_ascii=False, indent=1)
for r in report: print(json.dumps(r, ensure_ascii=False)[:420])
