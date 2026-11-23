"""Povoa a demonstracao dos tutoriais (chamado por demo-up.sh, depois do seed e do simulador).
Uso: python3 -I scripts/tutorials/demo-provision.py
Le apps/api/.demo-credentials.json (gerado pelo seed) e grava scripts/tutorials/demo-credentials.json (senhas finais)."""
import json, os, subprocess, sys, time, urllib.request, urllib.error, http.cookiejar

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
API = os.environ.get("DEMO_API", "http://localhost:4000/api/v1")
FINAL_PASSWORD = "Demo@Tutorial2026"
CRED = json.load(open(os.path.join(ROOT, "apps/api/.demo-credentials.json")))
FAILS = []


class Sess:
    def __init__(self):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def call(self, m, p, b=None, ok=True):
        r = urllib.request.Request(API + p, method=m, data=json.dumps(b).encode() if b is not None else None,
                                   headers={"content-type": "application/json", "x-crm-request": "1"})
        try:
            x = self.op.open(r, timeout=120); t = x.read().decode()
            return x.status, (json.loads(t) if t else None)
        except urllib.error.HTTPError as e:
            t = e.read().decode()[:300]
            if ok: FAILS.append(f"{m} {p} -> {e.code} {t}"); print("  [aviso]", m, p, e.code, t[:140])
            return e.code, t


def psql(sql):
    env = dict(os.environ, PGPASSWORD="crm_owner_dev")
    tenant = CRED["tenantId"]
    out = subprocess.run(["psql", "-h", "localhost", "-U", "crm_owner", "crm_demo", "-At", "-v", "ON_ERROR_STOP=1",
                          "-c", f"select set_config('app.tenant_id','{tenant}',false)", "-c", sql],
                         capture_output=True, text=True, env=env)
    if out.returncode: FAILS.append("sql: " + out.stderr[:200]); print("  [aviso sql]", out.stderr[:200])
    return out.stdout


def step(t): print("\n== " + t, flush=True)


# ---------------------------------------------------------------- 1. senhas trocadas (dono e atendentes)
step("senhas e assistente de primeira configuracao")
users = []
for u in CRED["users"]:
    s = Sess()
    st, _ = s.call("POST", "/auth/login", {"email": u["email"], "password": u["password"]})
    if st == 200:
        s.call("POST", "/auth/password", {"currentPassword": u["password"], "newPassword": FINAL_PASSWORD})
        users.append({**u, "password": FINAL_PASSWORD})
    else:
        users.append(u)
owner = Sess()
assert owner.call("POST", "/auth/login", {"email": users[0]["email"], "password": FINAL_PASSWORD})[0] == 200, "login do dono falhou"
call = owner.call
me = call("GET", "/auth/me")[1]
call("PUT", "/onboarding", {"company": {"name": "Grupo Demo", "baseCurrency": "USD"},
                            "steps": {k: "done" for k in ["language", "brand", "apikey", "connection", "license", "whatsapp", "channels", "team"]},
                            "complete": True})
call("PATCH", "/auth/me", {"locale": "pt-BR"}, ok=False)

# licenca de demonstracao (ilimitada, todos os modulos), assinada com a chave local do demo-up.sh
inst = call("GET", "/license/installation")[1]["installationId"]
lic = subprocess.run(["node", "--experimental-strip-types", "--no-warnings", os.path.join(ROOT, "apps/api/scripts/license-sign.ts"), "sign",
                      "--key", os.path.join(ROOT, "scripts/tutorials/.demo-run/license/vendor-private.pem"), "--customer", "Grupo Demo", "--email", "dono@demo.local",
                      "--plan", "unlimited", "--lifetime", "--installation", inst,
                      "--modules", "influencers_advanced,money_layer,team_commission,ai_assist,quality,cross_brand"], capture_output=True, text=True)
if lic.returncode == 0: call("POST", "/license", {"key": lic.stdout.strip().splitlines()[-1]})
else: FAILS.append("licenca: " + lic.stderr[:200])

brands = {b["name"]: b for b in CRED["brands"]}
BR = brands["Casa Brasil"]["id"]

# ---------------------------------------------------------------- 2. canais gratis, janelas gratis e robo
step("canais gratis (e-mail, push, popup, so janelas gratis)")
for b in CRED["brands"]:
    call("PUT", f"/brands/{b['id']}/channels/email", {"enabled": True, "mode": "instance", "fromName": b["name"], "fromEmail": "no-reply@casabrasil.demo"})
    call("PUT", f"/brands/{b['id']}/channels/push", {"enabled": True, "ttlSeconds": 86400})
    call("PUT", f"/brands/{b['id']}/channels/popup", {"enabled": True, "ttlHours": 72})
