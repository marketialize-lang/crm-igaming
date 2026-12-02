"""Povoa os MODULOS NOVOS da demonstracao (chamado por demo-up.sh depois de demo-provision.py e do seed da prova de lucro).
Lucro real (custos, recalculo), prova de lucro, bonus desperdicado, rodadas gratis, lucro por jogo, radar de saque, fila de dinheiro,
simulador de lucro, IA e SMS (mock local em 127.0.0.1:4900), funcionarios/ponto/folha, financeiro e chefe no bolso.
Uso: python3 -I scripts/tutorials/demo-provision-modules.py [secao ... | !secao ...]   (sem argumentos: tudo; "!custos" pula a secao).
O demo-up.sh roda "custos" ANTES de semear a prova de lucro (o recalculo do ledger apagaria os dados sinteticos) e o resto DEPOIS."""
import datetime as dt, hashlib, json, os, subprocess, sys, time, urllib.request, urllib.error, http.cookiejar

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
API = os.environ.get("DEMO_API", "http://localhost:4000/api/v1")
CRED = json.load(open(os.path.join(ROOT, "apps/api/.demo-credentials.json")))
FINAL = json.load(open(os.path.join(ROOT, "scripts/tutorials/demo-credentials.json")))
FAILS = []
TODAY = dt.date.today()
ARGS = sys.argv[1:]
ONLY = {a for a in ARGS if not a.startswith("!")}
SKIP = {a[1:] for a in ARGS if a.startswith("!")}


class Sess:
    def __init__(self):
        self.op = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def call(self, m, p, b=None, ok=True):
        r = urllib.request.Request(API + p, method=m, data=json.dumps(b).encode() if b is not None else None,
                                   headers={"content-type": "application/json", "x-crm-request": "1"})
        try:
            x = self.op.open(r, timeout=180); t = x.read().decode()
            return x.status, (json.loads(t) if t else None)
        except urllib.error.HTTPError as e:
            t = e.read().decode()[:300]
            if ok: FAILS.append(f"{m} {p} -> {e.code} {t}"); print("  [aviso]", m, p, e.code, t[:160])
            return e.code, t


def psql(sql):
    env = dict(os.environ, PGPASSWORD="crm_owner_dev")
    out = subprocess.run(["psql", "-h", "localhost", "-U", "crm_owner", "crm_demo", "-At", "-v", "ON_ERROR_STOP=1",
                          "-c", f"select set_config('app.tenant_id','{CRED['tenantId']}',false)", "-c", sql], capture_output=True, text=True, env=env)
    if out.returncode: FAILS.append("sql: " + out.stderr[:200]); print("  [aviso sql]", out.stderr[:200])
    return out.stdout


def step(t): print("\n== " + t, flush=True)
def items(x): return x.get("items", []) if isinstance(x, dict) else (x or [])
def want(k): return k not in SKIP and (not ONLY or k in ONLY)
def day(d): return d.isoformat()
def tm(d, hm, off):  # data local + HH:MM + offset de fuso (horas) -> ISO UTC
    h, m = map(int, hm.split(":"))
    return (dt.datetime(d.year, d.month, d.day, h, m) - dt.timedelta(hours=off)).strftime("%Y-%m-%d %H:%M:00+00")
def rnd(*k): return int(hashlib.md5("|".join(map(str, k)).encode()).hexdigest()[:8], 16)


owner = Sess()
owner_user = FINAL["users"][0]
assert owner.call("POST", "/auth/login", {"email": owner_user["email"], "password": owner_user["password"]})[0] == 200, "login do dono falhou"
call = owner.call
ME = call("GET", "/auth/me")[1]
brands = {b["name"]: b["id"] for b in FINAL["brands"]}
CO, PH, US = brands["Casa Colômbia"], brands["Lucky Manila"], brands["Golden Vegas"]
lastm_end = TODAY.replace(day=1) - dt.timedelta(days=1)          # ultimo dia do mes passado
PREV = lastm_end.strftime("%Y-%m"); CUR = TODAY.strftime("%Y-%m")

