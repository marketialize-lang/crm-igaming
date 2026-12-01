# Contrato de eventos v1 — guía de integración para el desarrollador de la plataforma

Este documento explica cómo su plataforma de apuestas envía datos al CRM.
Para comenzar solo necesita **dos cosas**: enviar los **registros** (con número de teléfono) y los **depósitos**. Todo lo demás hace que el sistema sea más inteligente, pero es opcional.

> Ejemplos listos para copiar en PHP, Node.js, Python, Java y Go: [`docs/exemplos/`](../exemplos/).

> Los nombres de los tipos de evento (`cadastro`, `deposito`, …) y los valores de enumeración (`esporte`, `recusado`, …) forman parte del formato técnico y **se mantienen en portugués**. No los traduzca en sus envíos.

---

## 1. Cómo funciona, en una frase

Cada vez que algo le ocurre a un jugador en su plataforma (se registró, depositó, retiró…), usted envía un `POST` firmado al CRM. El CRM lo guarda, calcula la temperatura del jugador, mueve la tarjeta en el tablero y dispara las automatizaciones.

## 2. Obtenga sus credenciales

En el panel del CRM: **Integraciones → Claves de API → Nueva clave**. Usted recibe:

| Elemento | Ejemplo | Para qué sirve |
|---|---|---|
| **URL del webhook** | `https://crm.sumarca.com/api/v1/events` | Adónde se envían los eventos |
| **Clave pública** | `brk_live_8fK2...` | Va en el encabezado `X-Brand-Key`. Identifica la marca |
| **Secreto** | `Zq9...` | Se usa para firmar. **Se muestra una sola vez.** Guárdelo en el almacén de secretos de su servidor, nunca en un navegador ni en una app móvil |

Puede crear varias claves (una por sistema o entorno) y revocarlas cuando quiera.

## 3. La solicitud

```
POST /api/v1/events
Content-Type: application/json
X-Brand-Key: brk_live_8fK2...
X-Timestamp: 1795025000
X-Signature: sha256=3b1f...e9
```

- **Cuerpo**: un solo evento, o un lote `{"events": [ ... ]}` con **hasta 500** eventos.
- **`X-Timestamp`**: hora Unix actual en segundos. Si difiere del reloj del CRM en más de **5 minutos**, la solicitud se rechaza (protección contra repetición). Mantenga el reloj de su servidor sincronizado (NTP).
- **`X-Signature`**: `sha256=` + HMAC-SHA256 en hexadecimal, con el **secreto** como clave, calculado sobre:

```
<X-Timestamp> + "." + <cuerpo de la solicitud exactamente como se envía>
```

Importante: firme **exactamente los bytes que envía**. Si vuelve a serializar el JSON después de firmar (cambian espacios u orden de las claves), la firma no coincidirá.

## 4. La respuesta

`202 Accepted` con un resultado por cada evento:

```json
{
  "results": [
    { "event_id": "reg-88213", "status": "accepted" },
    { "event_id": "dep-551902", "status": "duplicate" },
    { "event_id": "x-1", "status": "rejected", "reason": "amount: valor deve ser string decimal" }
  ]
}
```

| Estado | Significado | Qué hacer |
|---|---|---|
| `accepted` | Recibido y en cola | Nada |
| `duplicate` | Este `event_id` ya se había recibido | Nada (reintentar es seguro) |
| `rejected` | Evento inválido | Corrija el evento; reenviarlo sin cambios no sirve |

**Cuándo reintentar**: solo ante `5xx`, `429` (límite de frecuencia; respete el encabezado `Retry-After`) o fallo de red. Use espera exponencial (1 s, 2 s, 4 s…). No reintente `400`/`401`/`403`: indican cuerpo, clave o firma incorrectos.

Límite predeterminado: 100 solicitudes por segundo por clave. Para alto volumen, use lotes.

## 5. Campos comunes a todos los eventos