# numeros simulados: limite alto e respostas frequentes (as conversas aparecem rapido)
for a in call("GET", f"/brands/{BR}/wa/accounts")[1]:
    call("PATCH", f"/wa/accounts/{a['id']}", {"dailyLimit": 5000, "simulated": {"replyRate": 0.35, "latencyMs": 300, "optOutRate": 0.02, "failRate": 0.02}}, ok=False)

# ---------------------------------------------------------------- 3. BM simulada, modelos e precos
step("BM simulada (modelos, precos, estimativa de custo)")
bm = call("POST", f"/brands/{BR}/wa/bms", {"name": "BM Casa Brasil", "wabaId": "104857392011234", "simulated": True})[1]
bmid = bm["id"]; time.sleep(3)
MT = [("boas_vindas_novo", "pt_BR", "MARKETING", "Oi {nome}! Seja bem-vindo à Casa Brasil. Faça seu primeiro depósito e ganhe bônus de boas-vindas."),
      ("sentimos_sua_falta", "pt_BR", "MARKETING", "Oi {nome}, sentimos sua falta! Volte hoje e use seu bônus exclusivo, só por tempo limitado."),
      ("promo_fim_de_semana", "pt_BR", "MARKETING", "Oi {nome}, promoção de fim de semana na Casa Brasil: depósito em dobro até domingo!"),
      ("deposito_confirmado", "pt_BR", "UTILITY", "Oi {nome}, seu depósito foi confirmado e já está na sua conta. Boa sorte!"),
      ("welcome_back", "en", "MARKETING", "Hi {nome}, we miss you! Come back today for an exclusive bonus, valid for a limited time."),
      ("huanying_huiyuan", "zh_CN", "MARKETING", "您好 {nome}，欢迎回到我们这里！今日充值即享专属奖励，限时开放。"),
      ("bonus_expirando", "pt_BR", "MARKETING", "Oi {nome}, seu bônus expira em breve. Aproveite antes que acabe!")]
tpl = {}
for n, lang, cat, body in MT:
    st, r = call("POST", f"/wa/bms/{bmid}/templates", {"name": n, "language": lang, "category": cat, "body": body, "examples": {"nome": "Maria"}})
    if st == 201: tpl[n] = r["id"]
time.sleep(3); call("POST", f"/wa/bms/{bmid}/templates/sync"); time.sleep(4)
# um modelo recusado e um em analise, para mostrar os estados
if "bonus_expirando" in tpl:
    psql(f"update wa_bm_templates set status='rejected', reason='Conteudo promocional enganoso: evite urgencia exagerada.' where id='{tpl['bonus_expirando']}'")
if "promo_fim_de_semana" in tpl:
    psql(f"update wa_bm_templates set status='pending' where id='{tpl['promo_fim_de_semana']}'")
bm_accounts = [a["id"] for a in call("GET", f"/brands/{BR}/wa/accounts")[1] if a["label"].startswith("Simulado")]

# ---------------------------------------------------------------- 4. campanhas (varias situacoes) e conversas
step("campanhas e conversas")
bonuses = call("GET", f"/brands/{BR}/bonuses", ok=False)[1]
bonus_id = bonuses[0]["id"] if isinstance(bonuses, list) and bonuses else None
msg = lambda t: {"body": {"pt-BR": t, "en": t, "zh-CN": t}, **({"bonusId": bonus_id} if bonus_id else {})}
camp = {}
for key, name, filt, text, send in [
    ("frios", "Resgate de jogadores frios", {"temperature": ["frio"], "minDeposits": 1}, "Oi {nome}, sentimos sua falta! Volte hoje e ganhe seu bônus {bonus}.", True),
    ("novos", "Boas-vindas: cadastrou e não depositou", {"temperature": ["novo"]}, "Oi {nome}, falta só o primeiro depósito para liberar seu bônus {bonus}.", True),
    ("vip", "Convite VIP: jogadores quentes", {"temperature": ["quente", "pegando_fogo"]}, "{nome}, você é VIP! Temos uma oferta exclusiva esperando por você.", True),
    ("rascunho", "Promoção de domingo (rascunho)", {"temperature": ["morno"]}, "{nome}, domingo tem depósito em dobro. Não perca!", False),
]:
    st, r = call("POST", f"/brands/{BR}/campaigns", {"name": name, "filters": filt, "message": msg(text), "controlPct": 10})
    if st in (200, 201):
        camp[key] = r["id"]
        if send: call("POST", f"/campaigns/{r['id']}/send", {})
