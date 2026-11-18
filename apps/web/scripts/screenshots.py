"""Tira screenshots do painel (modo mock) em desktop/celular e pt/中文.
Uso: python3 scripts/screenshots.py [base_url]"""
import sys, os
from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3000"
OUT = os.path.join(os.path.dirname(__file__), "..", "screenshots")
os.makedirs(OUT, exist_ok=True)
PAGES = [("dashboard", "/"), ("kanban", "/board"), ("lista", "/board?view=list"), ("integracoes", "/integrations"), ("config", "/settings"), ("usuarios", "/users")]

def run(p, locale, device):
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    vp = {"width": 1440, "height": 900} if device == "desktop" else {"width": 390, "height": 844}
    ctx = browser.new_context(viewport=vp, device_scale_factor=1 if device == "desktop" else 2, is_mobile=device != "desktop", has_touch=device != "desktop")
    ctx.add_cookies([{"name": "NEXT_LOCALE", "value": locale, "url": BASE}])
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: m.type == "error" and errors.append(m.text))
    page.goto(BASE + "/login")
    page.wait_for_selector("form")
    page.screenshot(path=f"{OUT}/{device}-{locale}-login.png")
    page.click("button[type=submit], form button.btn-primary")
    page.wait_for_url(BASE + "/")
    for name, path in PAGES:
        page.goto(BASE + path)
        page.wait_for_timeout(2500 if name != "kanban" else 6000)
        page.screenshot(path=f"{OUT}/{device}-{locale}-{name}.png", full_page=name not in ("kanban",))
    # ficha do jogador aberta a partir do Kanban
    page.goto(BASE + "/board")
    page.wait_for_timeout(2500)
    page.locator("section").nth(3).locator("[role=button]").first.click()
    page.wait_for_timeout(1500)
    page.screenshot(path=f"{OUT}/{device}-{locale}-ficha.png")
    browser.close()
    return errors

with sync_playwright() as p:
    for device in ("desktop", "mobile"):
        for locale in ("pt-BR", "zh-CN"):
            errs = run(p, locale, device)
            print(device, locale, "erros:", errs[:5])