| Campo | Obligatorio | Descripción |
|---|---|---|
| `event_id` | ✅ | ID único **del evento** en su plataforma (máx. 128 caracteres). Es la clave de deduplicación: reenviar el mismo `event_id` nunca se cuenta dos veces. También se usa para deduplicar con el Píxel de Meta |
| `type` | ✅ | Tipo de evento (tabla más abajo) |
| `occurred_at` | ✅ | **Cuándo ocurrió** en su plataforma, ISO 8601 **con desfase horario**: `2026-11-18T14:05:00-03:00` |
| `player_id` | ✅ | ID del jugador en su plataforma (único dentro de la marca) |
| `schema_version` | — | Siempre `1` (predeterminado) |
| `extra` | — | Objeto libre: se guarda, no se interpreta |

**Reglas de formato**
- **El dinero siempre es una cadena decimal** + moneda: `"amount": "150.00", "currency": "BRL"`. Nunca un número de punto flotante (`150.0`), nunca centavos enteros (si su plataforma guarda centavos, configure la conversión en **Integraciones → Mapeo de campos**).
- **Moneda**: código ISO 4217 (`BRL`, `USD`, `INR`, `PHP`, `MXN`, `IDR`, `VND`…) o un código de cripto en mayúsculas (`USDT`).
- **Teléfono**: formato internacional E.164 (`+5511999998888`). Sin `+`, el CRM antepone el código de país de la marca.
- **País**: código ISO 3166 de dos letras (`BR`, `PH`, `IN`, `US`…).
- Los campos desconocidos **no** rechazan el evento: se guardan en `extra`.

## 6. Tipos de evento

### Obligatorios para que el sistema funcione

#### `cadastro` (registro)
Cuando un jugador crea una cuenta. Todos los campos siguientes son opcionales, pero **sin `phone` no hay WhatsApp**, y sin `ref_id` el influencer no recibe el crédito por el jugador.

| Campo | Descripción |
|---|---|
| `name`, `phone`, `email` | Datos de contacto |
| `country`, `language`, `currency` | País, idioma (`pt`, `en`, `zh`…) y moneda del jugador |
| `ref_id` | **ID del influencer / enlace de referido** que trajo al jugador |
| `coupon` | Cupón usado en el registro |
| `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` | Origen del tráfico |
| `ad_id`, `adset_id`, `campaign_id` | IDs del anuncio (Meta y otros) |
| `fbp`, `fbc`, `fbclid` | Identificadores de Meta (cookies `_fbp`/`_fbc` y parámetro de URL). Permiten que el Píxel reconozca a la persona que hizo clic en el anuncio |
| `ip`, `user_agent`, `device_id` | Se usan para detectar fraude (mismo dispositivo en muchas cuentas) |
| `document_hash` | **Hash** (SHA-256) del documento de identidad, nunca el documento en texto claro |
| `birth_year` | Año de nacimiento (los menores de edad nunca reciben mensajes) |
| `marketing_consent` | `{ "whatsapp": true, "email": false, "sms": false }`: permiso para ser contactado |

#### `deposito` (depósito)
Un depósito **confirmado** (dinero recibido).

| Campo | Oblig. | Descripción |
|---|---|---|
| `transaction_id` | ✅ | ID de la transacción |
| `amount`, `currency` | ✅ | Monto y moneda |
| `method` | — | `pix`, `upi`, `card`, `bank_transfer`, `ewallet`, `crypto`… |
| `gateway` | — | Qué pasarela / adquirente lo procesó |
| `bonus_id` | — | Si vino con un bono |
| `is_first` | — | `true` si es el primer depósito (el CRM también lo calcula) |

### Recomendados (habilitan funciones clave)

| Evento | Campos obligatorios | Opcionales | Para qué sirve |
|---|---|---|---|
| `deposito_iniciado` (depósito iniciado) | `transaction_id`, `amount`, `currency` | `method`, `gateway` | El jugador generó un pago (PIX/QR/voucher) pero aún no pagó → recuperación automática |
| `autoexclusao` (autoexclusión) | `active` (true/false) | `until`, `scope` | El jugador pidió una pausa → **nunca** se le contacta. Se aplica siempre |
| `resumo_apostas` (resumen diario de apuestas) | `date` (AAAA-MM-DD en la zona horaria de la marca), `bets_count`, `stake`, `payout`, `currency` | `bonus_stake`, `valid_stake` (有效投注), `by_category`, `by_game` (v1.1) | Uno por jugador por día. Habilita el ingreso del jugador (GGR), el perfil de juego y la comisión por reparto de ingresos (revenue share) |