# ---------------------------------------------------------------- 1. Lucro real: custos e recalculo
if want("custos"):
    step("lucro real: custos por provedor, taxas de pagamento, imposto por pais e recalculo do ledger")
    call("PUT", "/profit/costs/settings", {"defaultRoyaltyPct": "12", "defaultPaymentPct": "1.5", "defaultPaymentFixed": "0"})
    for p, n, r, c in [("caiyuan-originals", "CAIYUAN Originals (jogos do criador)", "0", True), ("pgsoft", "PG Soft", "12", False),
                       ("pragmatic", "Pragmatic Play", "10", False), ("evolution", "Evolution", "15", False), ("spribe", "Spribe", "9", False)]:
        call("POST", "/profit/costs/providers", {"provider": p, "name": n, "royaltyPct": r, "isCreatorStudio": c, "prioritized": c})
    for g, p, n, rtp, cat, fee in [("cy-crash-dragon", "caiyuan-originals", "Crash Dragon", "97", "crash", "0"), ("cy-lucky-koi", "caiyuan-originals", "Lucky Koi", "96.5", "slots", "0"),
                                   ("pg-fortune-tiger", "pgsoft", "Fortune Tiger", "96.81", "slots", "8"), ("pg-fortune-ox", "pgsoft", "Fortune Ox", "96.75", "slots", "8"),
                                   ("pp-gates-olympus", "pragmatic", "Gates of Olympus", "96.5", "slots", "7"), ("pp-sweet-bonanza", "pragmatic", "Sweet Bonanza", "96.48", "slots", "7"),
                                   ("evo-lightning-roulette", "evolution", "Lightning Roulette", "97.1", "ao_vivo", "10")]:
        call("POST", "/profit/costs/games", {"gameId": g, "provider": p, "name": n, "rtp": rtp, "category": cat, "fsProviderFeePct": fee})
    for m, d, pc, fx, cu in [("pse", "deposit", "0.99", "0", "COP"), ("pse", "withdraw", "0", "3500", "COP"), ("card", "deposit", "2.9", "0.30", "USD"), ("card", "withdraw", "0", "1.00", "USD"),
                             ("bank_transfer", "deposit", "0.8", "0", "USD"), ("bank_transfer", "withdraw", "0", "2.00", "USD"), ("ewallet", "deposit", "1.5", "0", "PHP"),
                             ("ewallet", "withdraw", "0.5", "10", "PHP"), ("crypto", "deposit", "1.0", "0", "USD"), ("crypto", "withdraw", "0", "1.50", "USD"), ("upi", "deposit", "1.1", "0", "USD")]:
        call("POST", "/profit/costs/payment-fees", {"method": m, "direction": d, "pct": pc, "fixed": fx, "currency": cu})
    for c, base, rate, mm, cu in [("CO", "ggr", "0.12", "0", "COP"), ("PH", "ggr", "0.05", "0", "PHP"), ("US", "stake", "0.01", "0", "USD")]:
        call("POST", "/profit/costs/taxes", {"country": c, "base": base, "rate": rate, "validFrom": "2025-01-01", "monthlyMinimum": mm, "currency": cu})
    call("POST", "/profit/recalc", {"from": day(TODAY - dt.timedelta(days=89)), "to": day(TODAY - dt.timedelta(days=1))}, ok=False)
    for _ in range(60):
        time.sleep(3)
        s = call("GET", "/profit/summary", ok=False)[1]
        if isinstance(s, dict) and json.dumps(s).find('"royaltyCost"') >= 0 and psql("select count(*) from player_profit_daily").strip().splitlines()[-1] != "0": break
    print("  ledger:", psql("select count(*), coalesce(sum(royalty_cost),0)::int, coalesce(sum(payment_fees),0)::int, coalesce(sum(tax),0)::int from player_profit_daily").strip().splitlines()[-1])
    # alguns jogadores que dao prejuizo recebem a tag "sem bonus"
    pl = call("GET", "/profit/players?limit=50&sort=loss", ok=False)[1]
    items = pl.get("items", pl.get("losers", [])) if isinstance(pl, dict) else (pl or [])
    ids = [i.get("playerId") or i.get("id") for i in items if isinstance(i, dict) and float(i.get("netProfit", i.get("net", -1)) or -1) < 0][:6]
    if ids: call("POST", "/profit/players/tag", {"playerIds": ids, "tag": "sem_bonus"}, ok=False)

