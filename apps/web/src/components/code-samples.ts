/** Exemplos prontos para o desenvolvedor da casa assinar e enviar eventos (contrato v1). */
export function codeSamples(url: string, key: string) {
  const body = `{"events":[{"event_id":"dep-551902","type":"deposito","occurred_at":"2026-11-18T14:21:13-03:00","player_id":"u_88213","transaction_id":"tx_551902","amount":"150.00","currency":"BRL"}]}`;
  return {
    Node: `// Node.js 18+
import crypto from "node:crypto";

const URL = "${url}";
const KEY = "${key}";
const SECRET = process.env.CRM_SECRET; // nunca deixe o segredo no codigo

export async function sendEvents(events) {
  const body = JSON.stringify({ events });
  const ts = Math.floor(Date.now() / 1000);
  const sig = "sha256=" + crypto.createHmac("sha256", SECRET).update(\`\${ts}.\${body}\`).digest("hex");
  const res = await fetch(URL, {
    method: "POST",
    headers: { "content-type": "application/json", "x-brand-key": KEY, "x-timestamp": String(ts), "x-signature": sig },
    body,
  });
  if (res.status >= 500 || res.status === 429) throw new Error("tente de novo"); // so 5xx e 429 sao reenviados
  return res.json(); // { results: [{ event_id, status }] }
}`,
    PHP: `<?php
$url = "${url}";
$key = "${key}";
$secret = getenv("CRM_SECRET");

$body = '${body}';
$ts = time();
$sig = "sha256=" . hash_hmac("sha256", $ts . "." . $body, $secret);

$ch = curl_init($url);
curl_setopt_array($ch, [
  CURLOPT_POST => true,
  CURLOPT_POSTFIELDS => $body,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => [
    "Content-Type: application/json",
    "X-Brand-Key: $key",
    "X-Timestamp: $ts",
    "X-Signature: $sig",
  ],
]);
$response = curl_exec($ch);
$status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);`,
    Python: `import hashlib, hmac, json, os, time
import requests

URL = "${url}"
KEY = "${key}"
SECRET = os.environ["CRM_SECRET"].encode()

def send_events(events):
    body = json.dumps({"events": events}, separators=(",", ":"))
    ts = str(int(time.time()))
    sig = "sha256=" + hmac.new(SECRET, f"{ts}.{body}".encode(), hashlib.sha256).hexdigest()
    r = requests.post(URL, data=body, headers={
        "Content-Type": "application/json",
        "X-Brand-Key": KEY, "X-Timestamp": ts, "X-Signature": sig,
    }, timeout=10)
    if r.status_code >= 500 or r.status_code == 429:
        raise RuntimeError("tente de novo")
    return r.json()`,
    Java: `import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.util.HexFormat;

public class CrmClient {
  static final String URL = "${url}";
  static final String KEY = "${key}";
  static final String SECRET = System.getenv("CRM_SECRET");

  public static HttpResponse<String> send(String body) throws Exception {
    long ts = System.currentTimeMillis() / 1000;
    Mac mac = Mac.getInstance("HmacSHA256");
    mac.init(new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
    String sig = "sha256=" + HexFormat.of().formatHex(mac.doFinal((ts + "." + body).getBytes(StandardCharsets.UTF_8)));
    HttpRequest req = HttpRequest.newBuilder(URI.create(URL))
      .header("Content-Type", "application/json")
      .header("X-Brand-Key", KEY)
      .header("X-Timestamp", String.valueOf(ts))
      .header("X-Signature", sig)
      .POST(HttpRequest.BodyPublishers.ofString(body))
      .build();
    return HttpClient.newHttpClient().send(req, HttpResponse.BodyHandlers.ofString());
  }
}`,
    Go: `package crm

import (
	"bytes"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"os"
	"time"
)

const URL = "${url}"
const KEY = "${key}"

func SendEvents(body []byte) (*http.Response, error) {
	ts := fmt.Sprint(time.Now().Unix())
	mac := hmac.New(sha256.New, []byte(os.Getenv("CRM_SECRET")))
	mac.Write([]byte(ts + "." + string(body)))
	sig := "sha256=" + hex.EncodeToString(mac.Sum(nil))
	req, _ := http.NewRequest("POST", URL, bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Brand-Key", KEY)
	req.Header.Set("X-Timestamp", ts)
	req.Header.Set("X-Signature", sig)
	return http.DefaultClient.Do(req)
}`,
  } as const;
}

export const SAMPLE_EVENT = {
  event_id: "sample-deposit-001",
  type: "deposito",
  occurred_at: "2026-11-18T14:21:13-03:00",
  player_id: "sample-player-001",
  transaction_id: "sample-transaction-001",
  amount: "150.00",
  currency: "BRL",
  method: "pix",
};
