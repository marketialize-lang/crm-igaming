"""Servidor falso LOCAL da demonstracao (porta 4900, so 127.0.0.1): nunca chama API real.
  POST /v1/chat/completions  -> provedor de IA "openai_compat" de mentira (resposta em JSON servindo aos formatos do painel)
  POST /sms                  -> provedor de SMS HTTP generico de mentira ({"status":"ok","id":"..."})
Uso: python3 -I scripts/tutorials/demo-mock.py   (demo-up.sh sobe em segundo plano; pid em /tmp/demo/mock.pid)"""
import json, random
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TXT = {"pt-BR": "Oi {nome}, sentimos sua falta! Volte hoje e use seu bônus exclusivo.", "en": "Hi {nome}, we miss you! Come back today for your exclusive bonus.",
       "zh-CN": "您好 {nome},我们想念您!今天回来即可领取专属奖励。", "es": "Hola {nome}, nuestro equipo está disponible si necesita ayuda con su cuenta."}
ANSWER = {
    "summary": "Resumo de demonstração: o lucro real do mês está positivo, mas 18% do bônus foi desperdiçado em jogadores que comprariam igual. O canal e-wallet pode zerar no sábado à noite.",
    "actions": [
        {"title": "Parar o bônus nos segmentos que compram igual", "why": "O grupo de controle depositou o mesmo valor sem o bônus.", "kind": "abrir_fila"},
        {"title": "Recarregar o canal e-wallet antes de sábado", "why": "A previsão indica saldo zerado na noite de sábado.", "kind": "outro"},
        {"title": "Revisar a régua de cashback para frios", "why": "O teste mostrou prejuízo provado.", "kind": "ajustar_regua"},
    ],
    "refuse": None, "calls": [],
    "answer": "Os números de demonstração mostram lucro real positivo no período, com o maior custo vindo de royalties de provedores terceiros.",
    "figures": [{"label": "Lucro real (demo)", "value": "US$ 12.480"}, {"label": "Bônus desperdiçado (demo)", "value": "18%"}],
    "variants": {k: {"subject": "Sentimos sua falta", "text": v} for k, v in TXT.items()},
    "translation": "Olá! Posso ajudar com o seu depósito agora mesmo.", "detected": "en", "ok": True,
}


class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass

    def _send(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code); self.send_header("content-type", "application/json"); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)

    def do_GET(self): self._send(200, {"ok": True})

    def do_POST(self):
        n = int(self.headers.get("content-length") or 0); self.rfile.read(n)
        if self.path.startswith("/v1/chat/completions"):
            self._send(200, {"id": "mock", "choices": [{"message": {"role": "assistant", "content": json.dumps(ANSWER, ensure_ascii=False)}}], "usage": {"prompt_tokens": 850, "completion_tokens": 240}})
        elif self.path.startswith("/sms"):
            self._send(200, {"status": "ok", "id": "mock-" + str(random.randint(100000, 999999))})
        else:
            self._send(404, {"error": "nao encontrado"})


ThreadingHTTPServer(("127.0.0.1", 4900), H).serve_forever()