# ---------------------------------------------------------------- 2. rodadas gratis em jogo do criador
if want("rodadas"):
    step("rodadas gratis (jogo do criador x jogo de terceiro)")
    have = {b["name"] for b in (call("GET", f"/brands/{CO}/bonuses")[1] or [])}
    for n, v, g, r, vp in [("50 rodadas grátis no Crash Dragon", "50 rodadas", "cy-crash-dragon", 50, "0.50"), ("30 rodadas grátis no Fortune Tiger", "30 rodadas", "pg-fortune-tiger", 30, "0.50"),
                           ("20 rodadas grátis no Lucky Koi", "20 rodadas", "cy-lucky-koi", 20, "1.00")]:
        if n not in have:
            call("POST", f"/brands/{CO}/bonuses", {"name": n, "type": "rodadas_gratis", "value": v, "freeRounds": {"gameId": g, "rounds": r, "valuePerRound": vp, "currency": "COP"}, "amount": "25", "amountCurrency": "COP"})
    call("PUT", "/uplift/settings", {"creatorPriority": True, "autoPause": True})
    call("GET", "/free-rounds/compare?rounds=50&valuePerRound=0.5&gameId=cy-crash-dragon&otherGameId=pg-fortune-tiger", ok=False)
    # politica de jogos: lucro por jogo
    call("PUT", f"/games/policy/{CO}", {}, ok=False)

# ---------------------------------------------------------------- 3. prova de lucro e bonus desperdicado
if want("prova"):
    step("prova de lucro (lucro provado, prejuizo provado pausado, desperdicio)")
    call("PUT", "/uplift/settings", {"autoPause": True, "creatorPriority": True})
    print("  run:", call("POST", "/uplift/run", {})[1])
    px = call("GET", "/uplift/proof")[1]
    for a in px["items"]:
        if "DEMO" in a["name"]: print("  ", a["name"], a["state"], a["status"], "pausada pelo piloto" if a["pausedByAutopilot"] else "")
    w = call("GET", "/uplift/waste")[1]
    segs = (w.get("segments") or w.get("items") or []) if isinstance(w, dict) else []
    print("  desperdicio, segmentos:", len(segs))
    # copiar a automacao provada para outra casa (rascunho)
    prov = [a for a in px["items"] if a["state"] == "provado_lucro"]
    if prov: call("POST", f"/uplift/automations/{prov[0]['automationId']}/copy", {"brandIds": [PH]}, ok=False)
    # variantes de bonus numa campanha (teste A/B)
    camps = call("GET", f"/brands/{CO}/campaigns")[1]
    camps = camps if isinstance(camps, list) else (camps or {}).get("items", [])
    bon = [b["id"] for b in (call("GET", f"/brands/{CO}/bonuses")[1] or []) if b.get("active", True)][:3]
    fr = next((c for c in camps if "frios" in c["name"]), None)
    if fr and len(bon) >= 2:
        call("PUT", f"/uplift/variants/{fr['id']}", {"variants": [{"bonusId": b, "capPct": None} for b in bon]}, ok=False)

# ---------------------------------------------------------------- 4. radar de saque
if want("radar"):
    step("radar de saque (canais, saldos e recargas)")
    r = call("GET", f"/payout/radar?brandId={CO}", ok=False)[1]
    chs = (r or {}).get("channels", []) if isinstance(r, dict) else []
    print("  canais iniciais:", len(chs))
    if not chs:
        existing = {str(channel.get("name", "")).lower() for channel in chs}
        for name, method in (("PSE Colombia", "pse"), ("Nequi Colombia", "nequi")):
            if name.lower() not in existing:
                call("POST", "/payout/channels", {"brandId": CO, "name": name, "matchMethods": [method], "country": "CO", "currency": "COP"}, ok=False)
        r = call("GET", f"/payout/radar?brandId={CO}", ok=False)[1]
        chs = (r or {}).get("channels", []) if isinstance(r, dict) else []
    call("PUT", "/payout/settings", {"alertHours": 48, "notify": True, "stressPromoPct": 50}, ok=False)
    for c in chs:
        n = str(c.get("name", "")).lower()
        if "wallet" in n or "ewallet" in n:
            call("POST", f"/payout/channels/{c['id']}/balance", {"balance": 4200}, ok=False)   # saldo curto: zera no sabado a noite
            call("POST", f"/payout/channels/{c['id']}/topups", {"amount": 15000, "at": (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=9)).isoformat(), "note": "Recarga semanal"}, ok=False)
        elif "pse" in n:
            call("POST", f"/payout/channels/{c['id']}/balance", {"balance": 180000}, ok=False)
            call("POST", f"/payout/channels/{c['id']}/topups", {"amount": 120000, "at": (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=3)).isoformat(), "note": "Recarga PSE"}, ok=False)
        else:
            call("POST", f"/payout/channels/{c['id']}/balance", {"balance": 22000}, ok=False)
    print("  radar:", [(c.get("name"), c.get("status") or c.get("risk")) for c in chs])