`by_category` es una lista: `[{ "category": "crash", "stake": "300.00", "payout": "240.00", "bets_count": 40 }]`. Categorías: `esporte` (deportes), `cassino` (casino), `crash`, `ao_vivo` (en vivo), `outro` (otro). Reenviar el resumen del mismo día **reemplaza** el anterior (útil para correcciones).

**v1.1 (compatible con versiones anteriores) - `by_game`** (hasta 500 filas): `[{ "game_id": "pg-fortune-tiger", "provider": "pgsoft", "stake": "120.00", "payout": "95.00", "bets_count": 18, "bonus_stake": "10.00" }]`. Alimenta la **Ganancia real** (regalía por proveedor/juego). `provider` es el estudio del juego; use `caiyuan-originals` para los juegos propios del creador de CAIYUAN (regalía 0). Sin `by_game`, la regalía del día usa la tasa predeterminada del operador. Quien no lo envíe sigue funcionando exactamente igual que antes.

### Opcionales

| Evento | Campos obligatorios | Opcionales |
|---|---|---|
| `atualizacao_jogador` (actualización del jugador) | — | cualquier campo de `cadastro` (sobrescribe el valor) |
| `deposito_falhou` (depósito fallido) | `transaction_id`, `reason` (`recusado` rechazado, `expirado` vencido, `cancelado` cancelado, `outro` otro) | `amount`, `currency`, `method`, `gateway`, `detail` |
| `saque_solicitado` (retiro solicitado) | `transaction_id`, `amount`, `currency` | `method` |
| `saque_pago` (retiro pagado) | `transaction_id` | `amount`, `currency` |
| `saque_recusado` (retiro rechazado) | `transaction_id` | `reason` |
| `saque_cancelado` (retiro cancelado por el jugador) | `transaction_id` | `reason` |
| `bonus_concedido` (bono otorgado) | `bonus_grant_id`, `amount`, `currency` | `bonus_id`, `bonus_type` |
| `bonus_cumprido` (rollover cumplido) | `bonus_grant_id` | `converted_amount` |
| `bonus_cancelado` (bono cancelado) | `bonus_grant_id` | `reason` |
| `aposta` (apuesta individual) | `bet_id`, `stake`, `currency`, `category` | `payout`, `game_id`, `provider` (v1.1) |
| `login` | — | `ip`, `device_id`, `user_agent` |
| `responsible_pause` (pausa responsable) | `active` (true/false) | `until` | Estado verificado de la pausa; `active: true` sin `until` permanece activo hasta un evento inactivo posterior |
| `deposit_limit` (límite de depósito) | `active` (true/false) | — | Estado verificado del límite de depósito activo; prevalece el evento más reciente |
| `kyc` | `status` (`pendente` pendiente, `aprovado` aprobado, `rejeitado` rechazado) | — |
| `chargeback` | `transaction_id`, `amount`, `currency` | `reason` |
| `ticket_aberto` (ticket de soporte abierto) | `ticket_id` | `subject` |
| `ticket_resolvido` (ticket de soporte resuelto) | `ticket_id` | — |
| `saldo_canal` (saldo del canal de pago) | `channel`, `balance`, `currency` | — (sin `player_id`) |

> **`saldo_canal` (opcional, Radar de retiros):** saldo actual de uno de los canales de pago de la marca, por ejemplo `{ "event_id": "sc-001", "type": "saldo_canal", "occurred_at": "2026-03-04T10:00:00-03:00", "channel": "pix", "balance": "15230.50", "currency": "BRL" }`. `channel` es el nombre del canal registrado en el panel o uno de sus métodos/pasarelas. No es un evento de jugador (no lleva `player_id` y no cuenta para el límite de jugadores). Sin él, el panel estima el saldo: último saldo informado + recargas registradas − retiros pagados. Detalles: [`../en/WITHDRAWAL-RADAR.md`](../en/WITHDRAWAL-RADAR.md).

