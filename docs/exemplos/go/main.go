// Exemplo Go 1.20+, sem dependencias.  Rodar:  go run main.go
// Variaveis: CRM_URL (ex.: https://crm.suacasa.com), CRM_BRAND_KEY, CRM_SECRET
package main

import (
	"bytes"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"time"
)

// Sign: "sha256=" + HMAC-SHA256(segredo, timestamp + "." + corpo)
func Sign(secret string, timestamp int64, rawBody []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(timestamp, 10) + "."))
	mac.Write(rawBody)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

// SendEvents envia ate 500 eventos. Reenvia so em 5xx, 429 ou erro de rede.
func SendEvents(baseURL, brandKey, secret string, events []map[string]any) ([]byte, error) {
	body, err := json.Marshal(map[string]any{"events": events}) // assine ESTES bytes
	if err != nil {
		return nil, err
	}
	client := &http.Client{Timeout: 15 * time.Second}
	for attempt := 0; ; attempt++ {
		ts := time.Now().Unix()
		req, _ := http.NewRequest("POST", baseURL+"/api/v1/events", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Brand-Key", brandKey)
		req.Header.Set("X-Timestamp", strconv.FormatInt(ts, 10))
		req.Header.Set("X-Signature", Sign(secret, ts, body))
		res, err := client.Do(req)
		if err == nil {
			out, _ := io.ReadAll(res.Body)
			res.Body.Close()
			if res.StatusCode >= 200 && res.StatusCode < 300 {
				return out, nil
			}
			if res.StatusCode != 429 && res.StatusCode < 500 {
				return nil, fmt.Errorf("HTTP %d: %s", res.StatusCode, out)
			}
		}
		if attempt >= 5 {
			return nil, fmt.Errorf("falhou depois de varias tentativas")
		}
		time.Sleep(time.Duration(1<<attempt) * time.Second)
	}
}

func main() {
	base := os.Getenv("CRM_URL")
	if base == "" {
		base = "http://localhost:4000"
	}
	loc, _ := time.LoadLocation("America/Sao_Paulo")
	now := time.Now().In(loc).Format(time.RFC3339) // 2026-11-18T14:05:00-03:00
	b := make([]byte, 4)
	rand.Read(b)
	player := "u_" + hex.EncodeToString(b)

	out, err := SendEvents(base, os.Getenv("CRM_BRAND_KEY"), os.Getenv("CRM_SECRET"), []map[string]any{
		{
			"event_id": "reg-" + player, "type": "cadastro", "occurred_at": now, "player_id": player,
			"name": "Jogador Exemplo", "phone": "+5511999998888", "country": "BR", "currency": "BRL",
			"marketing_consent": map[string]bool{"whatsapp": true},
		},
		{
			"event_id": "dep-" + player + "-1", "type": "deposito", "occurred_at": now, "player_id": player,
			"transaction_id": "tx-" + player + "-1", "amount": "50.00", "currency": "BRL", "method": "pix",
		},
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	fmt.Println(string(out))
}