# ---------------------------------------------------------------- 5. simulador de lucro com historico e fila de dinheiro
if want("fila"):
    step("simulador de lucro (historico prometido x entregue) e fila de dinheiro")
    pj = call("GET", "/uplift/proof")[1]
    for a in pj["items"]:
        call("POST", "/forecast/simulate", {"brandId": a["brandId"], "kind": a["kind"], "automationId": a["automationId"], "save": True}, ok=False)
    camps = call("GET", f"/brands/{CO}/campaigns")[1]
    camps = camps if isinstance(camps, list) else (camps or {}).get("items", [])
    for c in camps[:3]:
        call("POST", "/forecast/simulate", {"brandId": CO, "kind": "campaign", "automationId": c["id"], "save": True}, ok=False)
    call("PUT", "/money/settings", {"licenseCostMonth": 600}, ok=False)
    q = call("GET", "/money-queue")[1]
    acts = (q or {}).get("actions", (q or {}).get("items", [])) if isinstance(q, dict) else []
    print("  fila de dinheiro:", len(acts), [a.get("kind") for a in acts][:8])
    done = 0
    for a in acts:
        if a.get("mode") == "execute" and done < 2:
            call("POST", f"/money-queue/actions/{a['key']}/run", {"confirm": True}, ok=False); done += 1
    if acts and done == 0: call("POST", f"/money-queue/actions/{acts[-1]['key']}/run", {}, ok=False)

# ---------------------------------------------------------------- 6. IA (provedor falso local) e SMS (HTTP generico -> mock local)
if want("ia"):
    step("IA com provedor falso local")
    call("PUT", "/ai/settings", {"enabled": True, "provider": "openai_compat", "model": "demo-model-local", "baseUrl": "http://127.0.0.1:4900", "apiKey": "demo-key-local-0000",
                                 "monthlyCapUsd": 50, "autonomy": "aprovar", "pilotDailyCap": 20, "priceInPerMtok": 0.5, "priceOutPerMtok": 1.5})
    call("POST", "/ai/test", {}, ok=False)
    call("POST", "/ai/manager", {"lang": "es", "brandId": CO}, ok=False)
    call("POST", "/ai/ask", {"question": "Qual foi o lucro real do mês e onde estou perdendo dinheiro?", "lang": "es"}, ok=False)
if want("sms"):
    step("SMS: provedor HTTP generico apontando para o mock local")
    call("PUT", f"/brands/{CO}/channels/sms", {"enabled": True, "provider": "http", "senderId": "CasaColombia", "http": {
        "url": "http://127.0.0.1:4900/sms", "method": "POST", "headers": {"Content-Type": "application/json", "Authorization": "Bearer demo-token-local"},
        "bodyTemplate": '{"to":"{to}","from":"{from}","text":"{text}","ref":"{reference}"}', "successPath": "status", "successValue": "ok", "idPath": "id"}})
    call("PUT", f"/brands/{CO}/channels/sms/costs", {"rows": [{"country": "CO", "currency": "USD", "pricePerSegment": 0.0165}, {"country": "PH", "currency": "USD", "pricePerSegment": 0.0285},
                                                              {"country": "US", "currency": "USD", "pricePerSegment": 0.0079}, {"country": "*", "currency": "USD", "pricePerSegment": 0.05}]}, ok=False)
    call("POST", f"/brands/{CO}/channels/sms/webhook-secret", {}, ok=False)
    for p in ("+573001234501", "+573104567802", "+573127654303"): call("POST", f"/brands/{CO}/channels/sms/optouts", {"phone": p}, ok=False)
    call("POST", f"/brands/{CO}/channels/sms/test", {"to": "+573009876500", "text": "Teste de SMS da Casa Colômbia"}, ok=False)

