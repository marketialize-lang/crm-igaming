<?php
// Exemplo PHP 7.4+ (extensao curl).  Rodar:  php enviar-eventos.php
// Variaveis: CRM_URL (ex.: https://crm.suacasa.com), CRM_BRAND_KEY, CRM_SECRET

$CRM_URL = getenv('CRM_URL') ?: 'http://localhost:4000';
$BRAND_KEY = getenv('CRM_BRAND_KEY');
$SECRET = getenv('CRM_SECRET');

/** sha256= + HMAC-SHA256(segredo, "{timestamp}.{corpo}") */
function crm_sign(string $secret, int $timestamp, string $rawBody): string {
    return 'sha256=' . hash_hmac('sha256', $timestamp . '.' . $rawBody, $secret);
}

/** Envia ate 500 eventos. Reenvia so em 5xx, 429 ou erro de rede. */
function crm_send_events(array $events, int $maxRetries = 5): array {
    global $CRM_URL, $BRAND_KEY, $SECRET;
    $body = json_encode(['events' => $events], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES); // assine ESTE texto
    for ($attempt = 0; ; $attempt++) {
        $ts = time();
        $ch = curl_init($CRM_URL . '/api/v1/events');
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 15,
            CURLOPT_HTTPHEADER => [
                'Content-Type: application/json',
                'X-Brand-Key: ' . $BRAND_KEY,
                'X-Timestamp: ' . $ts,
                'X-Signature: ' . crm_sign($SECRET, $ts, $body),
            ],
        ]);
        $response = curl_exec($ch);
        $status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        if ($response !== false && $status >= 200 && $status < 300) {
            return json_decode($response, true);
        }
        if ($response !== false && $status !== 429 && $status < 500) {
            throw new RuntimeException("HTTP $status: $response");
        }
        if ($attempt >= $maxRetries) {
            throw new RuntimeException('falhou depois de varias tentativas');
        }
        sleep(2 ** $attempt);
    }
}

$tz = new DateTimeZone('America/Sao_Paulo');
$now = (new DateTime('now', $tz))->format(DateTime::ATOM); // 2026-11-18T14:05:00-03:00
$player = 'u_' . bin2hex(random_bytes(4));

$result = crm_send_events([
    [
        'event_id' => "reg-$player",
        'type' => 'cadastro',
        'occurred_at' => $now,
        'player_id' => $player,
        'name' => 'Jogador Exemplo',
        'phone' => '+5511999998888',
        'country' => 'BR',
        'currency' => 'BRL',
        'marketing_consent' => ['whatsapp' => true],
    ],
    [
        'event_id' => "dep-$player-1",
        'type' => 'deposito',
        'occurred_at' => $now,
        'player_id' => $player,
        'transaction_id' => "tx-$player-1",
        'amount' => '50.00',   // sempre texto decimal
        'currency' => 'BRL',
        'method' => 'pix',
    ],
]);
echo json_encode($result), PHP_EOL;
