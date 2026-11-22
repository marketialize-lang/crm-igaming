"""Exemplo Python 3.8+, so biblioteca padrao.  Rodar:  python3 enviar_eventos.py
Variaveis: CRM_URL (ex.: https://crm.suacasa.com), CRM_BRAND_KEY, CRM_SECRET
"""
import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone

CRM_URL = os.environ.get("CRM_URL", "http://localhost:4000")
BRAND_KEY = os.environ["CRM_BRAND_KEY"]
SECRET = os.environ["CRM_SECRET"]


def sign(secret: str, timestamp: int, raw_body: bytes) -> str:
    """sha256= + HMAC-SHA256(segredo, f"{timestamp}.{corpo}")"""
    msg = f"{timestamp}.".encode() + raw_body
    return "sha256=" + hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()


def send_events(events, max_retries=5):
    """Envia ate 500 eventos. Reenvia so em 5xx, 429 ou erro de rede."""
    body = json.dumps({"events": events}, ensure_ascii=False, separators=(",", ":")).encode()  # assine ESTES bytes
    for attempt in range(max_retries + 1):
        ts = int(time.time())
        req = urllib.request.Request(
            f"{CRM_URL}/api/v1/events",
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "X-Brand-Key": BRAND_KEY,
                "X-Timestamp": str(ts),
                "X-Signature": sign(SECRET, ts, body),
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as res:
                return json.loads(res.read())
        except urllib.error.HTTPError as e:
            if e.code != 429 and e.code < 500:
                raise RuntimeError(f"HTTP {e.code}: {e.read().decode()}") from None
        except urllib.error.URLError:
            pass
        if attempt == max_retries:
            raise RuntimeError("falhou depois de varias tentativas")
        time.sleep(2 ** attempt)


def now_iso(hours_offset=-3):
    tz = timezone(timedelta(hours=hours_offset))
    return datetime.now(tz).replace(microsecond=0).isoformat()


if __name__ == "__main__":
    player = "u_" + uuid.uuid4().hex[:8]
    result = send_events([
        {
            "event_id": f"reg-{player}",
            "type": "cadastro",
            "occurred_at": now_iso(),
            "player_id": player,
            "name": "Jogador Exemplo",
            "phone": "+5511999998888",
            "country": "BR",
            "currency": "BRL",
            "marketing_consent": {"whatsapp": True},
        },
        {
            "event_id": f"dep-{player}-1",
            "type": "deposito",
            "occurred_at": now_iso(),
            "player_id": player,
            "transaction_id": f"tx-{player}-1",
            "amount": "50.00",
            "currency": "BRL",
            "method": "pix",
        },
    ])
    print(json.dumps(result))