# ---------------------------------------------------------------- 7. Funcionarios
if want("rh"):
    step("funcionarios: escalas, 8 funcionarios, ponto, ocorrencias e folha")
    call("PUT", "/hr/config", {"lateToleranceMin": 10, "overtimeToleranceMin": 10, "minBreakMin": 60, "autoDeductMinBreak": True, "overtimeMode": "pay", "overtimeMultiplier": 1.5,
                                "nightStart": "22:00", "nightEnd": "05:00", "nightPct": 20, "lateDeductPct": 100, "absenceDeductPct": 100})
    call("POST", "/hr/pay-items", {"name": "Vale-refeição", "type": "earning", "calc": "fixed", "value": 450, "country": "CO"}, ok=False)
    call("POST", "/hr/pay-items", {"name": "Desconto vale-transporte (6%)", "type": "deduction", "calc": "pct_base", "value": 6, "country": "CO"}, ok=False)
    call("POST", "/hr/pay-items", {"name": "Contribuição social (SSS)", "type": "deduction", "calc": "pct_gross", "value": 4.5, "country": "PH"}, ok=False)
    wk = lambda s, e, b: [{"dow": d, "start": s, "end": e, "breakMin": b} for d in range(1, 6)]
    sch = {}
    have = {s["name"]: s["id"] for s in items(call("GET", "/hr/schedules")[1])}
    for n, s, e in [("Bogotá 08:00-17:00", "08:00", "17:00"), ("Bogotá 13:00-22:00", "13:00", "22:00"), ("Manila 09:00-18:00", "09:00", "18:00")]:
        sch[n] = have.get(n) or call("POST", "/hr/schedules", {"name": n, "days": wk(s, e, 60), "active": True})[1]["id"]
    SCH = {"C": ("Bogotá 08:00-17:00", "08:00", "17:00", -5, "America/Bogota"), "P": ("Bogotá 13:00-22:00", "13:00", "22:00", -5, "America/Bogota"), "M": ("Manila 09:00-18:00", "09:00", "18:00", 8, "Asia/Manila")}
    EMP = [("E001", "Mariana Rojas", "Gerente de atendimento", "Atendimento", "CO", "COP", 6500000, "C"), ("E002", "Rafael Gómez", "Atendente", "Atendimento", "CO", "COP", 3200000, "C"),
           ("E003", "Juliana Herrera", "Analista de CRM", "Marketing", "CO", "COP", 4800000, "C"), ("E004", "Carlos Ramírez", "Designer e mídia", "Marketing", "CO", "COP", 4200000, "C"),
           ("E005", "Ana Martínez", "Atendente (tarde)", "Atendimento", "CO", "COP", 3200000, "P"), ("E006", "Maria Reyes", "Support agent", "Atendimento", "PH", "PHP", 28000, "M"),
           ("E007", "John Dela Cruz", "Payments analyst", "Financeiro", "PH", "PHP", 35000, "M"), ("E008", "Li Wei", "Gerente de operações", "Operações", "PH", "USD", 2800, "M")]
    have = {e["code"]: e["id"] for e in items(call("GET", "/hr/employees")[1])}
    eid = {}
    for code, nm, job, sec, co, cu, sal, sk in EMP:
        body = {"code": code, "name": nm, "jobTitle": job, "sector": sec, "brandIds": [CO if co == "CO" else PH], "country": co, "currency": cu, "contractType": "CLT" if co == "CO" else "Contract",
                "hireDate": "2025-03-03", "salaryAmount": sal, "salaryBasis": "month", "timezone": SCH[sk][4], "scheduleId": sch[SCH[sk][0]], "status": "active",
                **({"userId": ME["id"]} if code == "E001" else {})}
        if code in have: call("PUT", f"/hr/employees/{have[code]}", body); eid[code] = have[code]
        else:
            st, r = call("POST", "/hr/employees", body)
            if st in (200, 201): eid[code] = r["id"]
        if code in eid and code not in have: call("POST", f"/hr/employees/{eid[code]}/pin", {"pin": "4321"}, ok=False)
    # ocorrencias (faltas, atestado, ferias)
    d0 = TODAY - dt.timedelta(days=1)
    occ = [("E002", "falta", TODAY - dt.timedelta(days=12), TODAY - dt.timedelta(days=12), False), ("E004", "atestado", TODAY - dt.timedelta(days=20), TODAY - dt.timedelta(days=19), True),
           ("E006", "falta", TODAY - dt.timedelta(days=8), TODAY - dt.timedelta(days=8), False), ("E003", "ferias", TODAY - dt.timedelta(days=45), TODAY - dt.timedelta(days=41), True)]
    if not items(call("GET", "/hr/occurrences")[1]):
        for code, k, a, b, paid in occ:
            if code in eid: call("POST", "/hr/occurrences", {"employeeId": eid[code], "kind": k, "from": day(a), "to": day(b), "paid": paid, "note": "Registrado na demonstração"}, ok=False)
    off_days = {c: set() for c in eid}
    for code, k, a, b, paid in occ:
        for i in range((b - a).days + 1): off_days.setdefault(code, set()).add(a + dt.timedelta(days=i))
    # ponto: do 1o dia do mes passado ate ontem, so se ainda nao houver
    if psql("select count(*) from hr_punches").strip().splitlines()[-1] == "0":
        rows = []
        start = TODAY.replace(day=1) - dt.timedelta(days=1); start = start.replace(day=1)
        d = start
        while d < TODAY:
            if d.weekday() < 5:
                for code, nm, job, sec, co, cu, sal, sk in EMP:
                    if code not in eid or d in off_days.get(code, ()): continue
                    _, s, e, _, tz = SCH[sk]; off = SCH[sk][3]
                    h = rnd(code, d) % 100
                    late = (8 + rnd(code, d, "l") % 23) if h < 11 else (rnd(code, d, "e") % 7) - 3          # ~11% dos dias com atraso de 8 a 30 min
                    sh = int(s[:2]); eh = int(e[:2])
                    lunch = sh + 4 + (rnd(code, d, "b") % 2) * 0
                    lm = (rnd(code, d, "bm") % 20)
                    lunch_len = 60 + (10 if rnd(code, d, "bl") % 9 == 0 else 0) - (15 if rnd(code, d, "bs") % 13 == 0 else 0)   # lanche
                    ot = (30 + rnd(code, d, "o") % 60) if rnd(code, d, "ot") % 10 == 0 else rnd(code, d, "x") % 8
                    t0 = dt.datetime(d.year, d.month, d.day, sh, 0) + dt.timedelta(minutes=late)
                    t1 = dt.datetime(d.year, d.month, d.day, lunch, lm)
                    t2 = t1 + dt.timedelta(minutes=lunch_len)
                    t3 = dt.datetime(d.year, d.month, d.day, eh, 0) + dt.timedelta(minutes=ot)
                    for k, t in (("in", t0), ("break_start", t1), ("break_end", t2), ("out", t3)):
                        u = (t - dt.timedelta(hours=off)).strftime("%Y-%m-%d %H:%M:00+00")
                        rows.append(f"('{CRED['tenantId']}','{eid[code]}','{k}','{u}','{tz}','10.0.0.{1 + int(code[1:]) % 200}','Demo','{'pin' if code != 'E001' else 'self'}')")
            d += dt.timedelta(days=1)
        for i in range(0, len(rows), 400):
            psql("insert into hr_punches (tenant_id, employee_id, kind, at, tz, ip, device, source) values " + ",".join(rows[i:i + 400]))
        print("  batidas:", len(rows))
    if eid.get("E003"):
        call("POST", "/hr/payroll/manual", {"employeeId": eid["E003"], "period": PREV, "kind": "bonus", "label": "Bônus de desempenho", "amount": 500}, ok=False)
        call("POST", "/hr/payroll/manual", {"employeeId": eid["E002"], "period": PREV, "kind": "advance", "label": "Adiantamento salarial", "amount": 400}, ok=False)
    call("POST", "/hr/payroll/calculate", {"period": PREV}, ok=False)
    call("POST", "/hr/payroll/close", {"period": PREV}, ok=False)
    call("POST", "/hr/payroll/calculate", {"period": CUR}, ok=False)
    print("  folha:", psql("select period, status, total_base from hr_payrolls order by period").strip().replace("\n", " | "))

