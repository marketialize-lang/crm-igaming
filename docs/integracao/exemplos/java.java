import java.net.URI;
import java.net.http.*;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.HexFormat;
import java.util.UUID;
class CrmExample {
  public static void main(String[] args) throws Exception {
    String ts = Long.toString(Instant.now().getEpochSecond());
    String body = "{\"event_id\":\""+UUID.randomUUID()+"\",\"type\":\"cadastro\",\"occurred_at\":\""+Instant.now()+"\",\"player_id\":\"player-123\"}";
    Mac mac=Mac.getInstance("HmacSHA256"); mac.init(new SecretKeySpec(System.getenv("CRM_SECRET").getBytes(StandardCharsets.UTF_8),"HmacSHA256"));
    String signature="sha256="+HexFormat.of().formatHex(mac.doFinal((ts+"."+body).getBytes(StandardCharsets.UTF_8)));
    var request=HttpRequest.newBuilder(URI.create(System.getenv("CRM_URL")+"/api/v1/events")).header("content-type","application/json").header("x-brand-key",System.getenv("CRM_PUBLIC_KEY")).header("x-timestamp",ts).header("x-signature",signature).POST(HttpRequest.BodyPublishers.ofString(body)).build();
    System.out.println(HttpClient.newHttpClient().send(request,HttpResponse.BodyHandlers.ofString()).body());
  }
}