# campanha por BM (modelo aprovado) com estimativa de custo
if "sentimos_sua_falta" in tpl and bm_accounts:
    st, r = call("POST", f"/brands/{BR}/campaigns", {"name": "BM: reativação com modelo aprovado", "filters": {"temperature": ["frio", "congelado"]},
                 "message": {}, "bm": {"bmId": bmid, "accountIds": bm_accounts, "templateId": tpl["sentimos_sua_falta"], "maxPerSecond": 10}, "controlPct": 10})
    if st in (200, 201):
        camp["bm"] = r["id"]
        call("POST", f"/campaigns/{r['id']}/estimate", {}, ok=False)
for _ in range(40):  # o simulador entrega, le e responde sozinho
    time.sleep(3)
    r = call("GET", "/wa/conversations", ok=False)[1]
    if isinstance(r, dict) and len(r.get("items", [])) >= 25: break

convs = call("GET", "/wa/conversations", ok=False)[1]
convs = convs if isinstance(convs, list) else (convs or {}).get("items", [])
agents = [u for u in users if u["role"] == "agent"]
agent_ids = [u["id"] for u in call("GET", "/users")[1] if u.get("role") == "agent"]
texts = ["Oi, queria saber como funciona o bônus", "Posso sacar o bônus?", "Meu depósito não caiu ainda", "Obrigado, vou depositar hoje!", "Qual o prazo do saque?"]
for i, c in enumerate(convs[:14]):
    cid = c["id"]
    if agent_ids: call("PATCH", f"/wa/conversations/{cid}", {"assigneeId": agent_ids[i % len(agent_ids)]}, ok=False)
    if i < 8: call("POST", f"/wa/conversations/{cid}/reply", {"text": "Olá! Aqui é da equipe Casa Brasil. Posso te ajudar com isso agora mesmo."}, ok=False)
print("  conversas:", len(convs))
call("PUT", f"/brands/{BR}/wa/free-only", {"enabled": True, "allowance": 1000, "ttlDays": 7})
call("PUT", f"/brands/{BR}/wa/bot", {"enabled": True})
call("POST", "/wa/wallet/topup", {"amountUsd": 150}, ok=False)

# ---------------------------------------------------------------- 5. fila do dia (alguns tratados)
step("fila do dia")
q = call("GET", "/queue")[1]
items = [it for s in (q or {}).get("sections", []) for it in s["items"]]
for i, it in enumerate(items[:8]):
    call("POST", f"/queue/items/{it['id']}/outcome", {"status": ["contatado", "sem_resposta", "depositou", "nao_quis"][i % 4]}, ok=False)

# ---------------------------------------------------------------- 6. 提成 (contatos antes dos depositos) e extratos
step("equipe / 提成 e extratos de influenciadores")
psql("update player_assignments a set at = p.created_at from players p where p.id = a.player_id and a.at > p.created_at")
psql("""insert into contact_log (tenant_id, brand_id, player_id, user_id, channel, direction, note, at)
        select p.tenant_id, p.brand_id, p.id, p.assignee_id, 'telefone', 'saida', 'ligacao de boas-vindas', t.occurred_at - interval '3 hours'
        from players p join lateral (select min(occurred_at) as occurred_at from transactions x where x.player_id = p.id and x.kind='deposit' and x.status='confirmado') t on t.occurred_at is not null
        where p.assignee_id is not null and (hashtext(p.id::text) % 3) <> 0""")
for per in ("2026-10",):
    call("POST", f"/brands/{BR}/commission/periods/{per}/close", {}, ok=False)
pr = call("GET", f"/brands/{BR}/commission/periods/2026-10", ok=False)[1]
sts = (pr or {}).get("items", []) if isinstance(pr, dict) else []
for i, s in enumerate(sts):
    if i % 3 == 0: continue
    call("POST", f"/commission/statements/{s['id']}/approve", {}, ok=False)
    if i % 3 == 2:
        call("POST", f"/commission/statements/{s['id']}/pay", {"method": "PIX", "reference": f"PIX-DEMO-{i:03d}"}, ok=False)

# ---------------------------------------------------------------- 7. relatorio diario
step("relatorio diario")
call("GET", f"/reports/daily?brandId={BR}", ok=False)
call("POST", "/reports/subscriptions", {"brandId": BR, "channel": "email", "target": "dono@demo.local"}, ok=False)

# ---------------------------------------------------------------- saida
out = {"web": "http://localhost:3000", "api": "http://localhost:4000/api/v1", "tenantId": CRED["tenantId"], "users": users,
       "brands": [{"id": b["id"], "name": b["name"], "currency": b["currency"]} for b in CRED["brands"]], "defaultBrand": "Casa Brasil"}
json.dump(out, open(os.path.join(ROOT, "scripts/tutorials/demo-credentials.json"), "w"), indent=2, ensure_ascii=False)
os.chmod(os.path.join(ROOT, "scripts/tutorials/demo-credentials.json"), 0o600)
print("\navisos:", len(FAILS))
for f in FAILS: print(" -", f[:200])