# ---------------------------------------------------------------- 8. Financeiro
if want("fin"):
    step("financeiro: contas, contas a pagar e a receber, lancamentos automaticos, DRE e orcamento")
    call("PUT", "/finance/config", {"sources": {"game": True, "payroll": True, "influencers": True, "team": True, "messages": True}, "alertDays": 7, "horizonDays": 60, "includeWithdrawalForecast": True}, ok=False)
    L = call("GET", "/finance/lists")[1]
    cat = {c["code"]: c["id"] for c in L["categories"]}
    acc = {a["name"]: a["id"] for a in L["accounts"]}
    ccs = {c["name"]: c["id"] for c in L["costCenters"]}
    pty = {p["name"]: p["id"] for p in L["parties"]}
    for n, k, cu, ob, b in [("Bancolombia (COP)", "bank", "COP", 185000000, CO), ("Conta Wise (USD)", "bank", "USD", 64000, None), ("E-wallet Manila (PHP)", "wallet", "PHP", 950000, PH), ("Caixa USDT", "crypto", "USD", 22000, None)]:
        if n not in acc:
            st, r = call("POST", "/finance/accounts", {"name": n, "kind": k, "currency": cu, "openingBalance": ob, "openingDate": day(TODAY - dt.timedelta(days=75)), "brandId": b})
            if st in (200, 201): acc[n] = r["id"]
    for n, k, b in [("Casa Colômbia", "brand", CO), ("Lucky Manila", "brand", PH), ("Golden Vegas", "brand", US), ("Marketing", "sector", None), ("Operações", "sector", None)]:
        if n not in ccs:
            st, r = call("POST", "/finance/cost-centers", {"name": n, "kind": k, "brandId": b})
            if st in (200, 201): ccs[n] = r["id"]
    for n, k in [("Agência Pixel Mídia", "supplier"), ("Hospedagem CloudNine", "supplier"), ("Escritório Manila Coworking", "supplier"), ("Provedor PG Soft", "supplier"), ("Parceiro afiliado Dragon", "customer"), ("Estúdio de jogos Lótus", "both")]:
        if n not in pty:
            st, r = call("POST", "/finance/parties", {"name": n, "kind": k})
            if st in (200, 201): pty[n] = r["id"]
    if not any(e["description"].startswith("Tráfego pago Meta") for e in items(call("GET", "/finance/entries")[1])):
        d = lambda n: day(TODAY + dt.timedelta(days=n))
        E = [  # direction, descricao, cat, valor, moeda, conta, vencimento (dias), pago (dias atras), parte, centro, parcelas
            ("out", "Tráfego pago Meta (mês)", "3.01", 12000000, "COP", "Bancolombia (COP)", -3, None, "Agência Pixel Mídia", "Marketing", 1),
            ("out", "Servidores e proxies", "3.05", 1850, "USD", "Conta Wise (USD)", 5, None, "Hospedagem CloudNine", "Operações", 1),
            ("out", "Aluguel do escritório Manila", "3.06", 85000, "PHP", "E-wallet Manila (PHP)", 9, None, "Escritório Manila Coworking", "Lucky Manila", 1),
            ("out", "Contrato de influenciadores (3x)", "3.02", 9000, "USD", "Conta Wise (USD)", 12, None, None, "Marketing", 3),
            ("out", "Licença de jogos PG Soft", "2.01", 7400, "USD", "Conta Wise (USD)", 18, None, "Provedor PG Soft", "Casa Colômbia", 1),
            ("out", "Ferramenta de e-mail marketing", "3.05", 320, "USD", "Conta Wise (USD)", -6, 6, None, "Marketing", 1),
            ("out", "Hospedagem do mês passado", "3.05", 1790, "USD", "Conta Wise (USD)", -28, 27, "Hospedagem CloudNine", "Operações", 1),
            ("in", "Licença do estúdio de jogos Lótus", "1.02", 5000, "USD", "Conta Wise (USD)", 12, None, "Estúdio de jogos Lótus", None, 1),
            ("in", "Bônus de parceria do afiliado Dragon", "1.02", 2200, "USD", "Conta Wise (USD)", -2, None, "Parceiro afiliado Dragon", None, 1),
            ("in", "Adiantamento de parceiro (recebido)", "1.02", 3000, "USD", "Conta Wise (USD)", -10, 9, "Parceiro afiliado Dragon", None, 1)]
        for dr, ds, c, v, cu, ac, due, paid, pt, cc, n in E:
            b = {"direction": dr, "description": ds, "categoryId": cat[c], "amount": v, "currency": cu, "accountId": acc.get(ac), "dueDate": d(due), "competenceDate": d(min(due, 0) if paid else due),
                 "partyId": pty.get(pt) if pt else None, "costCenterId": ccs.get(cc) if cc else None, "installments": n}
            if paid: b["paidOn"] = d(-paid)
            call("POST", "/finance/entries", b)
        for dr, ds, c, v, cu, fq, ac in [("out", "Aluguel do escritório Manila (recorrente)", "3.06", 85000, "PHP", "monthly", "E-wallet Manila (PHP)"), ("out", "Servidores e proxies (recorrente)", "3.05", 1850, "USD", "monthly", "Conta Wise (USD)")]:
            call("POST", "/finance/recurrences", {"direction": dr, "description": ds, "categoryId": cat[c], "amount": v, "currency": cu, "frequency": fq, "intervalN": 1,
                                                     "startDate": day(TODAY.replace(day=5)), "accountId": acc.get(ac)}, ok=False)
    call("POST", "/finance/sync", {"from": day(TODAY.replace(day=1) - dt.timedelta(days=62)), "to": day(TODAY)}, ok=False)
    call("PUT", "/finance/budgets", {"period": CUR, "items": [{"categoryId": cat[c], "amountBase": v} for c, v in [("3.01", 9000), ("3.02", 5000), ("3.03", 14000), ("3.05", 3000), ("3.06", 2500), ("2.01", 9000), ("3.07", 800)]]}, ok=False)
    # extrato bancario para a conciliacao
    ia = acc.get("Conta Wise (USD)")
    if ia and not items(call("GET", f"/finance/recon/lines?accountId={ia}", ok=False)[1]):
        call("POST", "/finance/recon/import", {"accountId": ia, "lines": [
            {"date": day(TODAY - dt.timedelta(days=6)), "description": "PAGTO FERRAMENTA EMAIL", "amount": -320}, {"date": day(TODAY - dt.timedelta(days=9)), "description": "RECEBIMENTO PARCEIRO DRAGON", "amount": 3000},
            {"date": day(TODAY - dt.timedelta(days=4)), "description": "TARIFA BANCARIA", "amount": -18.5}, {"date": day(TODAY - dt.timedelta(days=2)), "description": "TRANSFERENCIA RECEBIDA", "amount": 1250}]}, ok=False)
        call("POST", "/finance/recon/auto", {}, ok=False)
    call("POST", f"/finance/periods/{(TODAY.replace(day=1) - dt.timedelta(days=45)).strftime('%Y-%m')}/close", {}, ok=False)
    print("  DRE:", str(call("GET", f"/finance/dre?from={TODAY.replace(day=1)}&to={TODAY}", ok=False)[1])[:200])