## 7. Ejemplo completo

```json
{
  "events": [
    {
      "event_id": "reg-88213",
      "type": "cadastro",
      "occurred_at": "2026-11-18T14:05:00-03:00",
      "player_id": "u_88213",
      "name": "João Silva",
      "phone": "+5511999998888",
      "country": "BR",
      "currency": "BRL",
      "language": "pt",
      "ref_id": "INF-0042",
      "utm_source": "facebook",
      "utm_campaign": "black-friday",
      "ad_id": "120211234567890",
      "fbp": "fb.1.1795020000.123456789",
      "fbc": "fb.1.1795020000.IwAR...",
      "ip": "177.10.20.30",
      "user_agent": "Mozilla/5.0 ...",
      "marketing_consent": { "whatsapp": true }
    },
    {
      "event_id": "pix-551902",
      "type": "deposito_iniciado",
      "occurred_at": "2026-11-18T14:20:02-03:00",
      "player_id": "u_88213",
      "transaction_id": "tx_551902",
      "amount": "150.00",
      "currency": "BRL",
      "method": "pix"
    },
    {
      "event_id": "dep-551902",
      "type": "deposito",
      "occurred_at": "2026-11-18T14:21:13-03:00",
      "player_id": "u_88213",
      "transaction_id": "tx_551902",
      "amount": "150.00",
      "currency": "BRL",
      "method": "pix",
      "gateway": "gw_alpha"
    },
    {
      "event_id": "sum-u_88213-2026-11-18",
      "type": "resumo_apostas",
      "occurred_at": "2026-11-19T00:05:00-03:00",
      "player_id": "u_88213",
      "date": "2026-11-18",
      "bets_count": 42,
      "stake": "320.00",
      "payout": "250.00",
      "currency": "BRL",
      "by_category": [
        { "category": "crash", "stake": "300.00", "payout": "240.00", "bets_count": 40 },
        { "category": "esporte", "stake": "20.00", "payout": "10.00", "bets_count": 2 }
      ]
    }
  ]
}
```

## 8. Reglas que aplica el CRM (para que usted no tenga que hacerlo)

**Duplicados**
- Mismo `event_id` en la misma marca → `duplicate`, sin efecto. Reintente sin problema.
- Mismo `transaction_id` con otro `event_id` → se trata como **corrección** (gana el `occurred_at` más reciente).

**Orden y retrasos**
- El CRM ordena por `occurred_at`, no por orden de llegada.
- ¿El depósito llegó antes que el registro? El jugador se crea como "incompleto" y se completa cuando llega el registro.
- Un `deposito_iniciado` tardío nunca deshace un `deposito` ya confirmado.
- Los eventos con `occurred_at` **más de 10 minutos en el futuro** se rechazan (reloj incorrecto).
- Los eventos con **más de 90 días** se aceptan como historial, pero no disparan mensajes ni eventos del Píxel. Úselo para importar el pasado.
- Los mensajes automáticos y los eventos del Píxel solo se disparan para eventos con hasta **2 horas** de retraso (configurable), para que nadie reciba "su depósito está pendiente" tres días después.

## 9. Importar el historial

1. Cree una clave solo para la importación.
2. Envíe primero todos los `cadastro`, luego los `deposito` (y el resto), en lotes de 500, ordenados por fecha.
3. Los eventos con más de 90 días se guardan como historial y no disparan nada. Los recientes actualizan la temperatura normalmente.
4. Siga el avance en **Integraciones → Eventos recibidos**.

## 10. Lista de verificación antes de salir a producción

- [ ] El secreto vive solo en el servidor (variable de entorno o bóveda), nunca en código de front-end
- [ ] Reloj del servidor sincronizado (NTP)
- [ ] `event_id` único y estable (un evento reenviado conserva el mismo `event_id`)
- [ ] Montos como cadena decimal + moneda; teléfono con `+` y código de país
- [ ] `occurred_at` incluye el desfase horario
- [ ] Reintentar solo ante `5xx`/`429`/errores de red, con espera exponencial
- [ ] Probado en **Integraciones → Probar conexión** y verificado en **Eventos recibidos**
