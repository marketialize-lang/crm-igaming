// Exemplo Java 11+, sem dependencias.  Rodar:  java EnviarEventos.java
// Variaveis: CRM_URL (ex.: https://crm.suacasa.com), CRM_BRAND_KEY, CRM_SECRET
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

public class EnviarEventos {
    static final String CRM_URL = System.getenv().getOrDefault("CRM_URL", "http://localhost:4000");
    static final String BRAND_KEY = System.getenv("CRM_BRAND_KEY");
    static final String SECRET = System.getenv("CRM_SECRET");
    static final HttpClient HTTP = HttpClient.newHttpClient();

    /** sha256= + HMAC-SHA256(segredo, timestamp + "." + corpo) */
    static String sign(String secret, long timestamp, String rawBody) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        byte[] digest = mac.doFinal((timestamp + "." + rawBody).getBytes(StandardCharsets.UTF_8));
        StringBuilder hex = new StringBuilder("sha256=");
        for (byte b : digest) hex.append(String.format("%02x", b));
        return hex.toString();
    }

    /** Envia o corpo {"events":[...]} (ate 500). Reenvia so em 5xx, 429 ou erro de rede. */
    static String sendEvents(String jsonBody) throws Exception {
        for (int attempt = 0; ; attempt++) {
            long ts = System.currentTimeMillis() / 1000;
            HttpRequest req = HttpRequest.newBuilder(URI.create(CRM_URL + "/api/v1/events"))
                    .header("Content-Type", "application/json")
                    .header("X-Brand-Key", BRAND_KEY)
                    .header("X-Timestamp", Long.toString(ts))
                    .header("X-Signature", sign(SECRET, ts, jsonBody))
                    .POST(HttpRequest.BodyPublishers.ofString(jsonBody, StandardCharsets.UTF_8))
                    .build();
            try {
                HttpResponse<String> res = HTTP.send(req, HttpResponse.BodyHandlers.ofString());
                int s = res.statusCode();
                if (s >= 200 && s < 300) return res.body();
                if (s != 429 && s < 500) throw new IllegalStateException("HTTP " + s + ": " + res.body());
            } catch (java.io.IOException networkError) {
                // reenvia
            }
            if (attempt >= 5) throw new IllegalStateException("falhou depois de varias tentativas");
            Thread.sleep(1000L << attempt);
        }
    }

    public static void main(String[] args) throws Exception {
        String now = ZonedDateTime.now(ZoneId.of("America/Sao_Paulo")).truncatedTo(ChronoUnit.SECONDS)
                .format(DateTimeFormatter.ISO_OFFSET_DATE_TIME); // 2026-11-18T14:05:00-03:00
        String player = "u_" + UUID.randomUUID().toString().substring(0, 8);
        // Em producao use uma biblioteca JSON (Jackson/Gson). Valores de dinheiro SEMPRE como texto.
        String body = "{\"events\":["
                + "{\"event_id\":\"reg-" + player + "\",\"type\":\"cadastro\",\"occurred_at\":\"" + now + "\","
                + "\"player_id\":\"" + player + "\",\"name\":\"Jogador Exemplo\",\"phone\":\"+5511999998888\","
                + "\"country\":\"BR\",\"currency\":\"BRL\",\"marketing_consent\":{\"whatsapp\":true}},"
                + "{\"event_id\":\"dep-" + player + "-1\",\"type\":\"deposito\",\"occurred_at\":\"" + now + "\","
                + "\"player_id\":\"" + player + "\",\"transaction_id\":\"tx-" + player + "-1\","
                + "\"amount\":\"50.00\",\"currency\":\"BRL\",\"method\":\"pix\"}"
                + "]}";
        System.out.println(sendEvents(body));
    }
}