# ---------------------------------------------------------------- 9. Chefe no bolso (vinculo simulado, sem chamar Telegram/WhatsApp de verdade)
if want("chefe"):
    step("chefe no bolso: canal WhatsApp e um vinculo simulado")
    call("PUT", "/pocket/whatsapp", {"accessToken": "DEMO-TOKEN-NAO-USAR-000000", "appSecret": "demo-secret-0000", "phoneNumberId": "104857392011299", "displayPhone": "+57 601 000 0000",
                                     "templateName": "resumo_do_dia", "templateLang": "es", "enabled": True})
    psql(f"""insert into pocket_links (tenant_id, user_id, channel, chat_id, active, locale, report_enabled, report_hour, top_actions, voice, drop_pct, last_alert_id, last_audit_id, linked_at)
             values ('{CRED['tenantId']}', '{ME['id']}', 'whatsapp', '5511999990000', true, 'es', false, 9, true, false, 40,
                     coalesce((select max(id) from money_alerts),0), coalesce((select max(id) from audit_log),0), now() - interval '3 days')
             on conflict (tenant_id, user_id, channel) do nothing""")
    call("POST", "/pocket/link-code", {"channel": "whatsapp"}, ok=False)

print("\navisos:", len(FAILS))
for f in FAILS: print(" -", f[:220])
